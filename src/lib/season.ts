/**
 * Новогоднее оформление: включается и выключается само по дате (московское время, today()).
 * Чтобы повторить в следующем году — поменяйте даты и год.
 */
import { plural } from "./money-words";

export const NEW_YEAR = { from: "2026-12-16", to: "2027-01-01", year: 2027 };

/** Идёт ли новогодний период (обе даты включительно); d — «ГГГГ-ММ-ДД» */
export const isNewYear = (d: string) => d >= NEW_YEAR.from && d <= NEW_YEAR.to;

/** Пожелание на открытке — своё в каждом модуле */
const WISHES = {
  purchases: "Пусть поставки приходят вовремя, а цены радуют.",
  stock: "Пусть товара хватает на каждом складе.",
  warehouse: "Пусть пересчёт сходится с первого раза.",
  fin: "Пусть касса сходится до копейки.",
  users: "Пусть в команде всё ладится.",
  settings: "Пусть всё работает как часы.",
};

/** Открытка на первой странице модуля: отсчёт дней; 31 декабря — «С наступающим Новым годом!», 1 января — «С Новым годом!» */
export function newYearGreeting(d: string, module: keyof typeof WISHES = "purchases"): { title: string; text: string } {
  const days = Math.round((Date.parse(`${NEW_YEAR.year}-01-01`) - Date.parse(d)) / 86400e3);
  const wish = WISHES[module];
  if (days <= 0) return { title: `С Новым ${NEW_YEAR.year} годом!`, text: wish };
  if (days === 1) return { title: "С наступающим Новым годом!", text: wish.replace("Пусть", "Пусть в новом году") };
  return {
    title: `До Нового года ${days} ${plural(days, "день", "дня", "дней")}`,
    text: `С наступающим! ${module === "purchases" ? "Пусть все поставки успеют до праздников." : wish}`,
  };
}
