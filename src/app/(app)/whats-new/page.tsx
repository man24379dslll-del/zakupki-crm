import { requireUser } from "@/lib/auth";
import { releasesFor } from "@/lib/changelog";
import { fmtDate } from "@/lib/format";
import { MODULE_LABEL, moduleOf, withModule } from "@/lib/modules";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Что нового" };

export default async function WhatsNew({ searchParams }: { searchParams: Promise<{ module?: string }> }) {
  const list = releasesFor(await requireUser("anyRole"));
  const module = moduleOf("/whats-new", (await searchParams).module);
  return (
    <>
      <PageHeader title="Что нового" subtitle="Обновления ваших модулей, новые сверху" back={{ href: withModule("/notifications", module), label: "Уведомления" }} />
      {list.length === 0 ? (
        <Card><Empty>Обновлений пока не было</Empty></Card>
      ) : (
        <div className="space-y-4">
          {list.map((r) => (
            <Card key={r.version} title={<span id={`v-${r.version}`} className="scroll-mt-20">{r.module !== "purchases" && <><Badge tone="blue">{MODULE_LABEL[r.module]}</Badge>{" "}</>}{r.title[0].toUpperCase() + r.title.slice(1)} · <span className="font-normal text-slate-500">{fmtDate(r.date)}</span></span>}>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                {r.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
