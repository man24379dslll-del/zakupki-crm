"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { clientIp, requirePerm } from "@/lib/auth";
import { diff, logActivity } from "@/lib/audit";
import { docTitle, monthLabel, monthWeeks } from "@/lib/contracts";
import { fdate, fnum, fstr, safe, UserError } from "@/lib/forms";
import { fmtDate, fmtPrice, fmtQty, orderNo, today } from "@/lib/format";
import { can, PERMS } from "@/lib/permissions";
import { assertContractAccess, canSeeContracts, contractForOrder, contractsChanged, formFiles, saveUploadedFiles } from "@/lib/services/contracts";
import { approvalRules, assertNotPending, decideDoc, docWithRoot, submitDoc, withdrawDoc } from "@/lib/services/contract-approval";
import { orderScope } from "@/lib/services/orders";
import { ensureProduct, linkProductSupplier } from "@/lib/services/refs";
import type { ActionResult } from "@/components/client";

const LABELS = { number: "Номер", date: "Дата", validUntil: "Действует до", keepsTerm: "Срок договора не меняет", note: "Примечание", legalEntityId: "Наше юрлицо", parentId: "К договору" };
const UUID = /^[0-9a-f-]{36}$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

interface StageIn {
  product: string;
  price: number | null;
  advancePercent: number;
  advanceDue: string | null;
  restDays: number;
  weeks: { month: string; week: number; start: string; qty: number }[];
}

/** Условия из формы: числа проверяются здесь, редактор присылает введённый текст как есть */
function readStages(fd: FormData): StageIn[] {
  let raw: unknown;
  try {
    raw = JSON.parse(String(fd.get("stages") ?? "[]"));
  } catch {
    raw = null;
  }
  if (!Array.isArray(raw) || raw.length > 50) throw new UserError("Не удалось прочитать условия — обновите страницу");
  const products = fd.getAll("st_product").map((x) => String(x).trim());
  return raw.flatMap((r, i) => {
    const at = `Условия ${i + 1}`;
    const s = (r ?? {}) as Record<string, unknown>;
    const text = (k: string) => (typeof s[k] === "string" || typeof s[k] === "number" ? String(s[k]) : "");
    const number = (k: string, label: string, max: number) => {
      const v = fnum(text(k));
      if (v !== null && (!Number.isFinite(v) || v < 0 || v > max)) throw new UserError(`${at}: проверьте поле «${label}»`);
      return v;
    };
    const weeks = (Array.isArray(s.weeks) ? s.weeks : []) as Record<string, unknown>[];
    const product = products[i] ?? "";
    if (!product && !text("price") && !weeks.length) return [];
    if (!UUID.test(product) && !/^new:\s*\S/.test(product)) throw new UserError(`${at}: выберите товар из списка`);
    if (!weeks.length) throw new UserError(`${at}: заполните график — сколько поставить по неделям`);
    if (weeks.length > 600) throw new UserError(`${at}: слишком длинный график`);
    const price = number("price", "Цена", 1e9);
    const advancePercent = number("advancePercent", "Аванс, %", 100) ?? 0;
    const restDays = number("restDays", "Отсрочка", 365) ?? 0;
    const advanceDue = advancePercent ? fdate(text("advanceDue")) : null;
    const seen = new Set<string>();
    return [{
      product, price, advancePercent, advanceDue, restDays: Math.round(restDays),
      weeks: weeks.map((w) => {
        const month = String(w.month ?? "");
        const week = Number(w.week);
        const start = String(w.start ?? "");
        const qty = fnum(String(w.qty ?? ""));
        if (!YMD.test(month) || !month.endsWith("-01") || !Number.isInteger(week) || week < 1 || week > monthWeeks(month).length) throw new UserError(`${at}: проверьте месяцы графика`);
        const where = `${at}, ${monthLabel(month)}, ${week}-я неделя`;
        if (qty === null || !Number.isFinite(qty) || qty < 0 || qty > 1e9) throw new UserError(`${where}: количество должно быть числом`);
        if (!YMD.test(start)) throw new UserError(`${where}: укажите дату начала недели`);
        if (seen.has(`${month}|${week}`)) throw new UserError(`${at}: ${monthLabel(month)} указан дважды`);
        seen.add(`${month}|${week}`);
        return { month, week, start, qty };
      }),
    }];
  });
}

