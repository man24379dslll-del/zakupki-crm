import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { can, PERMS, seesAllContracts } from "@/lib/permissions";
import { contractScope, loadContracts } from "@/lib/services/contracts";
import { DOC_STATE } from "@/lib/contract-approval";
import { CONTRACT_TONE, planState, termLabel, termState } from "@/lib/contracts";
import { addDays, fmtDate, fmtMoney, fmtQty, today } from "@/lib/format";
import { Alert, Badge, Card, Empty, LinkButton, PageHeader, Progress, Stat, Table, Td, Th } from "@/components/ui";
import { FilterBar, FSelect, pageParams, Pagination, qp, SearchInput, type SP } from "@/components/list";

export const metadata = { title: "Договоры" };

export default async function ContractsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const d = today();
  const canEdit = can(u, PERMS.suppliersEdit);
  const all = (await loadContracts(contractScope(u, sql`r.supplier_id`)))
    .map((c) => ({ ...c, s: planState(c.plan, d), term: termState(c.until, d) }))
    .sort((a, b) => a.supplier.localeCompare(b.supplier, "ru") || (b.docs[0].date ?? "").localeCompare(a.docs[0].date ?? ""));
  const week = addDays(d, 7);
  const q = qp(sp, "q").trim().toLowerCase();
  const supplier = qp(sp, "supplier");
  const state = qp(sp, "state");
  const is: Record<string, (c: (typeof all)[number]) => boolean> = {
    active: (c) => !c.draft && c.term !== "expired",
    expiring: (c) => !c.draft && c.term === "expiring",
    expired: (c) => !c.draft && c.term === "expired",
    late: (c) => !c.draft && c.s.late.length > 0,
    soon: (c) => !c.draft && !!c.s.next && c.s.next.due <= week,
    missed: (c) => !c.draft && c.s.missed.length > 0,
    // документы любого вида, которые ещё не подписаны; ждут решения согласующего
    unsigned: (c) => c.docs.some((x) => x.isDraft),
    approve: (c) => c.docs.some((x) => x.state === "pending"),
    empty: (c) => c.plan.lines.length === 0,
  };
  const rows = all.filter(
    (c) =>
      (!supplier || c.supplierId === supplier) &&
      (!is[state] || is[state](c)) &&
      (!q || [c.supplier, c.legal, ...c.docs.flatMap((x) => [x.number, x.note, ...x.stages.map((s) => s.product)])].some((x) => x?.toLowerCase().includes(q))),
  );
  const { page, limit, offset } = pageParams(sp);
  const lateSum = all.filter(is.late).reduce((s, c) => s + c.s.lateSum, 0);
  const soon = all.filter(is.soon);
  const toApprove = can(u, PERMS.contractsApprove) ? all.filter(is.approve).length : 0;
  const suppliers = [...new Map(all.map((c) => [c.supplierId, { value: c.supplierId, label: c.supplier }])).values()];
  return (
    <>
      <PageHeader
        help="contracts"
        title="Договоры"
        subtitle={seesAllContracts(u) ? undefined : "Поставщики, за которых вы отвечаете"}
        actions={<>{can(u, PERMS.contractsApprove) && <LinkButton href="/contracts/rules">Правила проверки</LinkButton>}{canEdit && <LinkButton href="/contracts/new" variant="primary">+ Договор</LinkButton>}</>}
      />
      {toApprove > 0 && state !== "approve" && <div className="mb-4"><Alert>Ждут вашего согласования: {toApprove}. <Link href="/contracts?state=approve" className="font-medium underline">Показать</Link></Alert></div>}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Договоров" value={all.length} href="/contracts" sub={`действуют: ${all.filter(is.active).length}`} />
        <Stat label="Просрочено платежей" value={fmtMoney(lateSum)} href="/contracts?state=late" tone={lateSum ? "red" : undefined} sub={`договоров: ${all.filter(is.late).length}`} />
        <Stat label="К оплате за 7 дней" value={fmtMoney(soon.reduce((s, c) => s + c.plan.payments.filter((p) => p.due >= d && p.due <= week).reduce((x, p) => x + p.amount - p.paid, 0), 0))} href="/contracts?state=soon" sub={`договоров: ${soon.length}`} />
        <Stat label="Истекают за 30 дней" value={all.filter(is.expiring).length} href="/contracts?state=expiring" tone={all.some(is.expiring) ? "amber" : undefined} sub={`уже истекли: ${all.filter(is.expired).length}`} />
      </div>
      <FilterBar base="/contracts" sp={sp}>
        <SearchInput sp={sp} placeholder="Номер, поставщик, товар" />
        <FSelect searchable auto name="supplier" sp={sp} placeholder="Все поставщики" options={suppliers} />
        <FSelect auto name="state" sp={sp} placeholder="Все договоры" options={[
          { value: "active", label: "Действующие" }, { value: "expiring", label: "Истекают за 30 дней" }, { value: "expired", label: "Истёкшие" },
          { value: "late", label: "Просрочен платёж" }, { value: "soon", label: "Платёж за 7 дней" }, { value: "missed", label: "Не выбран объём" }, { value: "empty", label: "Без графика" },
          { value: "approve", label: "На согласовании" }, { value: "unsigned", label: "Не подписаны" },
        ]} />
      </FilterBar>
      <Card pad={false}>
        {rows.length === 0 ? <Empty>{all.length ? "По фильтру ничего не найдено" : "Договоров пока нет"}</Empty> : (
          <Table>
            <thead><tr><Th>Договор</Th><Th>Поставщик</Th><Th>Срок</Th><Th>Заказано по графику</Th><Th>Ближайший платёж</Th></tr></thead>
            <tbody>
              {rows.slice(offset, offset + limit).map((c) => {
                const qty = c.plan.lines.reduce((s, l) => s + l.qty, 0);
                const ordered = c.plan.lines.reduce((s, l) => s + l.ordered, 0);
                const extra = c.docs.length - 1;
                return (
                  <tr key={c.id}>
                    <Td className="min-w-[12rem]">
                      <Link href={`/contracts/${c.id}`} className="font-medium text-slate-900 hover:text-brand-700">{c.title}</Link>
                      <div className="mt-0.5 text-xs text-slate-500">{[extra > 0 && `доп. соглашений: ${extra}`, c.files ? `файлов: ${c.files}` : "файл не прикреплён"].filter(Boolean).join(" · ")}</div>
                    </Td>
                    <Td><Link href={`/suppliers/${c.supplierId}`} className="hover:text-brand-700">{c.supplier}</Link>{c.legal && <div className="text-xs text-slate-500">{c.legal}</div>}</Td>
                    <Td>{!c.draft && <Badge tone={CONTRACT_TONE[c.term]}>{termLabel(c.until, d)}</Badge>}
                      {c.docs.filter((x) => x.isDraft).map((x) => <div key={x.id} className="mt-0.5"><Badge tone={DOC_STATE[x.state].tone}>{x.parentId ? "доп. соглашение: " : ""}{DOC_STATE[x.state].label}</Badge></div>)}</Td>
                    <Td className="min-w-[10rem]">
                      {qty === 0 ? <span className="text-xs text-slate-400">график не внесён</span> : (
                        <>
                          <div className="mb-1 whitespace-nowrap text-xs">{fmtQty(ordered)} из {fmtQty(qty)}</div>
                          <Progress value={(ordered / qty) * 100} tone={c.s.missed.length && !c.draft ? "amber" : "brand"} />
                          {c.s.missed.length > 0 && !c.draft && <div className="mt-1 text-xs text-amber-700">не выбран объём прошлых месяцев</div>}
                        </>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {c.s.lateSum > 0 && !c.draft && <div><Badge tone="red">просрочено {fmtMoney(c.s.lateSum)}</Badge></div>}
                      {c.s.next ? <div className="mt-0.5">{fmtDate(c.s.next.due)} · {fmtMoney(c.s.nextSum)}</div> : c.s.lateSum ? null : <span className="text-slate-400">—</span>}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      <Pagination base="/contracts" sp={sp} total={rows.length} page={page} size={limit} />
    </>
  );
}
