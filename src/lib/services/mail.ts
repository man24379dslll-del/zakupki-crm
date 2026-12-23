/**
 * Письма сотрудникам через почтовый сервис (Unisender Go / UniOne, отправка по HTTPS: SMTP на Railway Hobby закрыт).
 * Переменные Railway задаёт пользователь: MAIL_API_KEY, MAIL_FROM; без них ничего не отправляется.
 * Раз в полминуты (src/instrumentation.ts) mailTick(): уведомления → очередь mail_outbox → отправка с повторами.
 * Без "server-only": проверяется скриптом вне Next.
 */
import { and, asc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../../db";
import { TASK_ACTIVE } from "../task-flow";
import { isWorkday, nextWorkday } from "../workdays";
import { commentsMail, digestMail, isEmail, MAIL_ALWAYS, MAIL_LATER, MAIL_NOW, MAIL_WAIT_MIN, mskDate, mskHour, noticeMail, refusal, renderMail, retryIn, type DigestTask, type Mail } from "../mail-text";

const N = schema.notifications;
const O = schema.mailOutbox;
const U = schema.users;
const DAY = 864e5;
const DIGEST_FROM = 9;
const DIGEST_TO = 12; // сервер утром не работал — сводка уйдёт позже, но не днём

export function mailConfig() {
  const key = process.env.MAIL_API_KEY?.trim();
  const from = process.env.MAIL_FROM?.trim();
  if (!key || !isEmail(from)) return null;
  return { key, from, fromName: process.env.MAIL_FROM_NAME?.trim() || "CRM закупок", url: (process.env.MAIL_API_URL?.trim() || "https://go1.unisender.ru/ru/transactional/api/v1").replace(/\/+$/, "") };
}
const baseUrl = () => (process.env.APP_URL?.trim() || `https://${process.env.RAILWAY_PUBLIC_DOMAIN ?? "localhost:3000"}`).replace(/\/+$/, "");

const enqueue = (tx: Tx | typeof db, userId: string, toEmail: string, kind: string, m: Mail, now: Date) => tx.insert(O).values({ userId, toEmail, kind, ...m, createdAt: now, nextTryAt: now }).returning({ id: O.id });

/** Момент подключения почты: уведомления, которые были раньше, письмами не рассылаем */
async function mailSince(tx: Tx, now: Date) {
  await tx.insert(schema.settings).values({ key: "mailSince", value: now.toISOString() }).onConflictDoNothing();
  const [s] = await tx.select().from(schema.settings).where(eq(schema.settings.key, "mailSince"));
  return new Date(String(s.value));
}

/** Новые уведомления → письма в очереди. Сутки спустя уведомление уже не отправляется */
async function collect(tx: Tx, now: Date) {
  const since = new Date(Math.max((await mailSince(tx, now)).getTime(), now.getTime() - DAY));
  const rows = await tx
    .select({ id: N.id, userId: N.userId, type: N.type, title: N.title, body: N.body, link: N.link, createdAt: N.createdAt, readAt: N.readAt, email: U.email, off: U.emailOff, active: U.isActive, deletedAt: U.deletedAt })
    .from(N)
    .innerJoin(U, eq(U.id, N.userId))
    .where(and(isNull(N.mailedAt), gt(N.createdAt, since), inArray(N.type, [...MAIL_NOW, ...MAIL_LATER])))
    .orderBy(asc(N.createdAt));
  const done: string[] = [];
  const people = new Map<string, { email: string; now: typeof rows; later: typeof rows }>();
  for (const r of rows) {
    const email = r.email?.trim();
    // почты нет, письма отключены или комментарий уже прочитан — письма не будет и потом
    if (!isEmail(email) || !r.active || r.deletedAt || (r.off && !MAIL_ALWAYS.includes(r.type)) || (MAIL_LATER.includes(r.type) && r.readAt)) {
      done.push(r.id);
      continue;
    }
    const p = people.get(r.userId) ?? { email, now: [], later: [] };
    p[MAIL_LATER.includes(r.type) ? "later" : "now"].push(r);
    people.set(r.userId, p);
  }
  for (const [userId, p] of people) {
    if (p.now.length) {
      await enqueue(tx, userId, p.email, "now", noticeMail(baseUrl(), p.now), now);
      done.push(...p.now.map((r) => r.id));
    }
    if (p.later.length && p.later[0].createdAt.getTime() <= now.getTime() - MAIL_WAIT_MIN * 60e3) {
      await enqueue(tx, userId, p.email, "comments", commentsMail(baseUrl(), p.later), now);
      done.push(...p.later.map((r) => r.id));
    }
  }
  if (done.length) await tx.update(N).set({ mailedAt: now }).where(inArray(N.id, done));
}

/** Сводка по задачам: утром рабочего дня, один раз */
async function digest(tx: Tx, now: Date) {
  const today = mskDate(now);
  const h = mskHour(now);
  if (h < DIGEST_FROM || h >= DIGEST_TO || !isWorkday(today)) return;
  const [last] = await tx.select().from(schema.settings).where(eq(schema.settings.key, "mailDigestDate"));
  if (last?.value === today) return;
  await tx.insert(schema.settings).values({ key: "mailDigestDate", value: today }).onConflictDoUpdate({ target: schema.settings.key, set: { value: today } });
  const T = schema.tasks;
  const rows = await tx
    .select({ id: T.id, title: T.title, due: T.dueDate, orderNumber: schema.purchaseOrders.number, userId: U.id, email: U.email })
    .from(T)
    .innerJoin(U, eq(U.id, T.assigneeId))
    .leftJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, T.orderId))
    .where(and(isNull(T.deletedAt), inArray(T.status, TASK_ACTIVE), lt(T.dueDate, new Date(`${nextWorkday(today)}T00:00:00+03:00`)), eq(U.isActive, true), isNull(U.deletedAt), eq(U.emailOff, false)));
  const by = new Map<string, { email: string; tasks: DigestTask[] }>();
  for (const r of rows) {
    const email = r.email?.trim();
    if (!isEmail(email)) continue;
    const p = by.get(r.userId) ?? { email, tasks: [] };
    p.tasks.push({ id: r.id, title: r.title, due: r.due!, orderNumber: r.orderNumber });
    by.set(r.userId, p);
  }
  for (const [userId, p] of by) {
    const m = digestMail(baseUrl(), p.tasks, now);
    if (m) await enqueue(tx, userId, p.email, "digest", m, now);
  }
  // тексты писем храним месяц
  await tx.delete(O).where(lt(O.createdAt, new Date(now.getTime() - 30 * DAY)));
}

