/**
 * Новогоднее оформление: включается и выключается само по дате (московское время, today()).
 * Чтобы повторить в следующем году — поменяйте даты и год.
 */
import { plural } from "./money-words";

export const NEW_YEAR = { from: "2026-12-16", to: "2027-01-01", year: 2027 };

/** Идёт ли новогодний период (обе даты включительно); d — «ГГГГ-ММ-ДД» */
export const isNewYear = (d: string) => d >= NEW_YEAR.from && d <= NEW_YEAR.to;

/** Поздравление на главной: отсчёт дней; 31 декабря — «С наступающим Новым годом!», 1 января — «С Новым годом!» */
export function newYearGreeting(d: string): { title: string; text: string } {
  const days = Math.round((Date.parse(`${NEW_YEAR.year}-01-01`) - Date.parse(d)) / 86400e3);
  if (days <= 0) return { title: `С Новым ${NEW_YEAR.year} годом!`, text: "Пусть поставки приходят вовремя, а цены радуют." };
  if (days === 1) return { title: "С наступающим Новым годом!", text: "Пусть в новом году поставки приходят вовремя, а цены радуют." };
  return {
    title: `До Нового года ${days} ${plural(days, "день", "дня", "дней")}`,
    text: "С наступающим! Пусть все поставки успеют до праздников.",
  };
}
