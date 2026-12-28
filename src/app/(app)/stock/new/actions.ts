"use server";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePerm } from "@/lib/auth";
import { can, canReviewGoods, PERMS } from "@/lib/permissions";
import { logActivity, type Changes } from "@/lib/audit";
import { fnum, fstr, safe, UserError } from "@/lib/forms";
import { normKey } from "@/lib/normalize";
import { addGoods } from "@/lib/services/goods";
import { findProductExact } from "@/lib/services/refs";
import type { ActionResult } from "@/components/client";

const UUID = /^[0-9a-f-]{36}$/;

/** Руководитель проверил новый товар из СРМ: с этого момента он участвует в заявках (если отмечено) и связан с «Закупками» */
export async function confirmNewGoodAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    if (!canReviewGoods(u)) throw new UserError("Новые товары подтверждает руководитель");
    const id = String(fd.get("id"));
    if (!UUID.test(id)) throw new UserError("Товар не найден");
    const box = fnum(fd.get("box"));
    if (box !== null && (!Number.isInteger(box) || box < 1 || box > 100000)) throw new UserError("В коробке — целое число от 1");
    const shelf = fstr(fd.get("shelf"))?.slice(0, 40) ?? null;
    const use = fd.get("use") === "1";
    const link = String(fd.get("purchase") ?? "");
    const toWarehouse = fd.get("warehouse") === "1";
    if (link !== "new" && link !== "none" && !UUID.test(link)) throw new UserError("Выберите, что делать в «Закупках»: создать товар, связать с имеющимся или не добавлять");
    if (link === "new" && !can(u, PERMS.productsEdit)) throw new UserError("Чтобы создать товар в «Закупках», нужно право «Изменять товары»");
    if (toWarehouse && !can(u, PERMS.whGoods)) throw new UserError("Чтобы добавить товар в «Склады», нужно право на остатки товара этого модуля");

    const T = schema.stockProducts;
    const r = await db.transaction(async (tx): Promise<ActionResult> => {
      const [p] = await tx.select().from(T).where(eq(T.id, id)).for("update");
      if (!p) throw new UserError("Товар не найден");
      if (!p.isNew) throw new UserError("Этот товар уже подтвердили. Обновите страницу");

      let product: { id: string; name: string } | null = null;
      if (link === "new") product = await findProductExact(tx, p.name);
      else if (link !== "none") {
        product = (await tx.select({ id: schema.products.id, name: schema.products.name }).from(schema.products).where(and(eq(schema.products.id, link), isNull(schema.products.mergedIntoId))))[0] ?? null;
        if (!product) throw new UserError("Товар в «Закупках» не найден");
      }
      const busy = product ? await tx.select({ id: T.id, name: T.name }).from(T).where(and(eq(T.productId, product.id), ne(T.id, id))) : [];
      if (busy.length && fd.get("confirm") !== "1")
        return { needConfirm: `«${product!.name}» в «Закупках» уже связан с товаром «${busy[0].name}» из «Остатков». Связь может быть только одна, иначе заказанное посчитается дважды.\n\nПеренести связь на «${p.name}»?` };
      for (const b of busy) {
        await tx.update(T).set({ productId: null }).where(eq(T.id, b.id));
        await logActivity(tx, { userId: u.id, action: "update", entityType: "stock", entityId: b.id, summary: `Остатки: товар «${b.name}» — связь с «Закупками» перенесена на «${p.name}»`, changes: { "Товар в «Закупках»": [product!.name, null] } });
      }
      const created = link === "new" && !product;
      if (created) {
        const [n] = await tx.insert(schema.products).values({ name: p.name, key: normKey(p.name) }).returning();
        product = n;
        await logActivity(tx, { userId: u.id, action: "create", entityType: "product", entityId: n.id, summary: `Создан товар «${n.name}» — новый в СРМ` });
      }
      let warehouse = "";
      if (toWarehouse) {
        const [g] = await addGoods(tx, [{ name: p.name }], u.id);
        warehouse = g ? "добавлен" : "уже был";
        if (g) await logActivity(tx, { userId: u.id, action: "create", entityType: "warehouse", entityId: g.id, summary: `Склад: добавлен товар ${g.name}` });
      }
      await tx.update(T).set({ isNew: false, boxQty: box, shelfLife: shelf, isIgnored: !use, productId: product?.id ?? null }).where(eq(T.id, id));
      const changes: Changes = {
        "Учитывать в заявках": [null, use ? "да" : "нет"],
        "В «Закупках»": [null, product ? `${product.name}${created ? " (создан)" : ""}` : "не добавлен"],
        ...(warehouse && { "В «Складах»": [null, warehouse] }),
        ...(box !== null && { "В коробке, шт.": [null, box] }),
        ...(shelf && { "Срок годности": [null, shelf] }),
      };
      await logActivity(tx, { userId: u.id, action: "confirm", entityType: "stock", entityId: id, summary: `Остатки: подтверждён новый товар «${p.name}»`, changes });
      return { ok: "Подтверждено" };
    });
    revalidatePath("/", "layout");
    return r ?? undefined;
  });
}
