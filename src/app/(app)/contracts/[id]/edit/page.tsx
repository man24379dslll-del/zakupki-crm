import { sql } from "drizzle-orm";
import { requirePagePerm } from "@/lib/auth";
import { docTitle } from "@/lib/contracts";
import { PERMS } from "@/lib/permissions";
import { assertContractAccess, loadContracts } from "@/lib/services/contracts";
import { ConfirmButton } from "@/components/client";
import { Alert, PageHeader } from "@/components/ui";
import { deleteContractAction } from "../../actions";
import { ContractForm } from "../../form";
import { formData } from "../../load";

export const metadata = { title: "Изменить договор" };

export default async function EditContract({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requirePagePerm(PERMS.suppliersEdit);
  let c;
  try {
    c = await assertContractAccess(u, id, true);
  } catch (e) {
    return <Alert tone="red">{(e as Error).message}</Alert>;
  }
  const [root] = await loadContracts(sql`r.id = ${c.rootId}::uuid`);
  const doc = root?.docs.find((d) => d.id === id);
  if (!doc) return <Alert tone="red">Основной договор удалён. Восстановить его можно в Настройки → «Удалённые».</Alert>;
  if (doc.state === "pending") return <Alert>{docTitle(doc)} на согласовании, менять его нельзя. Сначала нажмите «Отозвать» на <a className="underline" href={`/contracts/${c.rootId}#approval`}>странице договора</a>.</Alert>;
  const f = await formData(u, { supplierId: c.supplierId, parentId: c.parentId, docId: id, legalId: c.legalEntityId, productIds: doc.stages.map((s) => s.productId) });
  return (
    <>
      <PageHeader
        help="contract-new"
        title={docTitle(doc)}
        subtitle={root.supplier}
        back={{ href: `/contracts/${c.rootId}`, label: c.parentId ? root.title : "Договор" }}
        actions={
          <ConfirmButton action={deleteContractAction} question={c.parentId ? "Удалить доп. соглашение? Снова будут действовать прежние условия." : "Удалить договор вместе с доп. соглашениями? Заказы и оплаты останутся."} hidden={{ id }}>
            Удалить
          </ConfirmButton>
        }
      />
      {doc.state === "approved" && <div className="mb-4"><Alert>Документ согласован. Если изменить условия или файлы, его нужно будет согласовать заново. Скан с подписями прикладывают на странице договора: «Подписан».</Alert></div>}
      <ContractForm
        // после сохранения форма открывается заново с новой версией
        key={c.updatedAt.toISOString()}
        doc={{ id, version: c.updatedAt.toISOString(), number: doc.number, date: doc.date, validUntil: doc.validUntil, keepsTerm: doc.keepsTerm, stage: doc.isDraft || doc.approval ? undefined : "signed", note: doc.note, legalId: c.legalEntityId, stages: doc.stages, dates: doc.dates }}
        supplier={{ id: c.supplierId, name: root.supplier }}
        suppliers={[]}
        legal={f.legal}
        products={f.products}
        parent={f.parent}
        parents={f.parents}
        firstMonth={f.firstMonth}
        canCreateProduct={f.canCreateProduct}
      />
    </>
  );
}