function readDates(fd: FormData) {
  const texts = fd.getAll("date_text").map((x) => String(x).trim());
  return fd.getAll("date_date").flatMap((d, i) => {
    const date = fdate(d);
    const text = (texts[i] ?? "").slice(0, 300);
    if (!date && !text) return [];
    if (!date || !text) throw new UserError("Важные даты: заполните и дату, и что нужно сделать");
    return [{ date, text }];
  });
}

/** Условия одной строкой — для журнала: видно, что поменяли */
async function describe(tx: Tx, contractId: string) {
  const st = (await tx.execute(sql`
    SELECT pr.name, pr.unit, cs.price, cs.advance_percent::float AS pct, cs.advance_due::text AS due, cs.rest_days,
      (SELECT string_agg(to_char(m.month, 'MM.YYYY') || ' — ' || m.txt, ', ' ORDER BY m.month) FROM (
        SELECT w.month, string_agg(trim_scale(w.qty)::text, '/' ORDER BY w.week) || CASE WHEN bool_or(w.start_date <> date_trunc('week', w.month)::date + (w.week - 1) * 7) THEN ' (недели с ' || string_agg(to_char(w.start_date, 'DD.MM'), ', ' ORDER BY w.week) || ')' ELSE '' END AS txt
        FROM contract_weeks w WHERE w.stage_id = cs.id GROUP BY w.month) m) AS weeks
    FROM contract_stages cs JOIN products pr ON pr.id = cs.product_id WHERE cs.contract_id = ${contractId} ORDER BY cs.sort_order`)).rows as { name: string; unit: string; price: string | null; pct: number; due: string | null; rest_days: number; weeks: string | null }[];
  const dt = await tx.select().from(schema.contractDates).where(eq(schema.contractDates.contractId, contractId)).orderBy(schema.contractDates.date, schema.contractDates.text);
  return {
    stages: st.map((s) => `${s.name}: ${s.price === null ? "без цены" : fmtPrice(s.price)}${s.pct ? `, аванс ${fmtQty(s.pct)}%${s.due ? ` до ${fmtDate(s.due)}` : ""}` : ""}${s.rest_days ? `, отсрочка ${s.rest_days} дн.` : ""}; ${s.weeks ?? ""}`).join(" | ") || null,
    dates: dt.map((d) => `${fmtDate(d.date)} ${d.text}`).join("; ") || null,
  };
}

