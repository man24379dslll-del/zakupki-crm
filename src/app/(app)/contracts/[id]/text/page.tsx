import { requireUser } from "@/lib/auth";
import { maskParties } from "@/lib/contract-text";
import { docTitle } from "@/lib/contracts";
import { assertContractAccess } from "@/lib/services/contracts";
import { docWithRoot, partyNames, wordTexts } from "@/lib/services/contract-approval";
import { Alert, Card, Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Текст без названий и ФИО" };

/** Как договор будет выглядеть для внешней проверки: стороны скрыты. Никуда не отправляется */
export default async function MaskedText({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requireUser();
  let c;
  try {
    c = await assertContractAccess(u, id);
  } catch (e) {
    return <Alert tone="red">{(e as Error).message}</Alert>;
  }
  const { root, doc } = await docWithRoot(id);
  const [names, texts] = await Promise.all([partyNames(root), wordTexts(doc.fileIds)]);
  return (
    <>
      <PageHeader title="Текст без названий и ФИО" subtitle={docTitle(doc)} back={{ href: `/contracts/${c.rootId}`, label: "Договор" }} />
      <div className="mb-4"><Alert>Программа никуда этот текст не отправляет. Так договор будет выглядеть для проверки ИИ, если вы её подключите. Просмотрите его: замена автоматическая и может что-то пропустить.</Alert></div>
      <div className="space-y-4">
        {texts.length === 0 && <Card><Empty>Нет файла Word (.docx): показать текст скана или PDF программа не может.</Empty></Card>}
        {texts.map((t) => (
          <Card key={t.id} title={t.name}>
            {t.text ? <div className="whitespace-pre-wrap text-sm text-slate-700">{maskParties(t.text, names)}</div> : <Empty>Файл не прочитан: возможно, он повреждён.</Empty>}
          </Card>
        ))}
      </div>
    </>
  );
}
