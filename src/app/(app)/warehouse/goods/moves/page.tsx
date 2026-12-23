import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { balancesAt } from "@/lib/services/goods";
import { PageHeader } from "@/components/ui";
import type { SP } from "@/components/list";
import { TestBadge } from "../../parts";
import { DayNav, dayParam, DaySheet } from "../parts";

export const metadata = { title: "Движение за день" };

export default async function MovesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const date = dayParam(await searchParams);
  const bal = await balancesAt(date);
  return (
    <>
      <PageHeader help="wh-moves" title={<>Движение за день<TestBadge /></>} subtitle="Сколько пришло, отгрузили, вернулось и ушло в брак" actions={<DayNav base="/warehouse/goods/moves" date={date} />} />
      <DaySheet kind="moves" date={date} info={{ label: "Остаток", values: Object.fromEntries([...bal].map(([id, b]) => [id, String(b.good)])) }} />
    </>
  );
}