export async function saveContractAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  let to = "";
  const r = await safe(async () => {
    const u = await requirePerm(PERMS.suppliersEdit);
    const id = fstr(fd.get("id"));
    const before = id ? await assertContractAccess(u, id, true) : null;
    const supplierId = before?.supplierId ?? String(fd.get("supplierId") ?? "");
    const [s] = UUID.test(supplierId) ? await db.select().from(schema.suppliers).where(and(eq(schema.suppliers.id, supplierId), isNull(schema.suppliers.deletedAt))) : [];
    if (!s) throw new UserError("Выберите поставщика");
    if (!(await canSeeContracts(u, supplierId))) throw new UserError(`За «${s.name}» отвечает другой закупщик. Договор может внести ответственный или руководитель; ответственного назначают в карточке поставщика.`);

    // в форме правки поля нет, если выбирать не из чего
    const parentId = fd.has("parentId") ? fstr(fd.get("parentId")) : (before?.parentId ?? null);
    if (parentId) {
      const p = await assertContractAccess(u, parentId, true);
      if (p.parentId || p.id === id || p.supplierId !== supplierId) throw new UserError("Доп. соглашение прикрепляется к основному договору этого же поставщика");
      if (before && !before.parentId) {
        const t = schema.supplierContracts;
        const [child] = await db.select({ id: t.id }).from(t).where(and(eq(t.parentId, before.id), isNull(t.deletedAt))).limit(1);
        if (child) throw new UserError("У этого договора есть свои доп. соглашения — он не может стать доп. соглашением к другому");
      }
    }
    for (const k of ["date", "validUntil"]) if (fstr(fd.get(k)) && !fdate(fd.get(k))) throw new UserError("Проверьте даты договора");
    const keepsTerm = !!parentId && fd.get("term") === "keep";
    const v = {
      parentId,
      legalEntityId: parentId ? null : fd.has("legalEntityId") ? fstr(fd.get("legalEntityId")) : (before?.legalEntityId ?? null),
      number: fstr(fd.get("number")),
      date: fdate(fd.get("date")),
      validUntil: keepsTerm ? null : fdate(fd.get("validUntil")),
      keepsTerm,
      note: fstr(fd.get("note")),
    };
    if (v.date && v.validUntil && v.validUntil < v.date) throw new UserError("Срок договора заканчивается раньше его даты");
    // «уже подписан» или «проект» выбирают при внесении; из проекта подписанным документ делает только кнопка «Подписан»
    const kind = String(fd.get("stage") ?? "");
    if (!before && kind !== "signed" && kind !== "draft") throw new UserError("Выберите: документ уже подписан или это проект");
    const isDraft = before ? before.isDraft || kind === "draft" : kind === "draft";
    const stages = readStages(fd);
    const dates = readDates(fd);
    const files = formFiles(fd);
    if (!v.number && !v.date && !files.length && !stages.length) throw new UserError("Заполните номер или дату, либо прикрепите файл");

    // такой же номер у поставщика — скорее всего, договор уже внесён
    if (!id && v.number && fd.get("confirm") !== v.number) {
      const t = schema.supplierContracts;
      const [same] = await db.select().from(t).where(and(eq(t.supplierId, supplierId), isNull(t.deletedAt), eq(t.number, v.number), parentId ? eq(t.parentId, parentId) : isNull(t.parentId)));
      if (same) return { needConfirm: `${docTitle(same)} с «${s.name}» уже внесён. Всё равно сохранить ещё один?`, confirmValue: v.number };
    }

    await db.transaction(async (tx) => {
      const c = schema.supplierContracts;
      let row: typeof c.$inferSelect;
      const was = id ? await describe(tx, id) : null;
      if (id) {
        const [cur] = await tx.select().from(c).where(eq(c.id, id)).for("update");
        if (cur.updatedAt.toISOString() !== fd.get("version")) throw new UserError("Договор только что изменил другой сотрудник. Обновите страницу и внесите правки ещё раз.");
        await assertNotPending(id, tx);
        [row] = await tx.update(c).set({ ...v, isDraft, updatedAt: new Date() }).where(eq(c.id, id)).returning();
        // условия переписываются целиком; прежние видны в журнале
        await tx.delete(schema.contractStages).where(eq(schema.contractStages.contractId, id));
        await tx.delete(schema.contractDates).where(eq(schema.contractDates.contractId, id));
        // договор стал допсоглашением — его заказы и авансы переходят к основному
        if (parentId && !before!.parentId) {
          await tx.update(schema.purchaseOrders).set({ contractId: parentId }).where(eq(schema.purchaseOrders.contractId, id));
          await tx.update(schema.payments).set({ contractId: parentId }).where(eq(schema.payments.contractId, id));
        }
      } else [row] = await tx.insert(c).values({ ...v, isDraft, supplierId, createdById: u.id }).returning();
      for (const [i, st] of stages.entries()) {
        let productId = st.product;
        if (st.product.startsWith("new:")) {
          if (!can(u, PERMS.productsEdit)) throw new UserError("Нового товара нет в справочнике, а права добавлять товары у вас нет");
          productId = (await ensureProduct(tx, st.product.slice(4))).id;
        }
        await linkProductSupplier(tx, productId, supplierId);
        const [x] = await tx.insert(schema.contractStages).values({ contractId: row.id, productId, price: st.price === null ? null : String(st.price), advancePercent: String(st.advancePercent), advanceDue: st.advanceDue, restDays: st.restDays, sortOrder: i }).returning();
        await tx.insert(schema.contractWeeks).values(st.weeks.map((w) => ({ stageId: x.id, month: w.month, week: w.week, startDate: w.start, qty: String(w.qty) })));
      }
      if (dates.length) await tx.insert(schema.contractDates).values(dates.map((d) => ({ ...d, contractId: row.id })));
      await saveUploadedFiles(tx, "contract", row.id, files, u.id);

      const root = row.parentId ?? row.id;
      const now = await describe(tx, row.id);
      const ip = await clientIp();
      if (before) {
        const changes = diff(before as unknown as Record<string, unknown>, v, LABELS);
        const pair = (key: string, ids: (string | null)[], rows: { id: string; label: string }[]) => {
          if (changes[key]) changes[key] = [rows.find((x) => x.id === ids[0])?.label ?? null, rows.find((x) => x.id === ids[1])?.label ?? null];
        };
        const legal = [before.legalEntityId, v.legalEntityId];
        const mains = [before.parentId, v.parentId];
        const some = (xs: (string | null)[]) => xs.filter((x): x is string => !!x);
        if (some(legal).length) pair(LABELS.legalEntityId, legal, (await tx.select().from(schema.legalEntities).where(inArray(schema.legalEntities.id, some(legal)))).map((x) => ({ id: x.id, label: x.shortName || x.name })));
        if (some(mains).length) pair(LABELS.parentId, mains, (await tx.select().from(c).where(inArray(c.id, some(mains)))).map((x) => ({ id: x.id, label: docTitle(x) })));
        if (changes[LABELS.keepsTerm]) changes[LABELS.keepsTerm] = [before.keepsTerm ? "да" : "нет", v.keepsTerm ? "да" : "нет"];
        if (isDraft !== before.isDraft) changes["Документ"] = ["подписан", "проект"];
        if (was!.stages !== now.stages) changes["Условия"] = [was!.stages, now.stages];
        if (was!.dates !== now.dates) changes["Важные даты"] = [was!.dates, now.dates];
        if (Object.keys(changes).length) await logActivity(tx, { userId: u.id, action: "update", entityType: "contract", entityId: root, summary: `Изменён документ: ${docTitle(row)} · ${s.name}`, changes, ip });
      } else await logActivity(tx, { userId: u.id, action: "create", entityType: "contract", entityId: root, summary: `Внесён ${isDraft ? "проект" : "подписанный документ"}: ${docTitle(row)} · ${s.name}${now.stages ? `. ${now.stages}` : ""}`, ip });
      to = `/contracts/${root}${isDraft ? "#approval" : ""}`;
    });
    contractsChanged();
    revalidatePath(`/suppliers/${supplierId}`);
  });
  if (r) return r;
  redirect(to);
}

