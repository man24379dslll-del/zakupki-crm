/** Запускается один раз при старте сервера: письма сотрудникам (src/lib/services/mail.ts). Почта не настроена — ничего не делает */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { mailConfig } = await import("./lib/services/mail");
  if (!mailConfig()) return;
  const { startMailWorker } = await import("./lib/services/mail-worker");
  startMailWorker();
}
