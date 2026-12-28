import { eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { CHANGELOG, releasesFor } from "./changelog";
import { MODULE_LABEL } from "./modules";
import { effectivePerms } from "./permissions";

const KEY = "announcedVersion";

/**
 * Рассылает уведомления о версиях из CHANGELOG, которые ещё не объявлялись: каждому — только о его модулях и правах.
 * Вызывается при старте контейнера (scripts/migrate.ts), поэтому без "server-only".
 * Самый первый запуск объявляет только последнюю версию, чтобы не засыпать историей.
 */
export async function announceUpdates() {
  if (!CHANGELOG.length) return 0;
  return db.transaction(async (tx) => {
    // защита от двойной рассылки, если два экземпляра стартуют одновременно
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${KEY}))`);
    const [row] = await tx.select().from(schema.settings).where(eq(schema.settings.key, KEY));
    const last = row ? String(row.value) : null;
    const idx = last ? CHANGELOG.findIndex((r) => r.version === last) : 1;
    const fresh = CHANGELOG.slice(0, idx === -1 ? CHANGELOG.length : idx).reverse();
    if (!fresh.length) return 0;

    const users = await tx.select({ id: schema.users.id, extra: schema.users.extraPermissions, revoked: schema.users.revokedPermissions, role: schema.roles.code, perms: schema.roles.permissions }).from(schema.users).innerJoin(schema.roles, eq(schema.roles.id, schema.users.roleId)).where(eq(schema.users.isActive, true));
    const rows = users.flatMap((u) =>
      releasesFor({ role: u.role, perms: effectivePerms(u.perms, u.extra, u.revoked) }, fresh).map((r) => ({
        userId: u.id,
        type: "app_update",
        title: `${r.module === "purchases" ? "Обновление программы" : `Обновление модуля «${MODULE_LABEL[r.module]}»`}: ${r.title}`,
        body: r.items.map((i) => `• ${i}`).join("\n"),
        link: `/whats-new#v-${r.version}`,
      })),
    );
    if (rows.length) await tx.insert(schema.notifications).values(rows);
    await tx
      .insert(schema.settings)
      .values({ key: KEY, value: CHANGELOG[0].version })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value: CHANGELOG[0].version } });
    return fresh.length;
  });
}