export async function deleteContractAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  let to = "/contracts";
  const r = await safe(async () => {
    const u = await requirePerm(PERMS.suppliersEdit);
    const c = await assertContractAccess(u, String(fd.get("id")), true);
    await db.transaction(async (tx) => {
      await tx.update(schema.supplierContracts).set({ deletedAt: new Date() }).where(eq(schema.supplierContracts.id, c.id));
      await logActivity(tx, { userId: u.id, action: "delete", entityType: "contract", entityId: c.rootId, summary: `${docTitle(c)} перемещён в удалённые` });
    });
    if (c.parentId) to = `/contracts/${c.parentId}`;
    contractsChanged();
    revalidatePath(`/suppliers/${c.supplierId}`);
  });
  if (r) return r;
  redirect(to);
}

/** Привязать к договору прежние заказы и авансы поставщика */
export async function linkToContractAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.ordersEdit);
    const contractId = String(fd.get("contractId"));
    const orders = fd.getAll("order").map(String).filter((x) => UUID.test(x));
    const pays = fd.getAll("payment").map(String).filter((x) => UUID.test(x));
    if (!orders.length && !pays.length) throw new UserError("Отметьте, что привязать");
    const uuids = (xs: string[]) => sql.join(xs.map((x) => sql`${x}::uuid`), sql`, `);
    await db.transaction(async (tx) => {
      const c = await assertContractAccess(u, contractId, false, tx);
      const list = orders.length ? ((await tx.execute(sql`SELECT o.id, o.number, o.supplier_id, o.legal_entity_id FROM purchase_orders o WHERE o.id IN (${uuids(orders)}) AND o.deleted_at IS NULL AND ${orderScope(u)}`)).rows as { id: string; number: number; supplier_id: string; legal_entity_id: string | null }[]) : [];
      if (list.length !== orders.length) throw new UserError("Часть заказов недоступна — обновите страницу");
      for (const o of list) {
        await contractForOrder(u, contractId, { supplierId: o.supplier_id, legalEntityId: o.legal_entity_id }, tx);
        await tx.update(schema.purchaseOrders).set({ contractId }).where(eq(schema.purchaseOrders.id, o.id));
        await logActivity(tx, { userId: u.id, action: "update", entityType: "order", entityId: o.id, summary: `Заказ ${orderNo(o.number)} отнесён к договору: ${docTitle(c)}` });
      }
      const ps = pays.length ? await tx.select().from(schema.payments).where(and(inArray(schema.payments.id, pays), isNull(schema.payments.orderId), isNull(schema.payments.deletedAt))) : [];
      if (ps.length !== pays.length) throw new UserError("Часть авансов недоступна — обновите страницу");
      for (const p of ps) {
        await contractForOrder(u, contractId, { supplierId: p.supplierId, legalEntityId: p.legalEntityId }, tx);
        await tx.update(schema.payments).set({ contractId }).where(eq(schema.payments.id, p.id));
      }
      await logActivity(tx, { userId: u.id, action: "update", entityType: "contract", entityId: contractId, summary: `Отнесено к договору: ${[list.length && `заказы ${list.map((o) => orderNo(o.number)).join(", ")}`, ps.length && `авансов ${ps.length}`].filter(Boolean).join("; ")}` });
    });
    contractsChanged();
    revalidatePath(`/contracts/${contractId}`);
    if (fd.get("from") === "order") revalidatePath(`/orders/${orders[0]}`);
    return { ok: "Привязано" };
  });
}

