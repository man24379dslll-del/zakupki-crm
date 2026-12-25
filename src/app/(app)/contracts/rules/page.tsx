import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { approvalRules } from "@/lib/services/contract-approval";
import { ActionForm, SubmitButton } from "@/components/client";
import { Card, Field, Input, PageHeader, Textarea } from "@/components/ui";
import { saveRulesAction } from "../actions";

export const metadata = { title: "Правила проверки договоров" };

export default async function RulesPage() {
  await requirePagePerm(PERMS.contractsApprove);
  const r = await approvalRules();
  const v = (n: number | null) => (n === null ? "" : String(n).replace(".", ","));
  return (
    <>
      <PageHeader help="contract-approve" title="Правила проверки договоров" back={{ href: "/contracts", label: "Договоры" }} />
      <ActionForm action={saveRulesAction} className="max-w-3xl space-y-4">
        <Card title="Что программа считает сама">
          <p className="mb-3 text-sm text-slate-500">Нарушение — серьёзное замечание: согласовать можно, только написав, почему оно принято. Пустое поле не проверяется.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Аванс не больше, %"><Input name="maxAdvance" inputMode="decimal" defaultValue={v(r.maxAdvance)} /></Field>
            <Field label="Рост цены не больше, %" hint="К прежней цене в договоре, а если её нет — к средней закупочной за 6 месяцев"><Input name="maxGrowth" inputMode="decimal" defaultValue={v(r.maxGrowth)} /></Field>
            <Field label="Отсрочка не меньше, дней"><Input name="minRestDays" inputMode="numeric" defaultValue={v(r.minRestDays)} /></Field>
          </div>
        </Card>
        <Card title="Что согласующий проверяет в тексте">
          <Field label="Каждый пункт с новой строки" hint="Программа найдёт в Word места, где об этом сказано, и покажет их рядом с пунктом. Если пункта в договоре нет — предупредит. Пусть список проверит юрист">
            <Textarea name="text" rows={10} defaultValue={r.text.join("\n")} />
          </Field>
        </Card>
        <Card title="Опасные слова">
          <Field label="Каждое выражение с новой строки" hint="Программа найдёт их в любом падеже и покажет, где они стоят. Это подсказка: такое условие бывает и в нашу пользу">
            <Textarea name="risky" rows={12} defaultValue={r.risky.join("\n")} />
          </Field>
        </Card>
        <SubmitButton>Сохранить</SubmitButton>
      </ActionForm>
    </>
  );
}