type Row = typeof O.$inferSelect;
type Result = { ok: true } | { ok: false; error: string; permanent: boolean; service: boolean };

/** Один запрос к почтовому сервису. service — не работает сам сервис или ключ: остальные письма сейчас тоже не уйдут */
async function post(m: Row): Promise<Result> {
  const c = mailConfig();
  if (!c) return { ok: false, error: "почта не подключена", permanent: false, service: true };
  let http = 0;
  let r: { status?: string; code?: number; message?: string; failed_emails?: Record<string, string> } = {};
  try {
    const res = await fetch(`${c.url}/email/send.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-API-KEY": c.key },
      body: JSON.stringify({ message: { recipients: [{ email: m.toEmail }], subject: m.subject, body: { html: m.html, plaintext: m.text }, from_email: c.from, from_name: c.fromName, idempotence_key: m.id } }),
      signal: AbortSignal.timeout(15000),
    });
    http = res.status;
    r = await res.json().catch(() => ({}));
  } catch {
    return { ok: false, error: "почтовый сервис не отвечает", permanent: false, service: true };
  }
  const bad = Object.values(r.failed_emails ?? {})[0];
  if (bad) return { ok: false, service: false, ...refusal(bad) };
  if (http === 200 && r.status === "success") return { ok: true };
  if (http === 401 || http === 403) return { ok: false, error: `почтовый сервис не принял ключ или адрес отправителя (${r.message?.slice(0, 200) ?? http})`, permanent: false, service: true };
  return { ok: false, error: `почтовый сервис ответил: ${r.message?.slice(0, 200) ?? `ошибка ${http}`}`, permanent: false, service: http === 429 || http >= 500 || http === 404 };
}

async function deliver(m: Row, now: Date, once = false) {
  const r = await post(m);
  const tries = m.tries + 1;
  if (r.ok) await db.update(O).set({ sentAt: new Date(), tries, error: null }).where(eq(O.id, m.id));
  else {
    const wait = r.permanent || once ? null : retryIn(tries);
    await db.update(O).set({ tries, error: r.error, ...(wait === null ? { failedAt: now } : { nextTryAt: new Date(now.getTime() + wait * 60e3) }) }).where(eq(O.id, m.id));
    console.error(`Письмо ${m.id} не отправлено (попытка ${tries}): ${r.error}`);
  }
  return r;
}

/** Берём по одному и сразу отодвигаем следующую попытку: при выкладке работают две версии, письмо не должно уйти дважды */
async function sendQueue(now: Date) {
  for (let i = 0; i < 40; i++) {
    const [m] = await db
      .update(O)
      .set({ nextTryAt: new Date(now.getTime() + 5 * 60e3) })
      .where(eq(O.id, sql`(SELECT id FROM mail_outbox WHERE sent_at IS NULL AND failed_at IS NULL AND next_try_at <= ${now.toISOString()}::timestamptz ORDER BY next_try_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED)`))
      .returning();
    if (!m) return;
    const r = await deliver(m, now);
    if (!r.ok && r.service) return;
  }
}

let busy = false;
export async function mailTick(now = new Date()) {
  if (busy || !mailConfig()) return;
  busy = true;
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('mail'))`);
      await collect(tx, now);
      await digest(tx, now);
    });
    await sendQueue(now);
  } finally {
    busy = false;
  }
}

/** Проверочное письмо себе: ответ сервиса сразу, без повторов */
export async function sendTestMail(userId: string, email: string) {
  const now = new Date();
  const m = renderMail(baseUrl(), "Проверка писем CRM закупок", [{ items: [{ title: "Письма подключены", body: "Если вы читаете это письмо, программа может отправлять сотрудникам письма о задачах.", link: "/" }] }]);
  const [{ id }] = await enqueue(db, userId, email, "test", m, new Date(now.getTime() + DAY)); // вне общей очереди
  const [row] = await db.update(O).set({ createdAt: now }).where(eq(O.id, id)).returning();
  return deliver(row, now, true);
}

/** Для «Настроек»: последние письма и у кого нет почты */
export async function mailOverview() {
  const [last, people] = await Promise.all([
    db.select({ id: O.id, who: U.name, subject: O.subject, createdAt: O.createdAt, sentAt: O.sentAt, failedAt: O.failedAt, error: O.error }).from(O).innerJoin(U, eq(U.id, O.userId)).orderBy(sql`${O.createdAt} DESC`).limit(8),
    db.select({ name: U.name, email: U.email, off: U.emailOff }).from(U).where(and(eq(U.isActive, true), isNull(U.deletedAt))).orderBy(asc(U.name)),
  ]);
  return { last, noEmail: people.filter((p) => !isEmail(p.email?.trim())).map((p) => p.name), off: people.filter((p) => p.off).map((p) => p.name), total: people.length };
}