/** Отвязать аванс, отнесённый к договору по ошибке (у заказа договор меняется в «Редактировать») */
export async function unlinkPaymentAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.ordersEdit);
    const [p] = await db.select().from(schema.payments).where(and(eq(schema.payments.id, String(fd.get("id"))), isNull(schema.payments.orderId)));
    if (!p?.contractId) throw new UserError("Аванс не найден");
    await assertContractAccess(u, p.contractId);
    await db.update(schema.payments).set({ contractId: null }).where(eq(schema.payments.id, p.id));
    await logActivity(db, { userId: u.id, action: "update", entityType: "contract", entityId: p.contractId, summary: `Аванс ${fmtPrice(p.amount)} больше не относится к договору` });
    contractsChanged();
    revalidatePath(`/contracts/${p.contractId}`);
  });
}

// ---------- согласование ----------

const refresh = (rootId: string, supplierId?: string) => {
  contractsChanged();
  revalidatePath(`/contracts/${rootId}`);
  if (supplierId) revalidatePath(`/suppliers/${supplierId}`);
};

export async function submitApprovalAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.suppliersEdit);
    refresh(await submitDoc(u, String(fd.get("id")), fstr(fd.get("comment"))?.slice(0, 2000) ?? null));
  });
}

export async function withdrawApprovalAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.suppliersEdit);
    refresh(await withdrawDoc(u, String(fd.get("id"))));
  });
}

export async function decideApprovalAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.contractsApprove);
    const decision = String(fd.get("decision"));
    if (decision !== "approve" && decision !== "return") throw new UserError("Нажмите «Согласовать» или «Вернуть»");
    const answers = Object.fromEntries([...fd].filter(([k]) => k.startsWith("why:")).map(([k, v]) => [k.slice(4), String(v)]));
    refresh(await decideDoc(u, String(fd.get("approvalId")), decision === "approve", fstr(fd.get("comment"))?.slice(0, 2000) ?? null, answers));
  });
}

