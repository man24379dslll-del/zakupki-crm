"use client";
import { useRef, useState, useTransition } from "react";
import { X } from "lucide-react";
import { mentionQuery, suggestPeople, type Person } from "@/lib/mentions";
import { Combobox } from "./combobox";
import { cn, Textarea } from "./ui";
import type { ActionResult } from "./client";

function Chips({ list, onRemove, children }: { list: Person[]; onRemove?: (p: Person) => void; children?: (p: Person) => React.ReactNode }) {
  return list.map((p) => (
    <span key={p.id} className={cn("inline-flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-2.5 text-xs text-slate-800", onRemove ? "pr-1" : "pr-2.5")}>
      {children?.(p)}
      {p.name}
      {onRemove && (
        <button type="button" aria-label={`Убрать: ${p.name}`} className="rounded-full p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800" onClick={() => onRemove(p)}>
          <X size={12} />
        </button>
      )}
    </span>
  ));
}

/** Выбор нескольких сотрудников в форме: в неё уходят поля name с id выбранных */
export function PeoplePicker({ name, people }: { name: string; people: Person[] }) {
  const [picked, setPicked] = useState<Person[]>([]);
  return (
    <div>
      {picked.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          <Chips list={picked} onRemove={(p) => setPicked(picked.filter((x) => x.id !== p.id))}>
            {(p) => <input type="hidden" name={name} value={p.id} />}
          </Chips>
        </div>
      )}
      <PersonSearch name={`${name}Search`} people={people} picked={picked} placeholder={picked.length ? "Добавить ещё…" : "Никого"} onAdd={(p) => setPicked([...picked, p])} />
    </div>
  );
}

function PersonSearch({ name, people, picked, placeholder, onAdd, className }: { name: string; people: Person[]; picked: Person[]; placeholder: string; onAdd: (p: Person) => void; className?: string }) {
  return (
    <Combobox
      key={picked.map((p) => p.id).join()}
      name={name}
      placeholder={placeholder}
      className={className}
      options={people.filter((p) => !picked.some((x) => x.id === p.id)).map((p) => ({ value: p.id, label: p.name }))}
      onPick={(id) => {
        const p = people.find((x) => x.id === id);
        if (p) onAdd(p);
      }}
    />
  );
}

/** Наблюдатели в карточке задачи: выбрали или нажали крестик — сразу сохранено. Без action — только список */
export function Watchers({ taskId, watchers, people, action }: { taskId: string; watchers: Person[]; people: Person[]; action?: (taskId: string, userId: string, on: boolean) => Promise<ActionResult> }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const set = action && ((p: Person, on: boolean) => start(async () => setError((await action(taskId, p.id, on))?.error ?? "")));
  return (
    <div className={cn("mt-3 flex flex-wrap items-center gap-1.5 text-sm text-slate-600", pending && "pointer-events-none opacity-60")} aria-busy={pending}>
      <span className="mr-1">Наблюдатели:</span>
      <Chips list={watchers} onRemove={set && ((p) => set(p, false))} />
      {set && <PersonSearch name="watcherAdd" people={people} picked={watchers} placeholder="Добавить…" onAdd={(p) => set(p, true)} className="w-56" />}
      {error && <span className="w-full text-xs text-rose-700">{error}</span>}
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
