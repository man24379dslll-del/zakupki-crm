import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { can, PERMS, ROLE_DEFAULTS } from "@/lib/permissions";
import { helpText, visibleHelp } from "@/lib/help";
import { ROLE_LABEL } from "@/lib/format";
import { cn, PageHeader } from "@/components/ui";
import { HelpSections } from "@/components/help";
import { qp, type SP } from "@/components/list";

export const metadata = { title: "Инструкция" };

type Role = "ADMIN" | "BUYER" | "VIEWER";

/** Инструкция по программе: только разделы, доступные сотруднику по его правам. Руководитель может посмотреть «как видит» роль. */
export default async function HelpPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const canPreview = can(u, PERMS.usersManage);
  const as = canPreview && ["ADMIN", "BUYER", "VIEWER"].includes(qp(sp, "as")) ? (qp(sp, "as") as Role) : null;
  const perms = as ? new Set<string>(ROLE_DEFAULTS[as].perms) : u.perms;
  const role = as ?? u.role;
  const all = visibleHelp(perms, role);
  const q = qp(sp, "q").trim().toLowerCase();
  const sections = q ? all.filter((s) => helpText(s).toLowerCase().includes(q)) : all;

  return (
    <>
      <PageHeader title="Инструкция" subtitle={as ? `Так инструкцию видит роль «${ROLE_LABEL[as]}» (права по умолчанию)` : "Показаны разделы, доступные вам по вашим правам"} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <form action="/help" className="flex flex-1 gap-2">
          {as && <input type="hidden" name="as" value={as} />}
          <input name="q" defaultValue={qp(sp, "q")} placeholder="Поиск по инструкции: например, «оплата» или «акт сверки»" className="w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none" />
          <button className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Найти</button>
          {q && <Link href={as ? `/help?as=${as}` : "/help"} className="self-center text-sm text-brand-700 hover:underline">сбросить</Link>}
        </form>
        {canPreview && (
          <div className="flex flex-wrap items-center gap-1 text-sm">
            <span className="text-slate-500">Посмотреть как:</span>
            {([null, "BUYER", "VIEWER", "ADMIN"] as (Role | null)[]).map((r) => (
              <Link
                key={r ?? "me"}
                href={`/help?${new URLSearchParams({ ...(r ? { as: r } : {}), ...(q ? { q } : {}) })}`}
                className={cn("rounded-full border px-2.5 py-1 text-xs", (as ?? null) === r ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-slate-300 text-slate-600 hover:bg-slate-50")}
              >
                {r ? ROLE_LABEL[r] : "Я"}
              </Link>
            ))}
          </div>
        )}
      </div>

      <HelpSections sections={sections} />
    </>
  );
}
