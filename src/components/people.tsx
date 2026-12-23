"use client";
import { useRef, useState } from "react";
import { X } from "lucide-react";
import { mentionQuery, suggestPeople, type Person } from "@/lib/mentions";
import { Combobox } from "./combobox";
import { cn, Textarea } from "./ui";

/**
 * Выбор нескольких сотрудников. В форму уходят name (кто выбран) и `${name}Was` (кто был при открытии):
 * сервер меняет только разницу и не затирает тех, кого тем временем добавили через @.
 */
export function PeoplePicker({ name, people, defaultValue = [] }: { name: string; people: Person[]; defaultValue?: Person[] }) {
  const [picked, setPicked] = useState<Person[]>(defaultValue);
  return (
    <div>
      {defaultValue.map((p) => (
        <input key={p.id} type="hidden" name={`${name}Was`} value={p.id} />
      ))}
      {picked.length > 0 && (
        <ul className="mb-1.5 flex flex-wrap gap-1.5">
          {picked.map((p) => (
            <li key={p.id} className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-2.5 pr-1 text-xs text-slate-800">
              <input type="hidden" name={name} value={p.id} />
              {p.name}
              <button type="button" aria-label={`Убрать: ${p.name}`} className="rounded-full p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800" onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}>
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Combobox
        key={picked.map((p) => p.id).join()}
        name={`${name}Search`}
        placeholder={picked.length ? "Добавить ещё…" : "Никого"}
        options={people.filter((p) => !picked.some((x) => x.id === p.id)).map((p) => ({ value: p.id, label: p.name }))}
        onPick={(id) => {
          const p = people.find((x) => x.id === id);
          if (p) setPicked([...picked, p]);
        }}
      />
    </div>
  );
}

/** Поле сообщения: после «@» показывает список сотрудников и вставляет имя */
export function MentionTextarea({ people, ...rest }: { people: Person[] } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "onKeyDown" | "onBlur">) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [menu, setMenu] = useState<{ at: number; end: number; list: Person[] } | null>(null);
  const [active, setActive] = useState(0);

  function update(el: HTMLTextAreaElement) {
    ref.current = el;
    const m = mentionQuery(el.value.slice(0, el.selectionStart));
    const list = m ? suggestPeople(m.q, people) : [];
    setMenu(m && list.length ? { at: m.at, end: el.selectionStart, list } : null);
    setActive(0);
  }
  function pick(p: Person) {
    const el = ref.current;
    if (!el || !menu) return;
    el.setRangeText(`@${p.name} `, menu.at, menu.end, "end");
    el.focus();
    setMenu(null);
  }
  return (
    <div className="relative">
      <Textarea
        {...rest}
        onChange={(e) => update(e.currentTarget)}
        onBlur={() => setMenu(null)}
        onKeyDown={(e) => {
          if (!menu) return;
          if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, menu.list.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter" || e.key === "Tab") pick(menu.list[active]);
          else if (e.key === "Escape") setMenu(null);
          else return;
          e.preventDefault();
        }}
      />
      {menu && (
        <ul role="listbox" aria-label="Кого позвать" className="absolute left-0 top-full z-50 mt-1 max-h-60 w-72 max-w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-lg">
          {menu.list.map((p, i) => (
            <li
              key={p.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn("cursor-pointer px-3 py-1.5", i === active ? "bg-brand-50 text-brand-900" : "text-slate-700")}
            >
              {p.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
