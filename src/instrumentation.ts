/** Запускается один раз при старте сервера: отправки склада из заказов СРМ (src/lib/services/crm-sync.ts), остатки и новые товары (src/lib/services/stock.ts), письма сотрудникам (src/lib/services/mail.ts). Что не настроено — не запускается */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { ordersConfig } = await import("./lib/warehouse/crm-api");
  if (ordersConfig()) (await import("./lib/services/crm-sync")).startCrmWorker();
  const { startStockWorker, stockApiConfig } = await import("./lib/services/stock");
  if (stockApiConfig()) startStockWorker();
  const { mailConfig } = await import("./lib/services/mail");
  if (!mailConfig()) return;
  const { startMailWorker } = await import("./lib/services/mail-worker");
  startMailWorker();
}
