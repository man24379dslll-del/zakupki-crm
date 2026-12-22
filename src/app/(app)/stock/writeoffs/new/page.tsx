import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { today } from "@/lib/format";
import { PageHeader } from "@/components/ui";
import { WriteoffForm } from "../form";

export const metadata = { title: "Новый акт списания" };

export default async function NewWriteoffPage() {
  await requirePagePerm(PERMS.stockEdit);
  return (
    <>
      <PageHeader
        help="stock-writeoffs"
        title="Новый акт списания"
        back={{ href: "/stock/writeoffs", label: "Акты списания" }}
        subtitle="Бой, брак, просрочка — товар, который нужно списать. Номер присвоится автоматически"
      />
      <WriteoffForm v={{ date: today(), warehouseId: "", legalEntityId: null, basis: null, commission: null, note: null, items: [] }} />
    </>
  );
}
