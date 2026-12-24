import "server-only";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity } from "@/lib/audit";
import { AccessError } from "@/lib/auth";
import { docState, termsKey, type DocState, type Finding } from "@/lib/contract-approval";
import { buildPlan, contractNotices, contractTerm, docTitle, sortDocs, type ContractDoc, type ContractPlan, type Stage } from "@/lib/contracts";
import { UserError } from "@/lib/forms";
import { today } from "@/lib/format";
import { can, PERMS, seesAllContracts, type SessionUser } from "@/lib/permissions";
import { putFile } from "@/lib/storage";
import { ITEM_STATS } from "./orders";

type X = Tx | typeof db;

function groupBy<T, K>(xs: T[], key: (x: T) => K) {
  const m = new Map<K, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}

/** Кому видны договоры: руководителю и тем, кому выдано право, — все, остальным — только поставщиков, за которых они отвечают */
export const contractScope = (u: SessionUser, supplierId: SQL) => (seesAllContracts(u) ? sql`TRUE` : sql`EXISTS (SELECT 1 FROM supplier_buyers sb WHERE sb.supplier_id = ${supplierId} AND sb.user_id = ${u.id})`);

/** Записи журнала о договорах — только тем, кому виден сам договор (псевдоним журнала l) */
export const contractLogScope = (u: SessionUser) =>
  seesAllContracts(u) ? sql`TRUE` : sql`(l.entity_type <> 'contract' OR l.user_id = ${u.id} OR EXISTS (SELECT 1 FROM supplier_contracts lc JOIN supplier_buyers sb ON sb.supplier_id = lc.supplier_id WHERE lc.id::text = l.entity_id AND sb.user_id = ${u.id}))`;

export async function canSeeContracts(u: SessionUser, supplierId: string, tx: X = db) {
  if (seesAllContracts(u)) return true;
  const [r] = await tx.select({ id: schema.supplierBuyers.userId }).from(schema.supplierBuyers).where(and(eq(schema.supplierBuyers.supplierId, supplierId), eq(schema.supplierBuyers.userId, u.id)));
  return !!r;
}

/** Договор или допсоглашение с проверкой доступа; rootId — основной договор */
export async function assertContractAccess(u: SessionUser, id: string, write = false, tx: X = db) {
  const [c] = /^[0-9a-f-]{36}$/.test(id) ? await tx.select().from(schema.supplierContracts).where(eq(schema.supplierContracts.id, id)) : [];
  if (!c || c.deletedAt) throw new AccessError("Договор не найден");
  if (!(await canSeeContracts(u, c.supplierId, tx))) throw new AccessError("Договор с поставщиком, за которого отвечает другой закупщик");
  if (write && !can(u, PERMS.suppliersEdit)) throw new AccessError();
  return { ...c, rootId: c.parentId ?? c.id };
}

/** Можно ли отнести заказ или аванс к договору: тот же поставщик и то же наше юрлицо */
export async function contractForOrder(u: SessionUser, contractId: string, o: { supplierId: string; legalEntityId: string | null }, tx: X = db) {
  const c = await assertContractAccess(u, contractId, false, tx);
  if (c.parentId) throw new UserError("Заказ привязывается к основному договору, а не к допсоглашению");
  if (c.supplierId !== o.supplierId) throw new UserError("Договор заключён с другим поставщиком");
  if (c.legalEntityId && o.legalEntityId && c.legalEntityId !== o.legalEntityId) throw new UserError(`${docTitle(c)} заключён с другим нашим юрлицом`);
  return c;
}

/** Срок договора r с учётом подписанных допсоглашений (SQL для LATERAL). Порядок документов — как в sortDocs */
const TERM = sql`
  SELECT c.valid_until FROM supplier_contracts c
  WHERE (c.id = r.id OR (c.parent_id = r.id AND NOT c.keeps_term AND NOT c.is_draft)) AND c.deleted_at IS NULL
  ORDER BY (c.parent_id IS NOT NULL) DESC, c.date DESC NULLS FIRST, c.created_at DESC LIMIT 1`;