/** Документ подписан: скан, дата и подтверждение, что текст совпадает с согласованным */
export async function signContractAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.suppliersEdit);
    const id = String(fd.get("id"));
    await assertContractAccess(u, id, true);
    const { root, doc } = await docWithRoot(id);
    if (!doc.isDraft) throw new UserError("Документ уже отмечен подписанным");
    if (doc.state === "pending") throw new UserError("Документ ещё на согласовании");
    const agreed = doc.state === "approved";
    if (!agreed && !can(u, PERMS.contractsApprove)) throw new UserError("Сначала документ нужно согласовать");
    const why = fstr(fd.get("why"));
    if (!agreed && !why) throw new UserError("Напишите, почему документ подписан без согласования");
    const signedOn = fdate(fd.get("signedOn"));
    if (!signedOn) throw new UserError("Укажите дату подписания");
    if (signedOn > today()) throw new UserError("Дата подписания ещё не наступила");
    const files = formFiles(fd);
    if (!files.length) throw new UserError("Приложите скан с подписями");
    if (agreed && fd.get("same") !== "1") throw new UserError("Сверьте скан с согласованным текстом и поставьте галочку");
    await db.transaction(async (tx) => {
      const c = schema.supplierContracts;
      await tx.select({ id: c.id }).from(c).where(eq(c.id, id)).for("update");
      const now = (await docWithRoot(id, tx)).doc;
      if (now.state !== doc.state || now.termsHash !== doc.termsHash) throw new UserError("Документ только что изменили — обновите страницу");
      await tx.update(c).set({ isDraft: false, signedOn, signedById: u.id, updatedAt: new Date() }).where(eq(c.id, id));
      await saveUploadedFiles(tx, "contract", id, files, u.id);
      await logActivity(tx, { userId: u.id, action: "update", entityType: "contract", entityId: root.id, summary: `${docTitle(doc)} подписан ${fmtDate(signedOn)}. ${agreed ? "Скан сверен с согласованным текстом" : `Без согласования: ${why}`}` });
    });
    refresh(root.id, root.supplierId);
  });
}

export async function saveRulesAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.contractsApprove);
    const number = (k: string, label: string, max: number) => {
      const v = fnum(fd.get(k));
      if (v !== null && (!Number.isFinite(v) || v < 0 || v > max)) throw new UserError(`Проверьте поле «${label}»`);
      return v;
    };
    const lines = (k: string) => String(fd.get(k) ?? "").split("\n").map((x) => x.trim().slice(0, 300)).filter(Boolean).slice(0, 30);
    const old = await approvalRules();
    const next = {
      maxAdvance: number("maxAdvance", "Аванс", 100),
      maxGrowth: number("maxGrowth", "Рост цены", 1000),
      minRestDays: number("minRestDays", "Отсрочка", 365),
      text: lines("text"),
      risky: lines("risky"),
    };
    const flat = (r: typeof next) => ({ ...r, text: r.text.join("; "), risky: r.risky.join("; ") });
    const changes = diff(flat(old), flat(next), { maxAdvance: "Аванс не больше, %", maxGrowth: "Рост цены не больше, %", minRestDays: "Отсрочка не меньше, дней", text: "Проверить в тексте", risky: "Опасные слова" });
    await db.transaction(async (tx) => {
      await tx.insert(schema.settings).values({ key: "contractRules", value: next }).onConflictDoUpdate({ target: schema.settings.key, set: { value: next } });
      if (Object.keys(changes).length) await logActivity(tx, { userId: u.id, action: "update", entityType: "settings", entityId: "contractRules", summary: "Изменены правила проверки договоров", changes });
    });
    revalidatePath("/contracts/rules");
    return { ok: "Сохранено. Правила действуют для следующих отправок" };
  });
}
