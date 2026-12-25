import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity, notify } from "@/lib/audit";
import { AccessError } from "@/lib/auth";
import { APPROVAL_ROUTE, checkTerms, DEFAULT_RULES, type ApprovalRules, type Finding } from "@/lib/contract-approval";
import { checkClauses, findClauses, type Clause } from "@/lib/contract-clauses";
import { checkText } from "@/lib/contract-text";
import { docTitle } from "@/lib/contracts";
import { docxText } from "@/lib/docx";
import { UserError } from "@/lib/forms";
import { today } from "@/lib/format";
import { can, effectivePerms, PERMS, type Perm, type SessionUser } from "@/lib/permissions";
import { getFile } from "@/lib/storage";
import { assertContractAccess, loadContracts, type ContractView, type DocView } from "./contracts";
import { pricePoints, priceWindow, weightedStats, getWindowMode } from "./prices";

type X = Tx | typeof db;

export async function approvalRules(tx: X = db): Promise<ApprovalRules> {
  const [r] = await tx.select().from(schema.settings).where(eq(schema.settings.key, "contractRules"));
  return { ...DEFAULT_RULES, ...((r?.value as Partial<ApprovalRules>) ?? {}) };
}

/** Пока договор у согласующего, менять его нельзя: иначе согласуют не то, что видели */
export async function assertNotPending(contractId: string, tx: X = db) {
  const a = schema.contractApprovals;
  const [p] = await tx.select({ id: a.id }).from(a).where(and(eq(a.contractId, contractId), eq(a.status, "PENDING")));
  if (p) throw new UserError("Документ на согласовании, менять его нельзя. Сначала нажмите «Отозвать» на странице договора.");
}

export async function docWithRoot(id: string, tx: X = db): Promise<{ root: ContractView; doc: DocView }> {
  const [c] = await tx.select({ parentId: schema.supplierContracts.parentId }).from(schema.supplierContracts).where(eq(schema.supplierContracts.id, id));
  const [root] = await loadContracts(sql`r.id = ${c?.parentId ?? id}::uuid`, tx);
  const doc = root?.docs.find((d) => d.id === id);
  if (!doc) throw new AccessError("Договор не найден");
  return { root, doc };
}

const isDocx = (name: string) => /\.docx$/i.test(name);
const g = globalThis as unknown as { __docx?: Map<string, Awaited<ReturnType<typeof docxText>>> };
/** Текст прикреплённых Word-файлов. Файл под своим номером не меняется, поэтому прочитанное держим в памяти */
export async function wordTexts(fileIds: string[]) {
  const cache = (g.__docx ??= new Map());
  const files = fileIds.length ? await db.select().from(schema.documents).where(and(inArray(schema.documents.id, fileIds), isNull(schema.documents.deletedAt))).orderBy(asc(schema.documents.createdAt)) : [];
  return Promise.all(files.filter((f) => isDocx(f.fileName)).map(async (f) => {
    let r = cache.get(f.id);
    if (r === undefined) {
      try {
        r = await docxText(await getFile(f.storagePath));
        cache.set(f.id, r);
        if (cache.size > 40) cache.delete(cache.keys().next().value!);
      } catch (e) {
        console.error("Договор: файл не прочитан", e);
        r = null;
      }
    }
    return { id: f.id, name: f.fileName, text: r?.text ?? null, revisions: r?.revisions ?? false };
  }));
}

async function averages(productIds: string[]) {
  const out = new Map<string, number>();
  const w = priceWindow(6, await getWindowMode());
  const points = await pricePoints(productIds, w.from, w.to);
  for (const id of productIds) {
    const avg = weightedStats(points.filter((p) => p.productId === id)).avg;
    if (avg) out.set(id, avg);
  }
  return out;
}

/** Все замечания к документу: по правилам и по тексту Word */
export async function reviewDoc(root: ContractView, doc: DocView): Promise<Finding[]> {
  const [rules, avg, texts] = await Promise.all([approvalRules(), averages([...new Set(doc.stages.map((s) => s.productId))]), wordTexts(doc.fileIds)]);
  const out = checkTerms(doc, { hasLegal: !!root.legalId, signed: root.docs.filter((d) => d.id !== doc.id && !d.isDraft), avg, rules, today: today() });
  const read = texts.filter((t) => t.text);
  if (read.length) {
    const text = read.map((t) => t.text).join("\n");
    out.push(...checkText(doc, text), ...checkClauses(text, rules, !!doc.parentId));
  }
  for (const t of texts.filter((x) => x.revisions)) out.push({ key: `rev:${t.id}`, level: "bad", title: "В файле остались исправления", detail: `«${t.name}»: в Word есть непринятые правки. Примите или отклоните их и прикрепите файл заново.` });
  if (doc.fileIds.length && !read.length) out.push({ key: "scan", level: "warn", title: "Текст файла не прочитан", detail: "Программа читает только файлы Word (.docx). Сверьте цифры с файлом сами или прикрепите Word." });
  return out.sort((a, b) => Number(b.level === "bad") - Number(a.level === "bad"));
}