/** Актуальный подписанный договор поставщика: бессрочный или с самым поздним сроком (SQL для LATERAL). legalId — сначала договор с этим нашим юрлицом */
export const CURRENT_CONTRACT = (supplierId: SQL = sql`s.id`, legalId?: string | null) => sql`
  SELECT r.id, r.number, r.date, t.valid_until FROM supplier_contracts r JOIN LATERAL (${TERM}) t ON TRUE
  WHERE r.supplier_id = ${supplierId} AND r.parent_id IS NULL AND NOT r.is_draft AND r.deleted_at IS NULL
  ORDER BY ${legalId ? sql`(r.legal_entity_id = ${legalId}) DESC NULLS LAST,` : sql``} t.valid_until DESC NULLS FIRST, r.date DESC NULLS LAST, r.created_at DESC LIMIT 1`;

export interface DocView extends ContractDoc {
  note: string | null;
  updatedAt: string;
  remindedAt: string | null;
  dates: { date: string; text: string }[];
  isDraft: boolean;
  signedOn: string | null;
  fileIds: string[];
  /** отпечаток условий: по нему видно, что после согласования их поменяли */
  termsHash: string;
  approval: { id: string; status: string; termsHash: string; files: { id: string; name: string }[]; findings: Finding[] } | null;
  state: DocState;
}
export interface ContractView {
  id: string;
  title: string;
  number: string | null;
  supplierId: string;
  supplier: string;
  legalId: string | null;
  legal: string | null;
  /** основной договор ещё не подписан: график и платежи — предварительные, напоминаний нет */
  draft: boolean;
  /** срок с учётом допсоглашений; null — бессрочный */
  until: string | null;
  docs: DocView[];
  dates: { date: string; text: string; docId: string }[];
  files: number;
  plan: ContractPlan;
}

