import { qp, type SP } from "@/components/list";
import { Card, PageHeader } from "@/components/ui";
import { finPage } from "@/lib/services/fin-access";
import { RequestForm, TestBadge } from "../../parts";

export const metadata = { title: "Новая заявка" };

export default async function NewRequestPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await finPage();
  return (
    <>
      <PageHeader help="fin-requests" back={{ href: "/fin/requests", label: "Заявки" }} title={<>Новая заявка<TestBadge /></>} subtitle="Деньги по доставленным заказам вносите в разделе «Деньги по заказам», здесь — всё остальное" />
      <Card><RequestForm u={u} desk={qp(await searchParams, "desk") || undefined} /></Card>
    </>
  );
}