/** Места в договоре по каждому пункту правил; null — нет файла Word, искать не в чем */
export async function docClauses(doc: DocView, rules: ApprovalRules): Promise<Clause[] | null> {
  const read = (await wordTexts(doc.fileIds)).filter((t) => t.text);
  return read.length ? findClauses(read.map((t) => t.text).join("\n"), rules.text) : null;
}

async function usersWith(perm: Perm, tx: X): Promise<string[]> {
  const rows = (await tx.execute(sql`SELECT u.id, r.permissions, u.extra_permissions, u.revoked_permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active AND u.deleted_at IS NULL`)).rows as { id: string; permissions: string[]; extra_permissions: string[]; revoked_permissions: string[] }[];
  return rows.filter((x) => effectivePerms(x.permissions, x.extra_permissions, x.revoked_permissions).has(perm)).map((x) => x.id);
}

const link = (root: string) => `/contracts/${root}#approval`;

async function askStep(tx: Tx, step: number, root: ContractView, doc: DocView, u: SessionUser, comment: string | null) {
  const to = await usersWith(APPROVAL_ROUTE[step].perm, tx);
  if (!to.length) throw new UserError(`Согласовать некому: ни у кого нет права «Согласовывать договоры»`);
  for (const id of to) if (id !== u.id) await notify(tx, { userId: id, type: "contract_approval", title: `Согласуйте: ${docTitle(doc)}, ${root.supplier}`, body: [`Отправил(а) ${u.name}`, comment].filter(Boolean).join(". "), link: link(root.id) });
}

export async function submitDoc(u: SessionUser, id: string, comment: string | null) {
  await assertContractAccess(u, id, true);
  const { root, doc } = await docWithRoot(id);
  if (doc.state === "signed") throw new UserError("Документ уже подписан");
  if (doc.state === "pending" || doc.state === "approved") throw new UserError(doc.state === "pending" ? "Документ уже на согласовании" : "Документ уже согласован");
  if (!doc.fileIds.length) throw new UserError("Прикрепите файл договора: согласуется именно он");
  const findings = await reviewDoc(root, doc);
  const files = await db.select({ id: schema.documents.id, name: schema.documents.fileName }).from(schema.documents).where(inArray(schema.documents.id, doc.fileIds));
  await db.transaction(async (tx) => {
    // пока читали файл, документ могли поправить
    await tx.select({ id: schema.supplierContracts.id }).from(schema.supplierContracts).where(eq(schema.supplierContracts.id, id)).for("update");
    const now = (await docWithRoot(id, tx)).doc;
    if (now.termsHash !== doc.termsHash || now.fileIds.join() !== doc.fileIds.join() || now.state !== doc.state) throw new UserError("Документ только что изменили. Обновите страницу и проверьте его ещё раз.");
    const a = schema.contractApprovals;
    await tx.update(a).set({ status: "WITHDRAWN", finishedAt: new Date() }).where(and(eq(a.contractId, id), eq(a.status, "PENDING")));
    await tx.insert(a).values({ contractId: id, submittedById: u.id, comment, termsHash: doc.termsHash, files, findings });
    await askStep(tx, 0, root, doc, u, comment);
    await logActivity(tx, { userId: u.id, action: "update", entityType: "contract", entityId: root.id, summary: `${docTitle(doc)} отправлен на согласование${findings.length ? `. Замечаний: ${findings.length}, серьёзных: ${findings.filter((f) => f.level === "bad").length}` : ""}${comment ? `. ${comment}` : ""}` });
  });
  return root.id;
}

export async function withdrawDoc(u: SessionUser, id: string) {
  const c = await assertContractAccess(u, id, true);
  const a = schema.contractApprovals;
  await db.transaction(async (tx) => {
    const [r] = await tx.update(a).set({ status: "WITHDRAWN", finishedAt: new Date() }).where(and(eq(a.contractId, id), eq(a.status, "PENDING"))).returning();
    if (!r) throw new UserError("Решение уже принято — обновите страницу");
    await logActivity(tx, { userId: u.id, action: "update", entityType: "contract", entityId: c.rootId, summary: `${docTitle(c)} отозван с согласования` });
  });
  return c.rootId;
}

