import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDateTime } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { goodsImports, listGoods, type Goods } from "@/lib/services/goods";
import { Badge, btnClass, Card, Empty, Field, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/client";
import { FilterBar, qp, SearchInput, type SP } from "@/components/list";
import { TestBadge } from "../../parts";
import { importGoodsAction, saveGoodsAction, undoGoodsImportAction } from "../actions";
import { FileInput, Mark } from "../parts";

export const metadata = { title: "Список товаров склада" };

function GoodsForm({ g, all }: { g?: Goods; all: Goods[] }) {
  const uniq = (k: "category" | "channel" | "mark") => [...new Set(all.flatMap((x) => (x[k] ? [x[k]] : [])))].sort((a, b) => a.localeCompare(b, "ru"));
  return (
    <ActionForm key={g?.id ?? "new"} action={saveGoodsAction} resetOnOk={!g}>
      {g && <input type="hidden" name="id" value={g.id} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Название" required className="sm:col-span-2"><Input name="name" defaultValue={g?.name} required maxLength={300} /></Field>
        <Field label="Категория"><Input name="category" list="wh-category" defaultValue={g?.category ?? ""} /></Field>
        <Field label="Канал"><Input name="channel" list="wh-channel" defaultValue={g?.channel ?? ""} /></Field>
        <Field label="Пометка"><Input name="mark" list="wh-mark" defaultValue={g?.mark ?? ""} /></Field>
      </div>
      {(["category", "channel", "mark"] as const).map((k) => <datalist key={k} id={`wh-${k}`}>{uniq(k).map((v) => <option key={v} value={v} />)}</datalist>)}
      {g && (
        <label className="mt-4 flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" name="isActive" defaultChecked={g.isActive} className="mt-0.5" />
          <span>Показывать в таблицах ввода<span className="block text-xs text-slate-500">Снимите, если товара больше не будет. История и остаток сохранятся</span></span>
        </label>
      )}
      <div className="mt-4 flex gap-2">
        <SubmitButton>{g ? "Сохранить" : "Добавить"}</SubmitButton>
        {g && <Link href="/warehouse/goods/list" className={btnClass("ghost")}>Закрыть</Link>}
      </div>
    </ActionForm>
  );
}

export default async function GoodsListPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const sp = await searchParams;
  const [all, imports] = await Promise.all([listGoods(), goodsImports()]);
  const edit = all.find((g) => g.id === qp(sp, "id"));
  const words = normKey(qp(sp, "q")).split(" ").filter(Boolean);
  const rows = all.filter((g) => words.every((w) => g.key.includes(w)));
  return (
    <>
      <PageHeader help="wh-goods-list" title={<>Список товаров<TestBadge /></>} subtitle={`Товары склада Балашиха: ${all.length}`} />
      <Card title={edit ? `Изменить: ${edit.name}` : "Новый товар"} className="mb-4"><GoodsForm g={edit} all={all} /></Card>
      {!edit && (
        <Card title="Загрузить список из Excel" className="mb-4">
          <p className="mb-3 text-sm text-slate-600">Подойдёт ваша таблица склада как есть. Берутся название, категория, канал и пометка. Количество не берётся: его вносят на странице «Пересчёт».</p>
          <ActionForm action={importGoodsAction} resetOnOk>
            <div className="flex flex-wrap items-center gap-2"><FileInput /><SubmitButton>Загрузить</SubmitButton></div>
          </ActionForm>
          {imports.length > 0 && (
            <ul className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-sm text-slate-600">
              {imports.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>Загружено {fmtDateTime(i.at)}{i.who && `, ${i.who}`}: {i.free + i.used}</span>
                  <ConfirmButton action={undoGoodsImportAction} hidden={{ id: i.id }} question={`Убрать из списка товары этой загрузки: ${i.free}?${i.used ? ` Ещё ${i.used} останутся: по ним уже внесены числа.` : ""} Вернуть их можно, только загрузив файл заново`}>Отменить загрузку</ConfirmButton>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <FilterBar base="/warehouse/goods/list" sp={sp}><SearchInput sp={sp} placeholder="Товар…" /></FilterBar>
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead><tr><Th>Название</Th><Th>Категория</Th><Th>Канал</Th><Th /></tr></thead>
            <tbody>
              {rows.map((g) => (
                <tr key={g.id} className="hover:bg-slate-50">
                  <Td className="font-medium">{g.name} <Mark mark={g.mark} /> {!g.isActive && <Badge>скрыт</Badge>}</Td>
                  <Td>{g.category ?? "—"}</Td>
                  <Td>{g.channel ?? "—"}</Td>
                  <Td right><Link href={`/warehouse/goods/list?id=${g.id}`} className="text-brand-700 hover:underline">Изменить</Link></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>{all.length ? "Ничего не найдено" : "Товаров пока нет. Загрузите список из Excel или добавьте первый товар"}</Empty>}
      </Card>
    </>
  );
}
