import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, today } from "@/lib/format";
import { canWork, getCount, recountIds, type CountData } from "@/lib/services/counts";
import { selectOptions, opt } from "@/lib/services/refs";
import { compare, COUNT_STATUS, suggestRegrades } from "@/lib/stock/count";
import { ActionForm, ConfirmButton, PrintButton, SubmitButton } from "@/components/client";
import { Alert, Badge, btnClass, Card, cn, Field, PageHeader, Select, Stat } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import {
  addRegradeAction,
  approveCountAction,
  cancelCountAction,
  deleteCountAction,
  removeRegradeAction,
  returnToRecountAction,
  saveCountAction,
  saveCountsAction,
  saveReasonsAction,
  startCountAction,
  uploadBlankAction,
} from "../../count-actions";
import { CountFields } from "../fields";

export const metadata = { title: "Инвентаризация" };

const cell = "w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-right text-sm tabular-nums focus:border-brand-500 focus:outline-none";
const th = "border-b border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-600";
const td = "border-b border-slate-100 px-3 py-1.5";
const q = (v: number) => fmtQty(v);

export default async function CountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const u = await requireUser();
  const edit = can(u, PERMS.stockEdit);
  if (!edit) redirect(`/no-access?perm=${encodeURIComponent(PERMS.stockEdit)}`);
  const c = await getCount((await params).id);
  if (!c || c.deletedAt || (!edit && c.responsibleId !== u.id)) notFound();
  const sp = await searchParams;
  const work = canWork(u);
  const st = COUNT_STATUS[c.status];
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          help={c.status === "REVIEW" || c.status === "APPROVED" ? "stock-count-review" : "stock-count-do"}
          title={
            <>
              Инвентаризация № {c.number} <Badge tone={st.tone}>{st.label}</Badge>
            </>
          }
          back={{ href: "/stock/counts", label: "Инвентаризация" }}
          subtitle={`${c.warehouse} · ${fmtDate(c.plannedDate)} · ответственный: ${c.responsible ?? "—"}${c.author ? ` · назначил(а) ${c.author}` : ""}`}
          actions={
            <>
              {(c.status === "REVIEW" || c.status === "APPROVED") && edit && (
                <a href={`/api/stock/count/${c.id}/act`} className={btnClass(c.status === "APPROVED" ? "primary" : "secondary", "md")}>
                  ⬇ Акт Excel
                </a>
              )}
              {c.status === "APPROVED" && <PrintButton />}
              {edit && ["PLANNED", "COUNTING", "RECOUNT", "REVIEW"].includes(c.status) && (
                <ConfirmButton action={cancelCountAction} question="Отменить инвентаризацию? Внесённый пересчёт останется в истории, но акта не будет" size="md" hidden={{ id: c.id }}>
                  Отменить
                </ConfirmButton>
              )}
              {edit && (c.status === "PLANNED" || c.status === "CANCELLED") && (
                <ConfirmButton action={deleteCountAction} question="Удалить инвентаризацию?" size="md" hidden={{ id: c.id }}>
                  Удалить
                </ConfirmButton>
              )}
            </>
          }
        />
        {c.note && (
          <div className="mb-4">
            <Alert tone="blue">
              <span className="whitespace-pre-line">{c.note}</span>
            </Alert>
          </div>
        )}
      </div>
      {c.status === "PLANNED" && <Planned c={c} work={work} edit={edit} />}
      {(c.status === "COUNTING" || c.status === "RECOUNT") && (work ? <Counting c={c} /> : <Alert>Идёт пересчёт. Вносит его ответственный.</Alert>)}
      {c.status === "REVIEW" && (edit ? <Review c={c} all={qp(sp, "all") === "1"} /> : <Alert tone="green">Пересчёт сдан {fmtDateTime(c.submittedAt)} и ждёт проверки руководителем. Спасибо!</Alert>)}
      {c.status === "APPROVED" && (edit ? <Approved c={c} all={qp(sp, "all") === "1"} /> : <Alert tone="green">Инвентаризация утверждена {fmtDateTime(c.approvedAt)}.</Alert>)}
      {c.status === "CANCELLED" && <Alert tone="red">Инвентаризация отменена.</Alert>}
    </>
  );
}

