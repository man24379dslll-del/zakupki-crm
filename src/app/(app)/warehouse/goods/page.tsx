import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { btnClass, PageHeader, Tabs } from "@/components/ui";
import { qp, withQuery, type SP } from "@/components/list";
import { TestBadge } from "../parts";
import { MovesTab } from "./moves-tab";
import { OrdersTab } from "./orders-tab";
import { CrmProblems } from "./parts";
import { StockTab } from "./stock-tab";

export const metadata = { title: "Остатки" };

export default async function GoodsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const sp = await searchParams;
  const asked = qp(sp, "tab");
  const tab = asked === "moves" || asked === "orders" ? asked : "stock";
  // при переходе между вкладками остаются поиск и категория: остальные фильтры у вкладок разные
  const same: SP = tab === "orders" ? {} : { q: qp(sp, "q"), category: qp(sp, "category") };
  return (
    <>
      <PageHeader
        help="wh-goods"
        title={<>Остатки<TestBadge /></>}
        subtitle="Склад Балашиха"
        actions={
          <>
            <a href={withQuery("/api/warehouse/goods", sp, { tab })} className={btnClass()}>Excel</a>
            <Link href="/warehouse/goods/moves" className={btnClass("primary")}>Внести за день</Link>
          </>
        }
      />
      <CrmProblems />
      <Tabs base="/warehouse/goods" current={tab} tabs={[{ key: "stock", label: "Запас", href: withQuery("/warehouse/goods", same, {}) }, { key: "moves", label: "Движение", href: withQuery("/warehouse/goods", same, { tab: "moves" }) }, { key: "orders", label: "Заказы", href: "/warehouse/goods?tab=orders" }]} />
      {tab === "moves" ? <MovesTab sp={sp} /> : tab === "orders" ? <OrdersTab sp={sp} /> : <StockTab sp={sp} />}
    </>
  );
}
