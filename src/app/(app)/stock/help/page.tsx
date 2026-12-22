import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { helpText, visibleHelp } from "@/lib/help";
import { STOCK_HELP } from "@/lib/help-stock";
import { HelpSections } from "@/components/help";
import { PageHeader } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import { TestBadge } from "../parts";

export const metadata = { title: "Инструкция: остатки" };

/** Инструкция модуля «Остатки»: своя страница, чтобы не переходить в «Закупки» */
export default async function StockHelpPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requireUser();
  if (!can(u, PERMS.stockView) && !can(u, PERMS.stockCount) && !can(u, PERMS.stockEdit)) redirect(`/no-access?perm=${encodeURIComponent(PERMS.stockView)}`);
  const text = qp(await searchParams, "q");
  const q = text.trim().toLowerCase();
  const all = visibleHelp(u.perms, u.role, STOCK_HELP);
  return (
    <>
      <PageHeader
        title={
          <>
            Инструкция
            <TestBadge />
          </>
        }
        subtitle="Как работать с остатками, заявками и накладными"
      />
      <form action="/stock/help" className="mb-4 flex gap-2">
        <input name="q" defaultValue={text} aria-label="Поиск по инструкции" placeholder="Поиск: например, «накладная» или «коробка»" className="w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none" />
        <button className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Найти</button>
        {q && (
          <Link href="/stock/help" className="self-center text-sm text-brand-700 hover:underline">
            сбросить
          </Link>
        )}
      </form>
      <HelpSections sections={q ? all.filter((s) => helpText(s).toLowerCase().includes(q)) : all} />
    </>
  );
}
