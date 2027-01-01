/**
 * Письма сотрудникам: какие уведомления уходят на почту и как выглядит письмо. Чистые функции (tests/mail.test.ts).
 * Очередь и отправка — src/lib/services/mail.ts.
 */
import { plural } from "./money-words";
import { orderNo } from "./format";

/** Требует действия — письмо сразу */
export const MAIL_NOW = ["task_new", "task_status", "task_mention", "task_watch", "order_assigned", "order_transfer", "over_delivery_request", "stock_count", "stock_new_goods", "contract_expiring", "contract_due", "contract_approval", "fin_approval", "fin_transfer"];
/** Комментарии — одним письмом, если за MAIL_WAIT_MIN минут не прочитаны в программе */
export const MAIL_LATER = ["task_comment"];
export const MAIL_WAIT_MIN = 15;
/** Приходят, даже если сотрудник отключил письма у себя в профиле */
export const MAIL_ALWAYS = ["task_new"];

export const isEmail = (s: string | null | undefined): s is string => !!s && /^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(s);

export type MailItem = { title: string; body?: string | null; link?: string | null };
export type MailBlock = { title?: string; items: MailItem[] };
export type Mail = { subject: string; html: string; text: string };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const oneLine = (s: string, max = 150) => {
  const x = s.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  return x.length > max ? x.slice(0, max - 1).trimEnd() + "…" : x;
};

/** Ссылка из письма: сначала /go, чтобы после входа человек попал туда же */
const href = (base: string, link: string) => `${base}/go?to=${encodeURIComponent(link)}`;

export function renderMail(base: string, subject: string, blocks: MailBlock[]): Mail {
  const items = blocks.flatMap((b) => b.items);
  const item = (n: MailItem) => {
    const single = items.length === 1;
    const title = n.link && !single ? `<a href="${esc(href(base, n.link))}" style="color:#2145b8;text-decoration:none">${esc(n.title)}</a>` : esc(n.title);
    return `<div style="margin:0 0 14px"><div style="font-size:${single ? 18 : 15}px;font-weight:600;line-height:1.4">${title}</div>${n.body ? `<div style="margin-top:4px;color:#475569;font-size:14px;line-height:1.5;white-space:pre-line">${esc(n.body)}</div>` : ""}</div>`;
  };
  const button = items.length === 1 && items[0].link ? `<a href="${esc(href(base, items[0].link))}" style="display:inline-block;margin:4px 0 6px;padding:10px 18px;border-radius:8px;background:#2856e0;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">Открыть в программе</a>` : "";
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;padding:20px 12px;background:#f5f7fa;font-family:Arial,Helvetica,sans-serif;color:#0f172a"><div style="max-width:560px;margin:0 auto"><div style="padding:22px 24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">${blocks
    .map((b) => (b.title ? `<div style="margin:0 0 10px;color:#64748b;font-size:13px;font-weight:600">${esc(b.title)}</div>` : "") + b.items.map(item).join(""))
    .join("")}${button}</div><div style="padding:14px 24px;color:#64748b;font-size:12px;line-height:1.5">Письмо отправила программа «CRM закупок», отвечать на него не нужно. Настроить письма можно <a href="${esc(href(base, "/profile"))}" style="color:#64748b">в профиле</a>.</div></div></body></html>`;
  const text =
    blocks.map((b) => [b.title, ...b.items.map((n) => [n.title, n.body, n.link && href(base, n.link)].filter(Boolean).join("\n"))].filter(Boolean).join("\n\n")).join("\n\n") +
    `\n\n—\nПисьмо отправила программа «CRM закупок», отвечать на него не нужно. Настроить письма: ${href(base, "/profile")}`;
  return { subject: oneLine(subject), html, text };
}

/** Одно событие — его заголовок в теме; несколько за раз — одно письмо списком */
export function noticeMail(base: string, items: MailItem[]) {
  return renderMail(base, items.length === 1 ? items[0].title : `${items.length} ${plural(items.length, "уведомление", "уведомления", "уведомлений")}: ${items[0].title}`, [{ items }]);
}

export function commentsMail(base: string, items: MailItem[]) {
  return renderMail(base, items.length === 1 ? items[0].title : `${items.length} ${plural(items.length, "комментарий", "комментария", "комментариев")} к вашим задачам`, [{ items }]);
}

export type DigestTask = { id: string; title: string; due: Date; orderNumber?: number | null };
const msk = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", ...o }).format(d);
/** Дата по Москве, «ГГГГ-ММ-ДД» */
export const mskDate = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(d);
export const mskHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Moscow", hour: "2-digit", hourCycle: "h23" }).format(d));

/** Утренняя сводка: просрочено, срок сегодня и — перед выходными — срок в выходные. Нет таких задач — null */
export function digestMail(base: string, tasks: DigestTask[], now: Date): Mail | null {
  const today = mskDate(now);
  const sorted = [...tasks].sort((a, b) => a.due.getTime() - b.due.getTime());
  const late = sorted.filter((t) => t.due < now);
  const day = sorted.filter((t) => t.due >= now && mskDate(t.due) === today);
  const off = sorted.filter((t) => t.due >= now && mskDate(t.due) > today);
  if (!sorted.length) return null;
  const item = (t: DigestTask): MailItem => ({ title: t.title, body: `Срок: ${msk(t.due, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}${t.orderNumber ? ` · заказ ${orderNo(t.orderNumber)}` : ""}`, link: `/tasks/${t.id}` });
  const blocks = ([["Просрочено", late], ["Срок сегодня", day], ["Срок в выходные", off]] as const).filter(([, l]) => l.length).map(([title, l]) => ({ title, items: l.map(item) }));
  const subject = [day.length && `на сегодня ${day.length}`, late.length && `просрочено ${late.length}`, off.length && `на выходные ${off.length}`].filter(Boolean).join(", ");
  return renderMail(base, `Ваши задачи: ${subject}`, blocks);
}

/** Через сколько минут повторить после неудачной попытки № tries; null — больше не пробуем */
export const retryIn = (tries: number): number | null => [1, 5, 15, 60, 180, 360, 720][tries - 1] ?? null;

/** Ответ почтового сервиса по адресату → понятная причина; permanent — повторять бессмысленно */
export function refusal(status: string): { error: string; permanent: boolean } {
  const known: Record<string, string> = {
    unsubscribed: "сотрудник отписался от писем в почтовом сервисе",
    invalid: "такого адреса нет, проверьте Email в «Пользователях»",
    permanent_unavailable: "адрес недоступен, проверьте Email в «Пользователях»",
    unreachable: "адрес недоступен, проверьте Email в «Пользователях»",
    complained: "сотрудник пометил письма как спам",
    blocked: "адрес заблокирован почтовым сервисом",
  };
  return known[status] ? { error: known[status], permanent: true } : { error: "почтовый ящик временно не принимает письма", permanent: false };
}