/** Договоры с допсоглашениями, условиями и фактом. where — по основному договору (псевдоним r) */
export async function loadContracts(where: SQL, tx: X = db): Promise<ContractView[]> {
  const docs = (
    await tx.execute(sql`
      SELECT c.id, c.parent_id, c.number, c.date::text AS date, c.valid_until::text AS valid_until, c.keeps_term, c.note, c.created_at::text AS created_at, (c.updated_at AT TIME ZONE 'Europe/Moscow')::text AS updated_at, c.reminded_at::text AS reminded_at, c.is_draft, c.signed_on::text AS signed_on,
        r.id AS root_id, r.supplier_id, s.name AS supplier, r.legal_entity_id, COALESCE(le.short_name, le.name) AS legal,
        ARRAY(SELECT d.id::text FROM documents d WHERE d.entity_type = 'contract' AND d.entity_id = c.id AND d.deleted_at IS NULL ORDER BY d.created_at) AS file_ids
      FROM supplier_contracts r
      JOIN supplier_contracts c ON c.id = r.id OR c.parent_id = r.id
      JOIN suppliers s ON s.id = r.supplier_id
      LEFT JOIN legal_entities le ON le.id = r.legal_entity_id
      WHERE r.parent_id IS NULL AND r.deleted_at IS NULL AND c.deleted_at IS NULL AND s.deleted_at IS NULL AND ${where}`)
  ).rows as { id: string; parent_id: string | null; number: string | null; date: string | null; valid_until: string | null; keeps_term: boolean; note: string | null; created_at: string; updated_at: string; reminded_at: string | null; root_id: string; supplier_id: string; supplier: string; legal_entity_id: string | null; legal: string | null; is_draft: boolean; signed_on: string | null; file_ids: string[] }[];
  if (!docs.length) return [];
  const list = (xs: string[]) => sql.join([...new Set(xs)].map((x) => sql`${x}::uuid`), sql`, `);
  const ids = list(docs.map((d) => d.id));
  const roots = list(docs.map((d) => d.root_id));
  const [st, wk, dt, items, pays, ap] = await Promise.all([
    tx.execute(sql`SELECT cs.id, cs.contract_id, cs.product_id, pr.name, pr.unit, cs.price::float AS price, cs.advance_percent::float AS pct, cs.advance_due::text AS due, cs.rest_days
      FROM contract_stages cs JOIN products pr ON pr.id = cs.product_id WHERE cs.contract_id IN (${ids}) ORDER BY cs.sort_order`),
    tx.execute(sql`SELECT w.stage_id, w.month::text AS month, w.week, w.start_date::text AS start, w.qty::float AS qty
      FROM contract_weeks w JOIN contract_stages cs ON cs.id = w.stage_id WHERE cs.contract_id IN (${ids}) ORDER BY w.month, w.week`),
    tx.execute(sql`SELECT contract_id, date::text AS date, text FROM contract_dates WHERE contract_id IN (${ids}) ORDER BY date, text`),
    // закрытая позиция больше не ждёт остаток: считаем то, что по ней пришло
    tx.execute(sql`WITH ${ITEM_STATS}
      SELECT o.contract_id, o.id AS order_id, i.product_id, i.due_date::text AS due, SUM(CASE WHEN i.is_closed THEN i.delivered ELSE i.qty END)::float AS ordered, SUM(i.delivered)::float AS delivered, SUM(i.qty * COALESCE(i.price, 0))::float AS amount
      FROM purchase_orders o JOIN item_stats i ON i.order_id = o.id
      WHERE o.contract_id IN (${roots}) AND o.deleted_at IS NULL AND o.status <> 'CANCELLED' GROUP BY o.contract_id, o.id, i.product_id, i.due_date`),
    tx.execute(sql`SELECT COALESCE(o.contract_id, p.contract_id) AS contract_id, p.order_id, SUM(p.amount)::float AS paid
      FROM payments p LEFT JOIN purchase_orders o ON o.id = p.order_id
      WHERE p.deleted_at IS NULL AND ((o.contract_id IN (${roots}) AND o.deleted_at IS NULL AND o.status <> 'CANCELLED') OR (p.order_id IS NULL AND p.contract_id IN (${roots})))
      GROUP BY 1, 2`),
    tx.execute(sql`SELECT DISTINCT ON (contract_id) contract_id, id, status, terms_hash, files, findings FROM contract_approvals WHERE contract_id IN (${ids}) ORDER BY contract_id, submitted_at DESC`),
  ]);
  const weeks = groupBy(wk.rows as { stage_id: string; month: string; week: number; start: string; qty: number }[], (w) => w.stage_id);
  const stages = groupBy(st.rows as { id: string; contract_id: string; product_id: string; name: string; unit: string; price: number | null; pct: number; due: string | null; rest_days: number }[], (s) => s.contract_id);
  const dates = groupBy(dt.rows as { contract_id: string; date: string; text: string }[], (d) => d.contract_id);
  const facts = groupBy(items.rows as { contract_id: string; order_id: string; product_id: string; due: string | null; ordered: number; delivered: number; amount: number }[], (i) => i.contract_id);
  const paid = groupBy(pays.rows as { contract_id: string; order_id: string | null; paid: number }[], (p) => p.contract_id);

  const approvals = new Map((ap.rows as { contract_id: string; id: string; status: string; terms_hash: string; files: { id: string; name: string }[]; findings: Finding[] }[]).map((a) => [a.contract_id, { id: a.id, status: a.status, termsHash: a.terms_hash, files: a.files, findings: a.findings }]));

  return [...groupBy(docs, (d) => d.root_id).values()].map((rows) => {
    const own: DocView[] = sortDocs(
      rows.map((d) => {
        const base = {
        id: d.id, parentId: d.parent_id, number: d.number, date: d.date, validUntil: d.valid_until, keepsTerm: d.keeps_term, note: d.note, createdAt: d.created_at, updatedAt: d.updated_at, remindedAt: d.reminded_at,
        dates: (dates.get(d.id) ?? []).map((x) => ({ date: x.date, text: x.text })),
        stages: (stages.get(d.id) ?? []).map(
          (s): Stage => ({ productId: s.product_id, product: s.name, unit: s.unit, price: s.price, advancePercent: s.pct, advanceDue: s.due, restDays: s.rest_days, weeks: (weeks.get(s.id) ?? []).map(({ month, week, start, qty }) => ({ month, week, start, qty })) }),
        ),
        };
        const termsHash = createHash("sha256").update(termsKey(base, d.supplier_id, d.parent_id ? null : d.legal_entity_id)).digest("hex");
        const approval = approvals.get(d.id) ?? null;
        return { ...base, isDraft: d.is_draft, signedOn: d.signed_on, fileIds: d.file_ids, termsHash, approval, state: docState({ isDraft: d.is_draft, termsHash, fileIds: d.file_ids }, approval) };
      }),
    );
    const root = rows.find((d) => !d.parent_id)!;
    // неподписанное допсоглашение ничего не меняет, пока его не подпишут
    const live = own.filter((d) => !d.parentId || !d.isDraft);
    const goods = new Set(live.flatMap((d) => d.stages.map((s) => s.productId)));
    const its = facts.get(root.id) ?? [];
    // в заказе могут быть и товары не из договора: к договору относится доля оплаты по сумме его товаров
    const share = (orderId: string) => {
      const o = its.filter((i) => i.order_id === orderId);
      const all = o.reduce((s, i) => s + i.amount, 0);
      return all > 0 ? o.filter((i) => goods.has(i.product_id)).reduce((s, i) => s + i.amount, 0) / all : 1;
    };
    const money = (paid.get(root.id) ?? []).reduce((s, p) => s + p.paid * (p.order_id && goods.size ? share(p.order_id) : 1), 0);
    return {
      id: root.id, title: docTitle(own[0]), number: root.number, supplierId: root.supplier_id, supplier: root.supplier, legalId: root.legal_entity_id, legal: root.legal,
      draft: root.is_draft,
      until: contractTerm(live),
      docs: own,
      dates: live.flatMap((d) => d.dates.map((x) => ({ ...x, docId: d.id }))).sort((a, b) => a.date.localeCompare(b.date)),
      files: rows.reduce((s, d) => s + d.file_ids.length, 0),
      plan: buildPlan(live, { items: its.map((i) => ({ productId: i.product_id, due: i.due, ordered: i.ordered, delivered: i.delivered })), paid: money }),
    };
  });
}

