import { redirect } from "next/navigation";
import { qp, withQuery, type SP } from "@/components/list";

/** Раздел стал вкладкой «Запас» в «Остатках»; адрес остался в старых уведомлениях */
export default async function NeedPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  redirect(withQuery("/warehouse/goods", { q: qp(sp, "q"), category: qp(sp, "category"), show: qp(sp, "show") }, {}));
}
