import "server-only";
import { redirect } from "next/navigation";
import { eq, sql, type SQL } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { AccessError, getCurrentUser, requireUser } from "@/lib/auth";
import type { Who } from "@/lib/fin/rules";
import { UserError } from "@/lib/forms";
import { can, PERMS, seesAllFin, seesFin, type SessionUser } from "@/lib/permissions";

type Q = Tx | typeof db;
export const isId = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s);

/** Какие кассы видит сотрудник. own — только назначенные ему, даже если видны все */
export function deskScope(u: SessionUser, col: SQL, own = false) {
  if (!own && seesAllFin(u)) return sql`TRUE`;
  if (!seesFin(u) || !can(u, PERMS.finWork)) return sql`FALSE`;
  return sql`${col} IN (SELECT fdu.desk_id FROM fin_desk_users fdu WHERE fdu.user_id = ${u.id})`;
}

/** Для страниц модуля */
export async function finPage(manage = false) {
  const u = await requireUser("fin");
  if (!seesFin(u) || (manage && !can(u, PERMS.finManage))) redirect(`/no-access?perm=${encodeURIComponent(manage ? PERMS.finManage : PERMS.finWork)}`);
  return u;
}

/** Для действий: без перехода на страницу входа, иначе введённое пропало бы */
export async function finUser(manage = false) {
  const u = await getCurrentUser();
  if (!u) throw new UserError("Вход в программу закончился. Введённое на месте: войдите заново в соседней вкладке, вернитесь сюда и сохраните ещё раз");
  if (!seesFin(u) || (manage && !can(u, PERMS.finManage))) throw new AccessError();
  return u;
}

/** Что сотрудник может делать с этой кассой */
export async function whoFor(u: SessionUser, deskId: string, tx: Q = db): Promise<Who & { see: boolean }> {
  if (!seesFin(u)) return { see: false, work: false, manage: false };
  const [mine] = (await tx.execute(sql`SELECT ${deskScope(u, sql`${deskId}::uuid`, true)} AS ok`)).rows as { ok: boolean }[];
  return { see: mine.ok || seesAllFin(u), work: mine.ok, manage: can(u, PERMS.finManage) };
}

/** Файлы заявки видит тот, кому видна касса; прикладывает тот, кто её ведёт */
export async function assertRequestAccess(u: SessionUser, id: string, write: boolean) {
  if (!isId(id)) throw new AccessError("Не найдено");
  const [r] = await db.select({ deskId: schema.finRequests.deskId, status: schema.finRequests.status }).from(schema.finRequests).where(eq(schema.finRequests.id, id));
  if (!r) throw new AccessError("Не найдено");
  const who = await whoFor(u, r.deskId);
  if (!who.see || (write && !who.work && !who.manage)) throw new AccessError();
  if (write && (r.status === "CANCELLED" || r.status === "REJECTED")) throw new AccessError("Заявка закрыта: файлы в ней не меняются");
}
