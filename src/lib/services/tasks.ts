import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { notify } from "@/lib/audit";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import type { Person } from "@/lib/mentions";

type X = Tx | typeof db;
type TaskRef = { id: string; title: string; assigneeId: string; creatorId: string };

/** Сотрудники, которых можно позвать в задачу: все работающие, с любой ролью */
export async function activePeople(tx: X = db): Promise<Person[]> {
  return (await tx.execute(sql`SELECT u.id, u.name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active AND u.deleted_at IS NULL AND r.code NOT IN ('WAREHOUSE','WAREHOUSE_HEAD','FIN') ORDER BY u.name`)).rows as unknown as Person[];
}

export async function taskWatchers(taskId: string, tx: X = db): Promise<Person[]> {
  return (await tx.execute(sql`SELECT u.id, u.name FROM task_watchers w JOIN users u ON u.id = w.user_id WHERE w.task_id = ${taskId} ORDER BY w.added_at, u.name`)).rows as unknown as Person[];
}

/** Видит задачу и пишет в ней: исполнитель, постановщик, наблюдатель или тот, у кого право «Видеть все задачи» */
export async function canSeeTask(u: SessionUser, t: { id: string; assigneeId: string; creatorId: string }) {
  if (t.assigneeId === u.id || t.creatorId === u.id || can(u, PERMS.tasksViewAll)) return true;
  const [w] = await db.select({ id: schema.taskWatchers.userId }).from(schema.taskWatchers).where(and(eq(schema.taskWatchers.taskId, t.id), eq(schema.taskWatchers.userId, u.id)));
  return !!w;
}

/**
 * Добавляет наблюдателей. Исполнитель и постановщик и так видят задачу, их пропускаем, как и заблокированных.
 * Возвращает только тех, кого добавили сейчас.
 */
export async function addWatchers(tx: X, t: TaskRef, ids: string[], byId: string): Promise<Person[]> {
  const people = (await activePeople(tx)).filter((p) => ids.includes(p.id) && p.id !== t.assigneeId && p.id !== t.creatorId);
  if (!people.length) return [];
  const added = await tx.insert(schema.taskWatchers).values(people.map((p) => ({ taskId: t.id, userId: p.id, addedById: byId }))).onConflictDoNothing().returning({ id: schema.taskWatchers.userId });
  return people.filter((p) => added.some((a) => a.id === p.id));
}

export async function removeWatchers(tx: X, taskId: string, ids: string[]) {
  if (ids.length) await tx.delete(schema.taskWatchers).where(and(eq(schema.taskWatchers.taskId, taskId), inArray(schema.taskWatchers.userId, ids)));
}

export async function notifyWatchersAdded(tx: X, t: TaskRef, added: Person[], u: { id: string; name: string }) {
  for (const p of added) if (p.id !== u.id) await notify(tx, { userId: p.id, type: "task_watch", title: `Вы наблюдатель в задаче: ${t.title}`, body: `Добавил(а) ${u.name}. Можно следить за ходом и писать в обсуждении`, link: `/tasks/${t.id}` });
}