function Planned({ c, work, edit }: { c: CountData; work: boolean; edit: boolean }) {
  const early = c.plannedDate > today();
  return (
    <div className="space-y-4">
      <Card title="Как провести">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>Договоритесь с ответственным: в день инвентаризации склад останавливает отгрузки и приёмку. Собранные, но не отданные курьеру заказы и непринятые возвраты откладывают — их не считают.</li>
          <li>Когда склад остановлен, нажмите «Начать». Программа возьмёт из СРМ, сколько товара числится на складе.</li>
          <li>Скачайте бланк и отправьте складу. В бланке нет учётных количеств — склад считает вслепую.</li>
          <li>Склад присылает заполненный бланк или PDF документа «Инвентаризация» из СРМ — загрузите файл или впишите количество вручную.</li>
          <li>Где счёт не сошёлся с учётом, программа попросит пересчитать ещё раз: отправьте складу бланк повторного пересчёта, не говоря, в какую сторону расхождение.</li>
          <li>Проверьте расхождения и утвердите акт.</li>
        </ol>
        {work && (
          <ActionForm action={startCountAction} className="mt-4">
            <input type="hidden" name="id" value={c.id} />
            {early && <p className="mb-2 text-sm text-amber-700">Инвентаризация назначена на {fmtDate(c.plannedDate)} — начать можно и раньше, программа переспросит.</p>}
            <SubmitButton>Начать инвентаризацию</SubmitButton>
          </ActionForm>
        )}
      </Card>
      {edit && (
        <Card title="Изменить назначение">
          <ActionForm action={saveCountAction}>
            <input type="hidden" name="id" value={c.id} />
            <CountFields v={c} />
            <div className="mt-4">
              <SubmitButton variant="secondary">Сохранить</SubmitButton>
            </div>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}

/** Пересчёт «вслепую»: учётное количество не показывается никому, пока пересчёт не сдан */
function Counting({ c }: { c: CountData }) {
  const recount = c.status === "RECOUNT";
  const ids = recountIds(c);
  const lines = recount ? c.lines.filter((l) => ids.has(l.id)) : c.lines;
  const filled = lines.filter((l) => (recount ? l.recounted : l.counted) !== null).length;
  return (
    <div className="space-y-4">
      {recount ? (
        <Alert>
          По {lines.length} товар(ам) счёт не сошёлся с учётом. Скачайте бланк повторного пересчёта и отправьте складу: пусть пересчитают эти товары заново. Когда пришлют — загрузите бланк (или PDF из СРМ) или впишите количество.
        </Alert>
      ) : (
        <Alert tone="blue">
          Учётный остаток снят из СРМ {fmtDateTime(c.startedAt)}. Отгрузки и приёмка на складе должны стоять до сдачи пересчёта. Скачайте бланк и отправьте складу. Когда пришлют — загрузите его или впишите, сколько штук
          каждого товара; нет товара — 0. Брак и просрочку склад считает вместе со всем товаром и отдельно указывает, сколько из них брака.
        </Alert>
      )}
      <Card title="Файл пересчёта" actions={<span className="text-xs text-slate-500">бланк отправьте складу, а заполненный загрузите; подойдёт и PDF из СРМ</span>}>
        <div className="flex flex-wrap items-end gap-4">
          <a href={`/api/stock/count/${c.id}/blank`} className={btnClass("secondary", "md")}>
            ⬇ Скачать бланк{recount ? " повторного пересчёта" : ""}
          </a>
          <ActionForm action={uploadBlankAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="id" value={c.id} />
            <Field label="Заполненный бланк или PDF из СРМ">
              <input type="file" name="file" accept=".xlsx,.pdf" required className="text-sm" />
            </Field>
            <SubmitButton variant="secondary">Загрузить</SubmitButton>
          </ActionForm>
        </div>
      </Card>
      <ActionForm action={saveCountsAction}>
        <input type="hidden" name="id" value={c.id} />
        <Card pad={false} title={`${recount ? "Повторный пересчёт" : "Пересчёт"}: заполнено ${filled} из ${lines.length}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={cn(th, "w-10")}>№</th>
                  <th className={th}>Товар</th>
                  <th className={cn(th, "text-right")}>Факт, шт.</th>
                  <th className={cn(th, "text-right")}>Из них брак, просрочка</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const v = recount ? l.recounted : l.counted;
                  return (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className={cn(td, "text-slate-400")}>{i + 1}</td>
                      <td className={td}>
                        {l.name}
                        {l.isExtra && <span className="ml-2 text-xs text-slate-400">не из списка</span>}
                      </td>
                      <td className={cn(td, "text-right")}>
                        <input name={`q_${l.id}`} aria-label={`Факт: ${l.name}`} inputMode="numeric" defaultValue={v ?? ""} className={cell} />
                      </td>
                      <td className={cn(td, "text-right")}>
                        <input name={`d_${l.id}`} aria-label={`Брак: ${l.name}`} inputMode="numeric" defaultValue={l.defect || ""} placeholder="0" className={cell} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!recount && (
            <div className="border-t border-slate-100 p-4">
              <div className="mb-2 text-sm font-medium text-slate-700">Нашли товар, которого нет в списке?</div>
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="grid grid-cols-[minmax(0,1fr)_6rem_6rem] gap-2">
                    <input name="x_name" aria-label="Название" placeholder="Название товара" className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none" />
                    <input name="x_qty" aria-label="Штук" inputMode="numeric" placeholder="Шт." className={cn(cell, "w-full")} />
                    <input name="x_def" aria-label="Брак" inputMode="numeric" placeholder="Брак" className={cn(cell, "w-full")} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
        <div className="mt-4 flex flex-wrap gap-2">
          <SubmitButton variant="secondary">Сохранить</SubmitButton>
          <SubmitButton name="submit" value="1">
            Сдать {recount ? "повторный " : ""}пересчёт
          </SubmitButton>
        </div>
        <p className="mt-2 text-xs text-slate-500">«Сохранить» — можно продолжить позже. «Сдать» — пересчёт уходит дальше, изменить его будет нельзя.</p>
      </ActionForm>
    </div>
  );
}

function Totals({ c }: { c: CountData }) {
  const { totals: t } = compare(c.lines, c.regrades);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Излишек" value={`${q(t.surplus)} шт.`} sub={fmtMoney(t.surplusSum, 2)} tone={t.surplus ? "green" : undefined} />
      <Stat label="Недостача" value={`${q(t.shortage)} шт.`} sub={fmtMoney(t.shortageSum, 2)} tone={t.shortage ? "red" : undefined} />
      <Stat label="Пересортица зачтена" value={`${q(t.regrade)} шт.`} sub={t.regradeSum ? `разница в цене ${fmtMoney(t.regradeSum, 2)}` : "—"} />
      <Stat label="Брак, просрочка" value={`${q(t.defect)} шт.`} sub={fmtMoney(t.defectSum, 2)} tone={t.defect ? "amber" : undefined} />
    </div>
  );
}

function CompareTable({ c, all, reasons }: { c: CountData; all: boolean; reasons: boolean }) {
  const { rows, totals: t } = compare(c.lines, c.regrades);
  const shown = all ? rows : rows.filter((r) => r.diff || r.defect || r.regrade);
  const reB = new Set(c.lines.filter((l) => l.recounted !== null).map((l) => l.id));
  return (
    <Card
      pad={false}
      title={all ? `Все товары: ${rows.length}` : `Расхождения и брак: ${shown.length} из ${rows.length} товаров`}
      actions={
        <Link href={`/stock/counts/${c.id}${all ? "" : "?all=1"}`} className="text-xs text-brand-700 hover:underline print:hidden">
          {all ? "Только расхождения" : "Показать все товары"}
        </Link>
      }
    >
      {shown.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr>
                <th className={th}>Товар</th>
                <th className={cn(th, "text-right")}>По учёту</th>
                <th className={cn(th, "text-right")}>Факт</th>
                <th className={cn(th, "text-right")}>Брак</th>
                <th className={cn(th, "text-right")}>Излишек</th>
                <th className={cn(th, "text-right")}>Недостача</th>
                <th className={cn(th, "text-right")}>Сумма, ₽</th>
                <th className={th}>Причина</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="align-top hover:bg-slate-50">
                  <td className={td}>
                    {r.name}
                    {r.isExtra && <span className="ml-2 text-xs text-slate-400">не из списка</span>}
                    {r.regrade !== 0 && (
                      <div className="text-xs text-violet-700">
                        пересортица {r.regrade > 0 ? "+" : "−"}
                        {q(Math.abs(r.regrade))}
                      </div>
                    )}
                  </td>
                  <td className={cn(td, "text-right")}>{q(r.book)}</td>
                  <td className={cn(td, "text-right")} title={reB.has(r.id) ? `Первый счёт: ${q(r.counted ?? 0)}, повторный: ${q(r.recounted ?? 0)}` : undefined}>
                    {q(r.fact)}
                    {reB.has(r.id) && <div className="text-xs text-slate-400">1-й: {q(r.counted ?? 0)}</div>}
                  </td>
                  <td className={cn(td, "text-right", r.defect && "text-amber-700")}>{r.defect ? q(r.defect) : ""}</td>
                  <td className={cn(td, "text-right text-emerald-700")}>{r.surplus ? `+${q(r.surplus)}` : ""}</td>
                  <td className={cn(td, "text-right text-rose-600")}>{r.shortage ? `−${q(r.shortage)}` : ""}</td>
                  <td className={cn(td, "text-right")}>{r.surplus ? fmtMoney(r.surplusSum, 2) : r.shortage ? `−${fmtMoney(r.shortageSum, 2)}` : ""}</td>
                  <td className={cn(td, "min-w-[14rem]")}>
                    {reasons ? (
                      <input
                        name={`r_${r.id}`}
                        aria-label={`Причина: ${r.name}`}
                        defaultValue={r.reason ?? ""}
                        placeholder={r.diff || r.defect ? "Почему разошлось" : ""}
                        className="w-full rounded-lg border border-slate-300 px-2 py-1 text-sm focus:border-brand-500 focus:outline-none"
                      />
                    ) : (
                      (r.reason ?? "")
                    )}
                  </td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className={td}>Итого</td>
                <td className={cn(td, "text-right")}>{q(t.book)}</td>
                <td className={cn(td, "text-right")}>{q(t.fact)}</td>
                <td className={cn(td, "text-right")}>{t.defect ? q(t.defect) : ""}</td>
                <td className={cn(td, "text-right text-emerald-700")}>{t.surplus ? `+${q(t.surplus)}` : ""}</td>
                <td className={cn(td, "text-right text-rose-600")}>{t.shortage ? `−${q(t.shortage)}` : ""}</td>
                <td className={td} />
                <td className={td} />
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-6 text-center text-sm text-emerald-700">Всё сошлось с учётом, брака нет.</div>
      )}
      {t.noCost > 0 && (
        <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
          У {t.noCost} товар(ов) нет себестоимости ни в закупках, ни в СРМ — их суммы не посчитаны. Свяжите их с товарами закупок в «Товары и коробки».
        </div>
      )}
    </Card>
  );
}

async function Review({ c, all }: { c: CountData; all: boolean }) {
  const { rows } = compare(c.lines, c.regrades);
  const sug = suggestRegrades(c.lines, c.regrades);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const moves = c.movesDuring as { count: number; products: { name: string; qty: number }[] } | null;
  const { legal } = await selectOptions();
  const short = rows.filter((r) => r.shortage > 0);
  const surplus = rows.filter((r) => r.surplus > 0);
  const hasWriteoff = rows.some((r) => r.shortage > 0 || r.defect > 0);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Учёт снят из СРМ {fmtDateTime(c.startedAt)}, пересчёт сдан {fmtDateTime(c.submittedAt)}.
      </p>
      {moves && moves.count > 0 && (
        <Alert tone="red">
          Пока шёл пересчёт, по складу в СРМ прошло движений: {moves.count}. Отгрузки не остановили — часть расхождений может быть из-за этого.{" "}
          {moves.products
            .slice(0, 8)
            .map((p) => `${p.name} ${p.qty > 0 ? "+" : ""}${fmtQty(p.qty)}`)
            .join("; ")}
          {moves.products.length > 8 ? " …" : ""}
        </Alert>
      )}
      <Totals c={c} />
      <ActionForm action={saveReasonsAction}>
        <input type="hidden" name="id" value={c.id} />
        <CompareTable c={c} all={all} reasons />
        <div className="mt-2">
          <SubmitButton variant="secondary" size="sm">
            Сохранить причины
          </SubmitButton>
        </div>
      </ActionForm>
      {(short.length > 0 && surplus.length > 0) || c.regrades.length ? (
        <Card title="Пересортица" actions={<span className="text-xs text-slate-500">недостача одного товара закрывается излишком другого — обычно похожие товары перепутали</span>}>
          {c.regrades.length > 0 && (
            <ul className="mb-3 space-y-1 text-sm">
              {c.regrades.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    <b>{byId.get(g.shortLineId)?.name}</b> ← {byId.get(g.surplusLineId)?.name}: {fmtQty(g.qty)} шт.
                  </span>
                  <ConfirmButton action={removeRegradeAction} question="Убрать зачёт?" hidden={{ id: c.id, regradeId: g.id! }}>
                    Убрать
                  </ConfirmButton>
                </li>
              ))}
            </ul>
          )}
          {sug.length > 0 && (
            <ActionForm action={addRegradeAction} className="mb-3 rounded-lg bg-violet-50 p-3 text-sm">
              <input type="hidden" name="id" value={c.id} />
              <input type="hidden" name="all" value="1" />
              <div className="mb-2 text-violet-900">Похоже на пересортицу:</div>
              <ul className="mb-2 list-disc pl-5 text-violet-900">
                {sug.map((g, i) => (
                  <li key={i}>
                    не хватает «{byId.get(g.shortLineId)?.name}», лишний «{byId.get(g.surplusLineId)?.name}» — {fmtQty(g.qty)} шт.
                  </li>
                ))}
              </ul>
              <SubmitButton size="sm">Зачесть как пересортицу</SubmitButton>
            </ActionForm>
          )}
          {short.length > 0 && surplus.length > 0 && (
            <ActionForm action={addRegradeAction} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_1fr_6rem_auto]">
              <input type="hidden" name="id" value={c.id} />
              <Field label="Не хватает">
                <Select name="short" required placeholder="Товар с недостачей" options={short.map((r) => ({ value: r.id, label: `${r.name} (−${fmtQty(r.shortage)})` }))} />
              </Field>
              <Field label="Лишний">
                <Select name="surplus" required placeholder="Товар с излишком" options={surplus.map((r) => ({ value: r.id, label: `${r.name} (+${fmtQty(r.surplus)})` }))} />
              </Field>
              <Field label="Штук">
                <input name="qty" required inputMode="numeric" className={cn(cell, "w-full py-2")} />
              </Field>
              <SubmitButton variant="secondary">Зачесть</SubmitButton>
            </ActionForm>
          )}
        </Card>
      ) : null}
      <Card title="Утвердить">
        <ActionForm action={approveCountAction} className="space-y-3">
          <input type="hidden" name="id" value={c.id} />
          {hasWriteoff ? (
            <>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="writeoff" value="1" defaultChecked /> Создать акт списания (ТОРГ-16) на недостачу и брак
              </label>
              <Field label="Организация для акта списания" className="max-w-md">
                <Select searchable name="legalEntityId" placeholder="Выбрать позже" options={opt(legal)} />
              </Field>
            </>
          ) : (
            <p className="text-sm text-slate-600">Недостачи и брака нет — акт списания не нужен.</p>
          )}
          <p className="text-xs text-slate-500">После утверждения изменить пересчёт нельзя. Результат нужно провести в СРМ документом «Инвентаризация» — программа сама остатки в СРМ не меняет.</p>
          <div className="flex flex-wrap gap-2">
            <SubmitButton>Утвердить инвентаризацию</SubmitButton>
          </div>
        </ActionForm>
        <div className="mt-3 border-t border-slate-100 pt-3">
          <ConfirmButton
            action={returnToRecountAction}
            question="Вернуть ответственному на повторный пересчёт всех товаров с расхождением? Зачтённая пересортица сбросится"
            variant="secondary"
            size="md"
            hidden={{ id: c.id }}
          >
            Вернуть на повторный пересчёт
          </ConfirmButton>
        </div>
      </Card>
    </div>
  );
}

function Approved({ c, all }: { c: CountData; all: boolean }) {
  const { totals: t } = compare(c.lines, c.regrades);
  const byId = new Map(c.lines.map((l) => [l.id, l.name]));
  return (
    <div className="space-y-4">
      <div className="print:hidden">
        {c.writeoff ? (
          <Alert tone="blue">
            По итогам создан{" "}
            <Link href={`/stock/writeoffs/${c.writeoff.id}`} className="font-medium underline">
              акт списания № {c.writeoff.number}
            </Link>
            . Не забудьте провести результат в СРМ документом «Инвентаризация».
          </Alert>
        ) : (
          <Alert tone="blue">Не забудьте провести результат в СРМ документом «Инвентаризация»: программа сама остатки в СРМ не меняет.</Alert>
        )}
      </div>
      <h2 className="hidden text-center text-lg font-bold print:block">
        Акт инвентаризации № {c.number} — {c.warehouse}, {fmtDate(c.plannedDate)}
      </h2>
      <p className="text-sm text-slate-600">
        Учёт снят из СРМ {fmtDateTime(c.startedAt)}, пересчёт сдан {fmtDateTime(c.submittedAt)}, утвердил(а) {c.approvedBy ?? "—"} {fmtDateTime(c.approvedAt)}.
      </p>
      <Totals c={c} />
      <CompareTable c={c} all={all} reasons={false} />
      {c.regrades.length > 0 && (
        <Card title="Зачтено как пересортица">
          <ul className="space-y-1 text-sm">
            {c.regrades.map((g) => (
              <li key={g.id}>
                {byId.get(g.shortLineId)} ← {byId.get(g.surplusLineId)}: {fmtQty(g.qty)} шт.
              </li>
            ))}
          </ul>
          {t.regradeSum !== 0 && <p className="mt-2 text-xs text-slate-500">Разница в цене: {fmtMoney(t.regradeSum, 2)} (плюс — недостающий товар дороже).</p>}
        </Card>
      )}
      <div className="hidden grid-cols-2 gap-8 pt-8 text-sm print:grid">
        <div>Ответственный: ________________ / {c.responsible ?? ""} /</div>
        <div>Утвердил: ________________ / {c.approvedBy ?? ""} /</div>
      </div>
    </div>
  );
}
