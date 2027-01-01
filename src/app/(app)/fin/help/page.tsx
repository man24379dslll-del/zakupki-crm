import Link from "next/link";
import { HelpSections } from "@/components/help";
import { qp, type SP } from "@/components/list";
import { PageHeader } from "@/components/ui";
import { helpText, visibleHelp } from "@/lib/help";
import { FIN_HELP } from "@/lib/help-fin";
import { finPage } from "@/lib/services/fin-access";
import { TestBadge } from "../parts";

export const metadata = { title: "Инструкция: Фин СРМ" };

/** Инструкция модуля «Фин СРМ»: своя страница, чтобы не переходить в «Закупки» */
export default async function FinHelpPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await finPage();
  const text = qp(await searchParams, "q");
  const q = text.trim().toLowerCase();
  const all = visibleHelp(u.perms, u.role, FIN_HELP);
  return (
    <>
      <PageHeader title={<>Инструкция<TestBadge /></>} subtitle="Кассы городов, деньги по заказам, заявки и переводы" />
      <form action="/fin/help" className="mb-4 flex gap-2">
        <input name="q" defaultValue={text} aria-label="Поиск по инструкции" placeholder="Поиск: например, «перевод» или «чек»" className="w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none" />
        <button className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Найти</button>
        {q && <Link href="/fin/help" className="self-center text-sm text-brand-700 hover:underline">сбросить</Link>}
      </form>
      <HelpSections sections={q ? all.filter((s) => helpText(s).toLowerCase().includes(q)) : all} />
    </>
  );
}