/** Договоры поставщика для выбора в заказе и авансе: только с тем же нашим юрлицом, если оно известно */
export async function contractChoices(u: SessionUser, supplierId: string, legalId?: string | null) {
  if (!(await canSeeContracts(u, supplierId))) return [];
  const rows = await db
    .select({ id: schema.supplierContracts.id, number: schema.supplierContracts.number, date: schema.supplierContracts.date, parentId: schema.supplierContracts.parentId, legal: schema.supplierContracts.legalEntityId })
    .from(schema.supplierContracts)
    .where(and(eq(schema.supplierContracts.supplierId, supplierId), isNull(schema.supplierContracts.parentId), isNull(schema.supplierContracts.deletedAt)))
    .orderBy(sql`${schema.supplierContracts.date} DESC NULLS LAST`);
  return rows.filter((r) => !legalId || !r.legal || r.legal === legalId).map((r) => ({ value: r.id, label: docTitle(r) }));
}

/** Черновик заказа по графику: недели месяца (или одна неделя), которые ещё не заказаны полностью */
export async function contractDraft(u: SessionUser, id: string, month: string, week: string) {
  if (!(await db.select({ id: schema.supplierContracts.id }).from(schema.supplierContracts).where(and(eq(schema.supplierContracts.id, id), isNull(schema.supplierContracts.deletedAt)))).length) return null;
  const c = await assertContractAccess(u, id);
  const [v] = await loadContracts(sql`r.id = ${c.rootId}::uuid`);
  if (!v) return null;
  const d = today();
  const lines = v.plan.lines.filter((l) => l.month === month && (!week || l.start === week) && l.ordered < l.qty);
  const at = (start: string) => (start < d ? d : start);
  const due = lines.length ? at(lines[0].start) : null;
  return {
    id: v.id, title: v.title, draft: v.draft, supplierId: v.supplierId, legalId: v.legalId, due,
    items: lines.map((l) => ({ productName: l.product, qty: String(Math.round((l.qty - l.ordered) * 1000) / 1000), price: l.price === null ? "" : String(l.price), due: at(l.start) === due ? "" : at(l.start) })),
  };
}

