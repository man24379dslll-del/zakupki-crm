import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { helpText, visibleHelp } from "@/lib/help";
import { WAREHOUSE_HELP } from "@/lib/help-warehouse";
import { HelpSections } from "@/components/help";
import { PageHeader } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import { TestBadge } from "../parts";

export const metadata = { title: "Инструкция: склады" };

/** Инструкция модуля «Склады»: своя страница, чтобы не переходить в «Закупки» */
export default async function WarehouseHelpPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requireUser("anyRole");
  if (![PERMS.whGoods, PERMS.whReturns, PERMS.whStaff, PERMS.whPay, PERMS.whPlan].some((p) => can(u, p))) redirect(`/no-access?perm=${encodeURIComponent(PERMS.whStaff)}`);
  const text = qp(await searchParams, "q");
  const q = text.trim().toLowerCase();
  const all = visibleHelp(u.perms, u.role, WAREHOUSE_HELP);
  return (
    <>
      <PageHeader
        title={
          <>
            Инструкция
            <TestBadge />
          </>
        }
        subtitle="Остатки товара, возвраты, табель, выработка и зарплата склада"
      />
      <form action="/warehouse/help" className="mb-4 flex gap-2">
        <input name="q" defaultValue={text} aria-label="Поиск по инструкции" placeholder="Поиск: например, «пересчёт» или «аванс»" className="w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none" />
        <button className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Найти</button>
        {q && (
          <Link href="/warehouse/help" className="self-center text-sm text-brand-700 hover:underline">
            сбросить
          </Link>
        )}
      </form>
      <HelpSections sections={q ? all.filter((s) => helpText(s).toLowerCase().includes(q)) : all} />
    </>
  );
}
