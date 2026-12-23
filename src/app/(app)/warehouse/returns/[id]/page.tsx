import { notFound } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, today } from "@/lib/format";
import { getReturn, listReturns, returnNo } from "@/lib/services/returns";
import { returnState } from "@/lib/warehouse/returns";
import { Alert, Card, PageHeader } from "@/components/ui";
import { ConfirmButton } from "@/components/client";
import { deleteReturnAction } from "../actions";
import { ReturnForm, ReturnStatus } from "../parts";

export const metadata = { title: "Возврат" };

export default async function ReturnPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePerm(PERMS.whReturns);
  const { id } = await params;
  const [r, all] = await Promise.all([getReturn(id), listReturns()]);
  if (!r) notFound();
  const { last } = returnState(r, today());
  return (
    <>
      <PageHeader
        help="wh-returns"
        back={{ href: "/warehouse/returns", label: "Возвраты" }}
        title={`Возврат ${returnNo(r.number)}`}
        subtitle={<><ReturnStatus r={r} /> {r.owner} · получен {fmtDate(r.receivedOn)} · срок до {fmtDate(last)}</>}
        actions={r.deletedAt ? <ConfirmButton action={deleteReturnAction} hidden={{ id: r.id, what: "restore" }} question="Восстановить возврат?" variant="primary">Восстановить</ConfirmButton> : <ConfirmButton action={deleteReturnAction} hidden={{ id: r.id, what: "delete" }} question="Удалить возврат? Его можно будет восстановить">Удалить</ConfirmButton>}
      />
      {r.deletedAt ? <Alert tone="red">Возврат удалён. Чтобы изменить его, сначала восстановите.</Alert> : <Card><ReturnForm r={r} all={all} /></Card>}
    </>
  );
}
