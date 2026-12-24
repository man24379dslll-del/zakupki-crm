import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { assertContractAccess, contractScope } from "@/lib/services/contracts";
import { Alert, PageHeader } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import { ContractForm } from "../form";
import { formData } from "../load";

export const metadata = { title: "Новый договор" };

export default async function NewContract({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requirePagePerm(PERMS.suppliersEdit);
  const uuid = (k: string) => (/^[0-9a-f-]{36}$/.test(qp(sp, k)) ? qp(sp, k) : null);
  let parentId = uuid("parent");
  if (parentId) {
    try {
      parentId = (await assertContractAccess(u, parentId, true)).rootId;
    } catch (e) {
      return <Alert tone="red">{(e as Error).message}</Alert>;
    }
  }
  const f = await formData(u, { parentId });
  // выбрать можно только поставщиков, договоры с которыми сотрудник видит
  const mine = (await db.execute(sql`SELECT s.id, s.name FROM suppliers s WHERE s.deleted_at IS NULL AND ${contractScope(u, sql`s.id`)}`)).rows as { id: string; name: string }[];
  const supplierId = f.root?.supplierId ?? uuid("supplier");
  const supplier = mine.find((s) => s.id === supplierId) ?? null;
  const first = f.root?.docs.flatMap((d) => d.stages).at(-1);
  return (
    <>
      <PageHeader
        help="contract-new"
        title={f.parent ? "Новое доп. соглашение" : "Новый договор"}
        subtitle={f.parent?.title}
        back={f.parent ? { href: `/contracts/${f.parent.id}`, label: "Договор" } : supplier ? { href: `/suppliers/${supplier.id}`, label: supplier.name } : { href: "/contracts", label: "Договоры" }}
      />
      {supplierId && !supplier && <div className="mb-4"><Alert>За этого поставщика отвечает другой закупщик: договор может внести он или руководитель.</Alert></div>}
      {!mine.length ? (
        <Alert>За вами пока не закреплён ни один поставщик. Ответственного назначает руководитель в карточке поставщика.</Alert>
      ) : (
        <ContractForm
          doc={{ number: null, date: null, validUntil: null, keepsTerm: !!f.parent, stage: "", note: null, legalId: null, dates: [], stages: [{ productId: first?.productId ?? "", product: "", unit: "", price: first?.price ?? null, advancePercent: 0, advanceDue: null, restDays: first?.restDays ?? 0, weeks: [] }] }}
          supplier={supplier}
          suppliers={f.suppliers.filter((s) => mine.some((m) => m.id === s.value))}
          legal={f.legal}
          products={f.products}
          parent={f.parent}
          parents={[]}
          firstMonth={f.firstMonth}
          canCreateProduct={f.canCreateProduct}
        />
      )}
    </>
  );
}
