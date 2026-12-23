import { mskHour } from "@/lib/mail-text";
import { ensureContractReminders } from "./contracts";
import { ensureCountReminders } from "./counts";
import { mailTick } from "./mail";

const EVERY = 30e3;
const g = globalThis as unknown as { __mail?: NodeJS.Timeout };

/** Раз в полминуты — письма; раз в 10 минут днём — напоминания о договорах и инвентаризации, которые иначе ждут, пока кто-то откроет программу */
export function startMailWorker() {
  clearInterval(g.__mail);
  let n = 0;
  const tick = async () => {
    try {
      const h = mskHour(new Date());
      if (n++ % 20 === 0 && h >= 9 && h < 20) await Promise.all([ensureContractReminders(), ensureCountReminders()]);
      await mailTick();
    } catch (e) {
      console.error("Письма: ошибка", e);
    }
  };
  void tick(); // сразу: с этого момента уведомления идут и на почту
  g.__mail = setInterval(tick, EVERY);
}
