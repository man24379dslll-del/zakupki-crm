import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import Link from "next/link";
import { fmtQty } from "@/lib/format";
import { balancesAt, transfersOn } from "@/lib/services/goods";
import { Alert, PageHeader } from "@/components/ui";
import type { SP } from "@/components/list";
import { TestBadge } from "../../parts";
import { DayNav, dayParam, DaySheet, TransferLink } from "../parts";

export const metadata = { title: "Движение за день" };

export default async function MovesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const date = dayParam(await searchParams);
  const [bal, transfers] = await Promise.all([balancesAt(date), transfersOn(date)]);
  return (
    <>
      <PageHeader help="wh-moves" title={<>Движение за день<TestBadge /></>} subtitle="Сколько отгрузили, вернулось и ушло в брак" actions={<DayNav base="/warehouse/goods/moves" date={date} />} />
      <div className="mb-4">
        <Alert tone="blue">
          Приход с РЦ и отправку на другие склады вносят на странице <Link href="/warehouse/goods/transfers" className="font-medium underline">«Перемещения»</Link>.
          {transfers.length > 0 && (
            <>
              {" "}За этот день:{" "}
              {transfers.map(({ t, lines }, i) => (
                <span key={t.id}>{i > 0 && "; "}<TransferLink t={t} /> {t.direction === "in" ? "к нам с" : "от нас на"} «{t.partner}», {fmtQty(lines.reduce((a, l) => a + ((t.direction === "in" ? l.received : l.sent) ?? 0), 0))} шт.</span>
              ))}
            </>
          )}
        </Alert>
      </div>
      <DaySheet kind="moves" date={date} info={{ label: "Остаток", values: Object.fromEntries([...bal].map(([id, b]) => [id, String(b.good)])) }} />
    </>
  );
}