/** Договор ещё не подписан: заказ и оплата по нему — только после подтверждения и с записью в журнале */
export const unsignedWarning = (c: { parentId: string | null; number: string | null; date: string | null }) => `${docTitle(c)} ещё не подписан: обязательства поставщика не закреплены. Всё равно продолжить? Запись об этом останется в журнале.`;

const MAX = 20 * 1024 * 1024;
const ALLOWED = /\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?|csv|txt|zip|rar|7z|odt|ods)$/i;

/** Сохранить загруженные файлы и привязать к объекту (договор, заказ…). Общая проверка размера и типа. */
export async function saveUploadedFiles(tx: Tx | typeof db, entityType: string, entityId: string, files: File[], userId: string) {
  for (const f of files) {
    if (f.size > MAX) throw new UserError(`«${f.name}» больше 20 МБ`);
    if (!ALLOWED.test(f.name)) throw new UserError(`Тип файла «${f.name}» не поддерживается`);
  }
  for (const f of files) {
    const key = `${entityType}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}${path.extname(f.name).toLowerCase()}`;
    const stored = await putFile(key, Buffer.from(await f.arrayBuffer()), f.type);
    await tx.insert(schema.documents).values({ entityType, entityId, fileName: f.name, mimeType: f.type || "application/octet-stream", size: f.size, storagePath: stored, uploadedById: userId });
    await logActivity(tx, { userId, action: "upload", entityType, entityId, summary: `Загружен документ «${f.name}»` });
  }
}

export const formFiles = (fd: FormData, name = "file") => fd.getAll(name).filter((f): f is File => f instanceof File && f.size > 0);

const EVERY = 10 * 60e3;
const g = globalThis as unknown as { __contracts?: number };
/** Договор изменили — проверить напоминания при следующем открытии страницы, не дожидаясь очереди */
export const contractsChanged = () => void (g.__contracts = 0);

/**
 * Напоминания по договорам: платежи, объём месяца, важные даты, окончание срока — ответственным закупщикам и руководителям.
 * Вызывается при открытии страниц и фоновой задачей, но не чаще раза в 10 минут. Каждое напоминание — один раз (contract_notices).
 */
export async function ensureContractReminders() {
  if (Date.now() - (g.__contracts ?? 0) < EVERY) return;
  g.__contracts = Date.now();
  try {
    const d = today();
    // по проекту платить и заказывать ещё не обязаны
    const all = await loadContracts(sql`NOT r.is_draft`);
    for (const c of all) {
      // у поставщика уже есть договор на более поздний срок — об этом не напоминаем
      const replaced = all.some((x) => x.id !== c.id && x.supplierId === c.supplierId && c.until !== null && (x.until === null || x.until > c.until));
      const before = c.docs.some((x) => x.remindedAt && x.validUntil === c.until);
      const since = c.docs.map((x) => x.updatedAt.slice(0, 10)).sort().at(-1)!;
      const list = contractNotices({ title: c.title, supplier: c.supplier, until: replaced || before ? null : c.until, dates: c.dates, since }, c.plan, d);
      for (const n of list)
        await db.transaction(async (tx) => {
          const [fresh] = await tx.insert(schema.contractNotices).values({ contractId: c.id, key: n.key }).onConflictDoNothing().returning();
          if (!fresh) return;
          await tx.execute(sql`
            INSERT INTO notifications (user_id, type, title, body, link)
            SELECT x.id, ${n.type}, ${n.title}, ${n.body}, ${`/contracts/${c.id}`} FROM (
              SELECT us.id FROM supplier_buyers sb JOIN users us ON us.id = sb.user_id WHERE sb.supplier_id = ${c.supplierId} AND us.is_active
              UNION
              SELECT us.id FROM users us JOIN roles r ON r.id = us.role_id WHERE r.code = 'ADMIN' AND us.is_active AND NOT ${PERMS.contractsViewAll} = ANY(us.revoked_permissions)
            ) x`);
        });
    }
  } catch (e) {
    // напоминание не должно мешать открыть страницу
    g.__contracts = 0;
    console.error("Напоминания по договорам: ошибка", e);
  }
}
