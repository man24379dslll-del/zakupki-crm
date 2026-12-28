import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtQty, today } from "@/lib/format";
import { ALWAYS, crmLinks, crmUnknown, findKits, getKit, kitsLoaded } from "@/lib/services/crm-sync";
import { listGoods } from "@/lib/services/goods";
import { lineKey, plainKey, suggestKit } from "@/lib/warehouse/crm";
import { Badge, btnClass, Card, Empty, Field, Input, PageHeader, Select, Table, Td, Th } from "@/components/ui";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/client";
import { FilterBar, qp, SearchInput, type SP } from "@/components/list";
import { TestBadge } from "../../../parts";
import { FileInput } from "../../parts";
import { removeLinkAction, saveKitAction, saveLinkAction, uploadKitsAction } from "../actions";

export const metadata = { title: "Связь товаров с СРМ" };
const BASE = "/warehouse/goods/crm/links";
const since = (d: string) => (d === ALWAYS ? "" : `с ${fmtDate(d)}`);

export default async function CrmLinksPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const sp = await searchParams;
  const words = plainKey(qp(sp, "q")).split(" ").filter(Boolean);
  const kitId = Number(qp(sp, "kit"));
  const [un, lines, goods, loaded, kits, kit] = await Promise.all([crmUnknown(), crmLinks(), listGoods(), kitsLoaded(), words.length ? findKits(words) : [], Number.isInteger(kitId) && kitId > 0 && kitId < 2_147_483_648 ? getKit(kitId) : null]);
  const now = today();
  const options = goods.filter((g) => g.isActive).map((g) => ({ value: g.id, label: g.name }));
  const goodsOf = (key: string) => lines.find((l) => l.key === key)?.links.find((x) => x.since <= now)?.goodsId ?? "";
  const line = lines.find((l) => l.key === qp(sp, "line"));
  const shown = lines.filter((l) => words.every((w) => plainKey(`${l.name} ${l.links[0]?.goods ?? ""}`).includes(w)));
  const hint = kit && !kit.parts.length ? suggestKit(kit.name, lines.map((l) => l.name)) : null;
  const filled = kit ? (kit.parts.length ? kit.parts.map((p) => ({ goodsId: goodsOf(p.key), qty: p.qty })) : hint ? [{ goodsId: goodsOf(lineKey(hint.line)), qty: hint.qty }] : []) : [];
  return (
    <>
      <PageHeader help="wh-crm-links" back={{ href: "/warehouse/goods/crm", label: "Отправки из СРМ" }} title={<>Связь товаров<TestBadge /></>} subtitle="С какого товара склада списывать то, что продано в СРМ" />

      {kit && (
        <Card title={`Состав: ${kit.name}`} className="mb-4">
          <ActionForm key={kit.id} action={saveKitAction}>
            <input type="hidden" name="id" value={kit.id} />
            {[0, 1].map((i) => (
              <div key={i} className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
                <Field label={i ? "Второй товар, если есть" : "Товар склада"} className="sm:col-span-3"><Select name={`goods${i + 1}`} searchable options={options} placeholder="Не выбран" defaultValue={filled[i]?.goodsId ?? ""} /></Field>
                <Field label="Упаковок в наборе"><Input type="number" name={`qty${i + 1}`} min={1} max={100} defaultValue={filled[i]?.qty ?? 1} /></Field>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <SubmitButton>Сохранить</SubmitButton>
              <SubmitButton variant="secondary" name="what" value="skip">Не вести</SubmitButton>
              <Link href={BASE} className={btnClass("ghost")}>Закрыть</Link>
            </div>
          </ActionForm>
        </Card>
      )}

      {line && (
        <Card title={`Товар СРМ: ${line.name}`} className="mb-4">
          <ActionForm key={line.key} action={saveLinkAction}>
            <input type="hidden" name="key" value={line.key} />
            <input type="hidden" name="back" value="1" />
            <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
              <Field label="Списывать с товара склада" className="sm:col-span-3"><Select name="goodsId" searchable options={options} placeholder="Не выбран" defaultValue={line.links[0]?.goodsId ?? ""} /></Field>
              <Field label="С какого дня" hint="Пусто — всегда. Для нового номера газеты укажите день, с которого его кладут"><Input type="date" name="since" /></Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <SubmitButton>Сохранить</SubmitButton>
              <SubmitButton variant="secondary" name="what" value="skip">Не вести</SubmitButton>
              <Link href={BASE} className={btnClass("ghost")}>Закрыть</Link>
            </div>
          </ActionForm>
          {line.links.length > 0 && (
            <ul className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-sm text-slate-600">
              {line.links.map((l) => (
                <li key={l.since} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>{since(l.since) || "Всегда"}: {l.goods ?? "не вести"}</span>
                  <ConfirmButton action={removeLinkAction} hidden={{ key: line.key, since: l.since }} question="Убрать эту связь?">Убрать</ConfirmButton>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {(un.lines.length > 0 || un.products.length > 0) && (
        <Card title={`Не узнали: ${un.lines.length + un.products.length}`} pad={false} className="mb-4">
          <p className="border-b border-slate-100 px-5 py-3 text-sm text-slate-600">Выберите, с какого товара склада списывать. Количество — сколько ушло за последний месяц.</p>
          <ul className="divide-y divide-slate-100">
            {un.lines.map((l) => (
              <li key={l.key} className="grid gap-2 px-5 py-3 lg:grid-cols-2 lg:items-center">
                <div><span className="font-medium">{l.name}</span> <span className="whitespace-nowrap text-sm text-slate-500">{fmtQty(l.qty)} шт.</span></div>
                <ActionForm action={saveLinkAction}>
                  <input type="hidden" name="key" value={l.key} />
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-full sm:w-auto sm:min-w-56 sm:flex-1"><Select name="goodsId" searchable options={options} placeholder="Выберите товар" defaultValue="" aria-label={`Товар склада для ${l.name}`} /></div>
                    <SubmitButton size="sm">Связать</SubmitButton>
                    <SubmitButton size="sm" variant="ghost" name="what" value="skip">Не вести</SubmitButton>
                  </div>
                </ActionForm>
              </li>
            ))}
            {un.products.map((p) => (
              <li key={p.id} className="grid gap-2 px-5 py-3 lg:grid-cols-2 lg:items-center">
                <div><span className="font-medium">{p.name}</span> <span className="whitespace-nowrap text-sm text-slate-500">{fmtQty(p.qty)} шт.</span></div>
                <div><Link href={`${BASE}?kit=${p.id}`} className={btnClass("secondary", "sm")}>Указать состав набора</Link></div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Справочник наборов" className="mb-4">
        <p className="mb-3 text-sm text-slate-600">
          {loaded ? `Состав известен у товаров СРМ: ${fmtQty(loaded)}. ` : "Ещё не загружен. "}
          Загрузите таблицу «Справочник линеек, офферы и товары»: из неё берётся, сколько упаковок в каждом наборе. То, что вы исправили здесь, загрузка не меняет.
        </p>
        <ActionForm action={uploadKitsAction} resetOnOk>
          <div className="flex flex-wrap items-center gap-2"><FileInput /><SubmitButton>Загрузить</SubmitButton></div>
        </ActionForm>
      </Card>

      <FilterBar base={BASE} sp={sp}><SearchInput sp={sp} placeholder="Товар или набор…" /></FilterBar>
      {kits.length > 0 && (
        <Card title={`Наборы: ${kits.length}${kits.length === 50 ? ", показаны первые" : ""}`} pad={false} className="mb-4">
          <Table>
            <thead><tr><Th>Набор в СРМ</Th><Th>Состав, упаковок</Th><Th /></tr></thead>
            <tbody>
              {kits.map((k) => (
                <tr key={k.id} className="hover:bg-slate-50">
                  <Td>{k.name}</Td>
                  <Td>{k.parts.length ? k.parts.map((p) => `${p.name} × ${p.qty}`).join(" + ") : <Badge tone="amber">неизвестен</Badge>} {k.manual && <Badge tone="blue">исправлен</Badge>}</Td>
                  <Td right><Link href={`${BASE}?kit=${k.id}`} className="text-brand-700 hover:underline">Изменить</Link></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      <Card title="Все товары" pad={false}>
        {shown.length ? (
          <Table>
            <thead><tr><Th>Товар в СРМ</Th><Th right>Товаров и наборов</Th><Th>Товар склада</Th><Th /></tr></thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.key} className="hover:bg-slate-50">
                  <Td className="font-medium">{l.name}</Td>
                  <Td right>{l.kits}</Td>
                  <Td>{l.links.length ? l.links.map((x) => <div key={x.since}>{x.goods ?? <Badge>не ведётся</Badge>} {since(x.since) && <span className="text-slate-500">{since(x.since)}</span>}</div>) : <span className="text-slate-400">не связан</span>}</Td>
                  <Td right><Link href={`${BASE}?line=${encodeURIComponent(l.key)}`} className="text-brand-700 hover:underline">Изменить</Link></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>{lines.length ? "Ничего не найдено" : "Загрузите справочник наборов"}</Empty>}
      </Card>
    </>
  );
}
