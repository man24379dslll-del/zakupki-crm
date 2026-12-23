import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { settingsSections } from "@/lib/settings-sections";
import { qp, withQuery, type SP } from "@/components/list";

/** Модуль «Настройки» открывается на первом доступном разделе. Старые ссылки /settings?tab=audit&… ведут в нужный раздел */
export default async function SettingsIndex({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const list = settingsSections(await requireUser());
  if (!list.length) redirect("/no-access");
  const s = list.find((x) => x.key === qp(sp, "tab"));
  redirect(s ? withQuery(`/settings/${s.key}`, sp, { tab: null }) : `/settings/${list[0].key}`);
}
