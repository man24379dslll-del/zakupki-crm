import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { isEmail } from "@/lib/mail-text";
import { mailConfig } from "@/lib/services/mail";
import { isWarehouseRole, PERM_LABELS, type Perm } from "@/lib/permissions";
import { ROLE_LABEL } from "@/lib/format";
import { changePasswordAction, saveMailPrefAction } from "@/app/actions/common";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Card, Field, Input, PageHeader } from "@/components/ui";

export const metadata = { title: "Профиль" };

export default async function Profile({ searchParams }: { searchParams: Promise<{ first?: string }> }) {
  const u = await requireUser("anyRole");
  const { first } = await searchParams;
  const [me] = await db.select({ email: schema.users.email, off: schema.users.emailOff }).from(schema.users).where(eq(schema.users.id, u.id));
  return (
    <>
      <PageHeader title={u.name} subtitle={`${ROLE_LABEL[u.role]} · логин ${u.login}`} />
      {first && <div className="mb-4"><Alert>Вы вошли с временным паролем — задайте свой.</Alert></div>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Смена пароля">
          <ActionForm action={changePasswordAction} resetOnOk className="space-y-3">
            <Field label="Текущий пароль"><Input type="password" name="current" required autoComplete="current-password" /></Field>
            <Field label="Новый пароль" hint="Не короче 8 символов"><Input type="password" name="next" required minLength={8} autoComplete="new-password" /></Field>
            <SubmitButton>Сменить пароль</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Письма на почту">
          {isEmail(me.email?.trim()) ? (
            <ActionForm action={saveMailPrefAction} className="space-y-3">
              <p className="text-sm text-slate-600">Адрес: <b className="font-medium text-slate-800">{me.email}</b>. Сменить его может руководитель.</p>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="mailOn" defaultChecked={!me.off} className="mt-0.5" />
                <span>
                  Присылать письма
                  <span className="mt-0.5 block text-xs text-slate-500">Важное сразу, комментарии одним письмом через 15 минут, если вы их не прочитали, и задачи на сегодня в 9:00 по рабочим дням. О новых задачах письма приходят всегда.</span>
                </span>
              </label>
              <SubmitButton>Сохранить</SubmitButton>
              {!mailConfig() && <p className="text-xs text-slate-500">Отправка писем ещё не подключена, пока уведомления приходят только в программе.</p>}
            </ActionForm>
          ) : (
            <p className="text-sm text-slate-600">У вас не указана почта. Чтобы получать письма о задачах, попросите руководителя добавить Email в разделе «Пользователи».</p>
          )}
        </Card>
        <Card title="Мои права">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {[...u.perms].map((p) => <li key={p}>{PERM_LABELS[p as Perm] ?? p}</li>)}
            {u.perms.size === 0 && !isWarehouseRole(u.role) && <li>Просмотр своих данных и справочников</li>}
          </ul>
        </Card>
      </div>
    </>
  );
}
