/**
 * Расчёт зарплаты склада. Чистые функции, покрыты тестами.
 * К выплате = часы в норме + часы сверх нормы + выработка + премия за качество − авансы.
 * Итоги не хранятся: считаются из табеля, выработки, жалоб, авансов и тарифов месяца.
 */
export interface Tariffs {
  /** ставка за час в пределах нормы и сверх неё, ₽ */
  hour: number;
  overtime: number;
  /** норма часов в месяц */
  normHours: number;
  /** ₽ за штуку; null — тариф не задан: такая выработка не считается, а показывается предупреждением */
  retail: number | null;
  wholesale: number | null;
  ft: number | null;
  catalog: number | null;
  /** премия за качество, ₽ */
  bonus: number;
  /** на каждые столько штук розницы допускается одна жалоба */
  piecesPerComplaint: number;
  /** премия — только тем, кто отработал не меньше смен за месяц (дней с часами в табеле) */
  minShifts: number;
}

/** Значения из ТЗ заказчика: подставляются в форму, пока тарифы не сохранены */
export const DEFAULT_TARIFFS: Tariffs = { hour: 350, overtime: 500, normHours: 176, retail: 7, wholesale: 2.5, ft: null, catalog: null, bonus: 10000, piecesPerComplaint: 1200, minShifts: 15 };
export const DEFAULT_PLAN = { retail: 90, wholesale: 50 };

export const OUTPUT_FIELDS = ["retail", "wholesale", "ft", "catalog"] as const;
export type OutputField = (typeof OUTPUT_FIELDS)[number];
export const OUTPUT_LABEL: Record<OutputField, string> = { retail: "Розница", wholesale: "Опт", ft: "Розница ФТ", catalog: "Каталог" };

export interface PayInput {
  minutes: number;
  /** дней с часами в табеле */
  shifts: number;
  output: Record<OutputField, number>;
  complaints: number;
  advance: number;
}

export interface PayResult {
  hoursPay: number;
  overtimeMinutes: number;
  overtimePay: number;
  outputPay: number;
  /** есть выработка, а тариф не задан */
  missing: OutputField[];
  complaintsAllowed: number;
  bonus: number;
  /** почему премии нет; null — начислена */
  noBonus: string | null;
  accrued: number;
  toPay: number;
}

const rub = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export function calcPay(i: PayInput, t: Tariffs): PayResult {
  const norm = Math.round(t.normHours * 60);
  const overtimeMinutes = Math.max(0, i.minutes - norm);
  const hoursPay = rub(((i.minutes - overtimeMinutes) * t.hour) / 60);
  const overtimePay = rub((overtimeMinutes * t.overtime) / 60);
  const missing = OUTPUT_FIELDS.filter((f) => i.output[f] > 0 && t[f] === null);
  const outputPay = rub(OUTPUT_FIELDS.reduce((s, f) => s + i.output[f] * (t[f] ?? 0), 0));
  const complaintsAllowed = Math.floor(i.output.retail / t.piecesPerComplaint);
  const noBonus =
    i.shifts < t.minShifts ? `смен ${i.shifts}, нужно не меньше ${t.minShifts}` : i.complaints > complaintsAllowed ? `жалоб ${i.complaints}, допустимо ${complaintsAllowed}` : null;
  const bonus = noBonus ? 0 : rub(t.bonus);
  const accrued = rub(hoursPay + overtimePay + outputPay + bonus);
  return { hoursPay, overtimeMinutes, overtimePay, outputPay, missing, complaintsAllowed, bonus, noBonus, accrued, toPay: rub(accrued - i.advance) };
}
