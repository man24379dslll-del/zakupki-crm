import type { HelpBlock, HelpSection } from "@/lib/help";
import { Card } from "./ui";

/** Инструкция: оглавление слева и разделы. Общая для «Закупок» (/help) и «Остатков» (/stock/help) */
export function HelpSections({ sections }: { sections: HelpSection[] }) {
  const groups = [...new Set(sections.map((s) => s.group))].map((g) => ({ g, items: sections.filter((s) => s.group === g) }));
  return sections.length === 0 ? (
    <Card><p className="text-sm text-slate-600">Ничего не найдено. Попробуйте другое слово.</p></Card>
  ) : (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <nav className="lg:sticky lg:top-16 lg:self-start">
        <details open className="rounded-xl border border-slate-200 bg-white p-3 text-sm lg:max-h-[calc(100vh-5.5rem)] lg:overflow-y-auto lg:overscroll-contain lg:[&>summary]:hidden">
          <summary className="cursor-pointer font-medium text-slate-700">Оглавление</summary>
          {groups.map(({ g, items }) => (
            <div key={g} className="mt-2 first:mt-0">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{g}</div>
              <ul className="space-y-0.5">
                {items.map((s) => (
                  <li key={s.id}>
                    <a href={`#${s.id}`} className="block rounded px-1.5 py-0.5 text-slate-700 hover:bg-slate-50 hover:text-brand-700">{s.title}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      </nav>
      <div className="space-y-4">
        {sections.map((s) => (
          <Section key={s.id} s={s} />
        ))}
      </div>
    </div>
  );
}

function Section({ s }: { s: HelpSection }) {
  return (
    <section id={s.id} className="scroll-mt-20 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{s.group}</div>
      <h2 className="mb-3 text-lg font-semibold text-slate-900">{s.title}</h2>
      <div className="space-y-3 text-sm leading-relaxed text-slate-700">
        {s.body.map((b, i) => (
          <Block key={i} b={b} />
        ))}
      </div>
    </section>
  );
}

function Block({ b }: { b: HelpBlock }) {
  if (typeof b === "string") return <p>{b}</p>;
  if ("steps" in b)
    return (
      <ol className="list-decimal space-y-1 pl-5">
        {b.steps.map((x, i) => <li key={i}>{x}</li>)}
      </ol>
    );
  if ("list" in b)
    return (
      <ul className="list-disc space-y-1 pl-5">
        {b.list.map((x, i) => <li key={i}>{x}</li>)}
      </ul>
    );
  if ("tip" in b) return <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-blue-900">💡 {b.tip}</div>;
  if ("warn" in b) return <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">⚠️ {b.warn}</div>;
  if ("table" in b)
    return (
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>{b.table.head.map((x, i) => <th key={i} className="px-3 py-2 font-medium">{x}</th>)}</tr>
          </thead>
          <tbody>
            {b.table.rows.map((r, i) => (
              <tr key={i} className="border-t border-slate-100 align-top">{r.map((x, k) => <td key={k} className="px-3 py-2">{x}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  return (
    <a href={`/help/${b.img}.webp`} target="_blank" className="block">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/help/${b.img}.webp`} alt={b.alt} loading="lazy" className="h-auto max-w-full rounded-lg border border-slate-200 shadow-sm" />
      <span className="mt-1 block text-xs text-slate-400">{b.alt} — нажмите, чтобы открыть крупнее</span>
    </a>
  );
}
