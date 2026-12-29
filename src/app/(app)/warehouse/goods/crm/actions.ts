"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { AccessError, getCurrentUser } from "@/lib/auth";
import { fdate, fstr, safe, UserError } from "@/lib/forms";
import { can, PERMS } from "@/lib/permissions";
import { addFromCrm, ALWAYS, removeLink, saveKit, saveKits, saveLink, saveStockDays, setCrmStart, syncCrm } from "@/lib/services/crm-sync";
import { OrdersApiError } from "@/lib/warehouse/crm-api";
import { GoodsFileError } from "@/lib/warehouse/goods-xlsx";
import { parseKits } from "@/lib/warehouse/kits-xlsx";
import { MAX_STOCK_DAYS } from "@/lib/warehouse/need";
import type { ActionResult } from "@/components/client";

const UUID = /^[0-9a-f-]{36}$/;
const LINKS = "/warehouse/goods/crm/links";
const PICK = "Выберите товар в поле. Если его нет в списке, нажмите «Новый товар»";

async function need() {
  const u = await getCurrentUser();
  if (!u) throw new UserError("Вход в программу закончился. Войдите заново и повторите");
  if (!can(u, PERMS.whGoods)) throw new AccessError();
  return u;
}
const refresh = () => revalidatePath("/warehouse/goods", "layout");
const goodsOf = (v: unknown) => {
  const id = typeof v === "string" ? v : "";
  if (id && !UUID.test(id)) throw new UserError("Товар не найден");
  return id;
};

/** Обновление идёт около минуты: ждём недолго, дальше оно продолжается само */
export async function syncCrmAction(_: ActionResult, _fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    await need();
    const job = syncCrm();
    job.catch(() => {});
    try {
      const done = await Promise.race([job.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 20_000))]);
      refresh();
      return { ok: done ? "Обновлено" : "Обновление идёт, это около минуты. Потом откройте страницу заново" };
    } catch (e) {
      throw new UserError(e instanceof OrdersApiError ? `${e.message}. Попробуйте позже` : "Не удалось обновить отправки. Попробуйте позже");
    }
  });
}

export async function saveStockDaysAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const [min, max] = ["min", "max"].map((k) => Number(fstr(fd.get(k)) ?? NaN));
    if (![min, max].every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_STOCK_DAYS)) throw new UserError(`Укажите дни целым числом от 1 до ${MAX_STOCK_DAYS}`);
    if (min > max) throw new UserError("Первое число должно быть не больше второго");
    await db.transaction((tx) => saveStockDays(tx, { min, max }, u.id));
    refresh();
    return { ok: "Сохранено, пределы пересчитаны" };
  });
}

export async function setCrmStartAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const off = fd.get("off") === "1";
    const day = fdate(fd.get("day"));
    if (!off && !day) throw new UserError("Укажите день");
    const r = await db.transaction((tx) => setCrmStart(tx, off ? null : day, u.id, fd.get("confirm") === "1"));
    if ("ask" in r) return { needConfirm: r.ask };
    refresh();
    return r;
  });
}

export async function uploadKitsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const f = fd.get("file");
    if (!(f instanceof File) || !f.size) throw new UserError("Выберите файл Excel");
    if (f.size > 20 * 1024 * 1024) throw new UserError("Файл больше 20 МБ");
    let kits;
    try {
      kits = await parseKits(Buffer.from(await f.arrayBuffer()));
    } catch (e) {
      throw e instanceof GoodsFileError ? new UserError(e.message) : e;
    }
    const r = await db.transaction((tx) => saveKits(tx, kits, u.id));
    refresh();
    return { ok: `Загружено товаров и наборов: ${r.total}${r.unclear ? `. Без понятного состава: ${r.unclear}, если их продадут, они появятся в «Настройке», в списке «Связать товары»` : ""}${r.lined ? `. Линейка проставлена у товаров склада: ${r.lined}` : ""}${r.kept ? `. Исправленные вами не изменены: ${r.kept}` : ""}` };
  });
}

/** Линейка → товар склада. «Новый товар» — его ещё нет в списке склада, «Не вести» — склад его не считает */
export async function saveLinkAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const key = fstr(fd.get("key"));
    if (!key) throw new UserError("Товар не найден: обновите страницу");
    const what = fd.get("what");
    const goodsId = goodsOf(fd.get("goodsId"));
    if (what !== "skip" && what !== "new" && !goodsId) throw new UserError(PICK);
    await db.transaction(async (tx) => saveLink(tx, key, what === "skip" ? null : what === "new" ? await addFromCrm(tx, { key }, u.id) : goodsId, fdate(fd.get("since")) ?? ALWAYS, u.id));
    refresh();
    if (fd.get("back") === "1") redirect(LINKS);
    return { ok: "Сохранено" };
  });
}

export async function removeLinkAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    await db.transaction((tx) => removeLink(tx, String(fd.get("key")), fdate(fd.get("since")) ?? "", u.id));
    refresh();
    return { ok: "Связь убрана" };
  });
}

export async function saveKitAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const id = Number(fd.get("id"));
    if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw new UserError("Набор не найден");
    const parts: { goodsId: string; qty: number }[] = [];
    const what = fd.get("what");
    if (what !== "skip" && what !== "new") {
      for (const i of [1, 2, 3]) {
        const goodsId = goodsOf(fd.get(`goods${i}`));
        if (!goodsId) continue;
        const qty = Number(fd.get(`qty${i}`));
        if (!Number.isInteger(qty) || qty < 1 || qty > 100) throw new UserError("Количество упаковок: целое число от 1 до 100");
        parts.push({ goodsId, qty });
      }
      if (!parts.length) throw new UserError(PICK);
    }
    await db.transaction(async (tx) => saveKit(tx, id, what === "new" ? [{ goodsId: await addFromCrm(tx, { id }, u.id), qty: 1 }] : parts, u.id));
    refresh();
    if (fd.get("back") === "1") redirect(LINKS);
    return { ok: "Сохранено" };
  });
}