export async function decideDoc(u: SessionUser, approvalId: string, approve: boolean, comment: string | null, answers: Record<string, string>) {
  const a = schema.contractApprovals;
  const st = schema.contractApprovalSteps;
  return db.transaction(async (tx) => {
    const [ap] = /^[0-9a-f-]{36}$/.test(approvalId) ? await tx.select().from(a).where(eq(a.id, approvalId)).for("update") : [];
    if (!ap || ap.status !== "PENDING") throw new UserError("Документ уже не ждёт решения — обновите страницу");
    await assertContractAccess(u, ap.contractId, false, tx);
    // правка договора и решение не могут пройти одновременно
    await tx.select({ id: schema.supplierContracts.id }).from(schema.supplierContracts).where(eq(schema.supplierContracts.id, ap.contractId)).for("update");
    const { root, doc } = await docWithRoot(ap.contractId, tx);
    const step = (await tx.select({ s: st.step }).from(st).where(eq(st.approvalId, ap.id))).length;
    const role = APPROVAL_ROUTE[step];
    if (!role || !can(u, role.perm)) throw new AccessError("Согласовать этот документ может только согласующий");
    if (doc.state !== "pending") throw new UserError("Документ изменился после отправки. Его нужно отправить на согласование заново.");
    const bad = ap.findings.filter((f) => f.level === "bad");
    const said = Object.fromEntries(bad.map((f) => [f.key, (answers[f.key] ?? "").trim().slice(0, 1000)]).filter(([, v]) => v));
    if (approve) {
      const empty = bad.filter((f) => !said[f.key]);
      if (empty.length) throw new UserError(`Напишите, почему принято: ${empty.map((f) => `«${f.title}»`).join(", ")}`);
    } else if (!comment) throw new UserError("Напишите, что исправить");
    await tx.insert(st).values({ approvalId: ap.id, step, title: role.title, decision: approve ? "APPROVED" : "RETURNED", userId: u.id, comment, answers: approve ? said : {} });
    const last = step === APPROVAL_ROUTE.length - 1;
    if (!approve || last) await tx.update(a).set({ status: approve ? "APPROVED" : "RETURNED", finishedAt: new Date() }).where(eq(a.id, ap.id));
    else await askStep(tx, step + 1, root, doc, u, null);
    if (ap.submittedById !== u.id && (!approve || last))
      await notify(tx, { userId: ap.submittedById, type: "contract_approval", title: `${approve ? "Согласован" : "Возвращён"}: ${docTitle(doc)}, ${root.supplier}`, body: [comment, approve && "Подпишите и приложите скан"].filter(Boolean).join(". "), link: link(root.id) });
    const why = bad.filter((f) => said[f.key]).map((f) => `${f.title}: ${said[f.key]}`).join("; ");
    await logActivity(tx, { userId: u.id, action: "update", entityType: "contract", entityId: root.id, summary: `${docTitle(doc)} ${approve ? "согласован" : "возвращён"}${ap.submittedById === u.id ? " (отправил и решил один человек)" : ""}${comment ? `. ${comment}` : ""}${why ? `. Принятые замечания — ${why}` : ""}` });
    return root.id;
  });
}

/** История согласований документов: последние — сверху */
export async function approvalHistory(ids: string[]) {
  const a = schema.contractApprovals;
  const st = schema.contractApprovalSteps;
  const rows = ids.length ? await db.select({ a, by: schema.users.name }).from(a).innerJoin(schema.users, eq(schema.users.id, a.submittedById)).where(inArray(a.contractId, ids)).orderBy(desc(a.submittedAt)) : [];
  const steps = rows.length ? await db.select({ s: st, by: schema.users.name }).from(st).innerJoin(schema.users, eq(schema.users.id, st.userId)).where(inArray(st.approvalId, rows.map((r) => r.a.id))).orderBy(asc(st.step)) : [];
  return rows.map((r) => ({ ...r.a, by: r.by, steps: steps.filter((s) => s.s.approvalId === r.a.id).map((s) => ({ ...s.s, by: s.by })) }));
}
export type ApprovalRound = Awaited<ReturnType<typeof approvalHistory>>[number];

/** Кого скрывать в тексте договора: стороны и их люди */
export async function partyNames(root: ContractView) {
  const [s] = await db.select().from(schema.suppliers).where(eq(schema.suppliers.id, root.supplierId));
  const legal = await db.select().from(schema.legalEntities);
  const ours = legal.flatMap((l) => [l.name, l.shortName]);
  return [
    ...[s?.name, s?.legalName, s?.contactPerson].map((n) => ({ name: n, as: "Поставщик" })),
    ...ours.map((n) => ({ name: n, as: "Покупатель" })),
  ].filter((x): x is { name: string; as: string } => !!x.name && x.name.trim().length >= 3);
}
export const canApprove = (u: SessionUser) => can(u, PERMS.contractsApprove);
