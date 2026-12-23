/**
 * Обращения в обсуждении: «@Имя Фамилия». Чистые функции — на сервере по ним находим, кого позвали,
 * на странице — выделяем имя и подсказываем список. Тесты — tests/mentions.test.ts
 */
export interface Person {
  id: string;
  name: string;
}
export type MentionPart = { text: string; person?: Person };

const low = (s: string) => s.toLowerCase().replace(/ё/g, "е");
const LETTER = /[\p{L}\p{N}]/u;

/** Разбивает текст на обычные куски и обращения; из имён, начинающихся одинаково, берётся самое длинное */
export function mentionParts(text: string, people: Person[]): MentionPart[] {
  const sorted = people.filter((p) => p.name.trim()).sort((a, b) => b.name.length - a.name.length);
  const t = low(text);
  const out: MentionPart[] = [];
  let from = 0;
  for (let i = t.indexOf("@"); i !== -1; i = t.indexOf("@", i + 1)) {
    // «почта@Иван» — это адрес, а не обращение
    if (i > 0 && LETTER.test(t[i - 1])) continue;
    const person = sorted.find((p) => t.startsWith(low(p.name), i + 1) && !LETTER.test(t[i + 1 + p.name.length] ?? ""));
    if (!person) continue;
    if (i > from) out.push({ text: text.slice(from, i) });
    from = i + 1 + person.name.length;
    out.push({ text: text.slice(i, from), person });
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}

/** Кого позвали: id без повторов. Полные тёзки попадают оба — различить их по тексту нельзя */
export function findMentions(text: string, people: Person[]): string[] {
  const names = new Set(mentionParts(text, people).flatMap((p) => (p.person ? [low(p.person.name)] : [])));
  return people.filter((p) => names.has(low(p.name))).map((p) => p.id);
}

/** Что набрано после последней «@» перед курсором; null — подсказка не нужна */
export function mentionQuery(before: string): { at: number; q: string } | null {
  const at = before.lastIndexOf("@");
  if (at === -1 || (at > 0 && LETTER.test(before[at - 1]))) return null;
  const q = before.slice(at + 1);
  return q.length > 40 || /[\n@,.!?:;]/.test(q) ? null : { at, q };
}

/** Подсказка: имя или фамилия начинается с набранного */
export function suggestPeople(q: string, people: Person[], max = 8): Person[] {
  const s = low(q);
  return people.filter((p) => low(p.name).startsWith(s) || low(p.name).split(/\s+/).some((w) => s !== "" && w.startsWith(s))).slice(0, max);
}
