import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtQty, today } from "@/lib/format";
import { balancesAt, getTransfer, lineValues, listGoods, listTransfers, transferNo } from "@/lib/services/goods";
import { lineDiff, lineFields } from "@/lib/warehouse/goods";
import { monthOf } from "@/lib/warehouse/month";
import { Alert, Card, Field, Input, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/client";
import { Sheet } from "../../../sheet";
import { changeTransferAction, receiveTransferAction, uploadBlankAction } from "../../actions";
import { FileInput, NoGoods, TransferStatus } from "../../parts";
import { TransferForm } from "../form";
import { SavedFirst } from "../saved-first";

export const metadata = { title: "Перемещение" };

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePerm(PERMS.whGoods);
  const { id } = await params;
  const d = /^[0-9a-f-]{36}$/.test(id) ? await getTransfer(id) : null;
  if (!d) notFound();
  const { t, lines } = d;
  const now = today();
  const [all, others, bal] = await Promise.all([listGoods(), listTransfers(), balancesAt(now)]);
  const name = new Map(all.map((g) => [g.id, g.name]));
  const has = new Set(lines.map((l) => l.goodsId));
  const open = !t.receivedOn && !t.deletedAt;
  const incoming = t.direction === "in";
  // внесённые товары — сверху: по ним и принимают
  const goods = all.filter((g) => has.has(g.id) || (open && g.isActive)).sort((a, b) => Number(has.has(b.id)) - Number(has.has(a.id)));
  const sum = (f: "sent" | "received" | "defect") => lines.reduce((a, l) => a + (l[f] ?? 0), 0);
  const diff = lines.filter((l) => l.received !== null && lineDiff(l));
  // пересчёт — на конец дня: всё, что приехало или уехало не позже него, в нём уже учтено
  const on = incoming ? t.receivedOn : t.sentOn;
  const recounted = on && !t.deletedAt ? lines.filter((l) => (bal.get(l.goodsId)?.countedOn ?? "") >= on) : [];
  const change = (what: string, label: string, question: string, variant: "danger" | "secondary" | "primary" = "danger") => (
    <ConfirmButton action={changeTransferAction} hidden={{ id, what }} question={question} variant={variant}>{label}</ConfirmButton>
  );
  return (
    <>
      <PageHeader
        help="wh-transfers"
        back={{ href: "/warehouse/goods/transfers", label: "Перемещения" }}
        title={<>{transferNo(t.number)}: {incoming ? "к нам с" : "от нас на"} «{t.partner}»</>}
        subtitle={<><TransferStatus t={t} lines={lines} now={now} /> {[`Отправлено ${fmtDate(t.sentOn)}`, t.receivedOn && `принято ${fmtDate(t.receivedOn)}`, t.note].filter(Boolean).join(" · ")}</>}
        actions={t.deletedAt ? change("restore", "Вернуть", "Вернуть перемещение?", "primary") : <>{t.receivedOn && change("unreceive", "Отменить приёмку", "Отменить приёмку, чтобы исправить?", "secondary")}{change("cancel", "Отменить перемещение", "Отменить? Остаток посчитается без него")}</>}
      />
      {t.deletedAt && <div className="mb-4"><Alert tone="red">Перемещение отменено и в остатках не участвует.</Alert></div>}
      {recounted.length > 0 && (
        <div className="mb-4">
          <Alert>
            Остаток не изменился у товаров: {recounted.length} из {lines.length}. Их пересчитали {fmtDate(on)} или позже, и остаток берётся из пересчёта. Если считали до того, как товар {incoming ? "приехал" : "уехал"}, исправьте день: {incoming ? "отмените приёмку и поставьте день после пересчёта" : "поставьте день отправки после пересчёта"} или внесите новый пересчёт.
          </Alert>
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Товаров" value={lines.length} />
        <Stat label="Отправлено, шт." value={fmtQty(sum("sent"))} />
        <Stat label="Пришло, шт." value={fmtQty(sum("received"))} sub={open ? "ещё не принято" : undefined} />
        <Stat label="Не сошлось товаров" value={diff.length} tone={diff.length ? "red" : undefined} sub={incoming && sum("defect") ? `брак: ${fmtQty(sum("defect"))} шт.` : undefined} />
      </div>
      {open && lines.length > 0 && (
        <Card title={incoming ? "Товар приехал?" : `Склад «${t.partner}» принял товар?`} className="mb-4">
          <p className="mb-3 text-sm text-slate-600">
            {incoming ? "Впишите в таблицу, сколько пришло на самом деле, сохраните её и нажмите «Принять». Остаток увеличится на то, что пришло." : "С остатка товар уже снят в день отправки. Впишите, сколько там приняли, сохраните таблицу и подтвердите."} Если всё сошлось, вписывать «Пришло» не нужно.
          </p>
          <SavedFirst id={id}>
            <ActionForm action={receiveTransferAction}>
              <input type="hidden" name="id" value={id} />
              <div className="flex flex-wrap items-end gap-3">
                <Field label="День приёмки"><Input type="date" name="receivedOn" defaultValue={now} min={t.sentOn} max={now} required /></Field>
                <SubmitButton>{incoming ? "Принять" : "Подтвердить приёмку"}</SubmitButton>
              </div>
            </ActionForm>
          </SavedFirst>
        </Card>
      )}
      <Card pad={false} className="mb-4" title="Товар">
        {goods.length ? (
          <Sheet key={open ? "edit" : "view"} kind="transfer" month={monthOf(t.sentOn)} draftKey={id} head="Товар" search readOnly={!open} rows={goods.map((g) => ({ id: g.id, name: g.name, sub: [g.category, g.mark?.toLowerCase()].filter(Boolean).join(" · ") || null }))} cols={Object.entries(lineFields(t.direction)).map(([f, label]) => ({ key: `${id}|${f}`, label }))} values={lineValues(lines)} rowTotals={false} info={{ label: "Сейчас у нас", values: Object.fromEntries([...bal].map(([g, b]) => [g, String(b.good)])) }} />
        ) : all.length ? <div className="px-4 py-8 text-center text-sm text-slate-500">Товар не внесён</div> : <NoGoods />}
      </Card>
      {diff.length > 0 && (
        <Card pad={false} className="mb-4" title={`Не сошлось: ${diff.length}`}>
          <Table>
            <thead><tr><Th>Товар</Th><Th right>Отправлено</Th><Th right>Пришло</Th><Th right>Разница</Th></tr></thead>
            <tbody>
              {diff.map((l) => {
                const n = lineDiff(l)!;
                return (
                  <tr key={l.goodsId} className="hover:bg-slate-50">
                    <Td><Link href={`/warehouse/goods/p/${l.goodsId}`} className="text-brand-700 hover:underline">{name.get(l.goodsId)}</Link></Td>
                    <Td right>{fmtQty(l.sent ?? 0)}</Td>
                    <Td right>{fmtQty(l.received ?? 0)}</Td>
                    <Td right className={n < 0 ? "font-medium text-rose-700" : "font-medium text-emerald-700"}>{n > 0 ? "+" : ""}{fmtQty(n)}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}
      {open && goods.length > 0 && (
        <>
          <Card title="Через Excel" className="mb-4">
            <p className="mb-3 text-sm text-slate-600">
              <a href={`/api/warehouse/goods?blank=transfer&id=${id}`} className="font-medium text-brand-700 hover:underline">Скачайте бланк</a>, заполните и загрузите обратно. Подойдёт и накладная со столбцами «Товар» и «Количество»: количество попадёт в «Отправлено».
            </p>
            <SavedFirst id={id}>
              <ActionForm action={uploadBlankAction} resetOnOk>
                <input type="hidden" name="kind" value="transfer" />
                <input type="hidden" name="id" value={id} />
                <div className="flex flex-wrap items-center gap-2"><FileInput /><SubmitButton>Загрузить</SubmitButton></div>
              </ActionForm>
            </SavedFirst>
          </Card>
          <Card title="Реквизиты"><TransferForm key={JSON.stringify([t.direction, t.partner, t.sentOn, t.note])} t={t} partners={others.map((x) => x.t.partner)} /></Card>
        </>
      )}
    </>
  );
}
