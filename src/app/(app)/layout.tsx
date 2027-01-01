import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireUser } from "@/lib/auth";
import { can, canReviewGoods, isWarehouseRole, PERMS, seesAllContracts, seesFin, type SessionUser } from "@/lib/permissions";
import { logoutAction } from "@/app/actions/common";
import { MobileNavToggle } from "@/components/client";
import { InModule, ModuleLink, ModuleSwitcher, NavLinks, OnPage, type NavItem } from "./nav";
import type { ModuleKey } from "@/lib/modules";
import { ensureTaskReminders } from "@/lib/services/reminders";
import { ensureContractReminders } from "@/lib/services/contracts";
import { ensureCountReminders } from "@/lib/services/counts";
import { deskScope } from "@/lib/services/fin-access";
import { orderScope, ORDER_STATS, OVERDUE_SQL } from "@/lib/services/orders";
import { addDays, ROLE_LABEL, today } from "@/lib/format";
import { settingsSections } from "@/lib/settings-sections";
import { RETURN_DAYS } from "@/lib/warehouse/returns";
import { btnClass } from "@/components/ui";
import { Garland, NewYearBanner, SantaHat, Snow, SnowToggle } from "@/components/new-year";
import { isNewYear, newYearGreeting } from "@/lib/season";

async function counters(u: SessionUser) {
  const d = today();
  const res = await db.execute(sql`
    WITH ${ORDER_STATS}
    SELECT
      (SELECT COUNT(*) FROM purchase_orders o LEFT JOIN order_stats os ON os.order_id = o.id WHERE o.deleted_at IS NULL AND ${orderScope(u)} AND ${OVERDUE_SQL(d)})::int AS overdue,
      -- мои задачи в работе + сданные мне на согласование
      (SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL AND ((assignee_id = ${u.id} AND status IN ('NEW','IN_PROGRESS','WAITING')) OR (creator_id = ${u.id} AND assignee_id <> ${u.id} AND status = 'REVIEW')))::int AS tasks,
      (SELECT COUNT(*) FROM notifications WHERE user_id = ${u.id} AND read_at IS NULL)::int AS notif,
      (SELECT COUNT(*) FROM wh_returns WHERE ${can(u, PERMS.whReturns)} AND deleted_at IS NULL AND processed_on IS NULL AND received_on < ${addDays(d, -RETURN_DAYS)}::date)::int AS returns,
      (SELECT COUNT(*) FROM stock_products WHERE ${canReviewGoods(u)} AND is_new)::int AS new_goods,
      -- «Фин СРМ»: руководителю — заявки на согласовании, остальным — деньги в пути к их кассам
      (SELECT COUNT(*) FROM fin_requests WHERE ${can(u, PERMS.finManage) && seesFin(u)} AND status = 'REVIEW')::int AS fin_review,
      (SELECT COUNT(*) FROM fin_transfers t WHERE ${can(u, PERMS.finWork) && seesFin(u)} AND t.status = 'PATH' AND ${deskScope(u, sql`t.to_id`, true)})::int AS fin_path`);
  return res.rows[0] as { overdue: number; tasks: number; notif: number; returns: number; new_goods: number; fin_review: number; fin_path: number };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await requireUser("anyRole");
  // роли склада: ни закупок, ни общего поиска
  const onlyWarehouse = isWarehouseRole(u.role);
  await Promise.all([ensureTaskReminders(u.id), ensureContractReminders(), ensureCountReminders()]);
  const c = await counters(u);

  const items: NavItem[] = [
    { href: "/", label: "Главная", icon: "home" },
    { href: "/orders", label: "Заказы", icon: "orders" },
    { href: "/deliveries", label: "Поставки", icon: "truck", badge: c.overdue, badgeTone: "red" },
    { href: "/suppliers", label: "Поставщики", icon: "building" },
    { href: "/products", label: "Товары", icon: "box" },
    { href: "/payments", label: "Оплаты", icon: "wallet" },
    { href: "/tasks", label: "Задачи", icon: "check", badge: c.tasks },
  ];
  // договоры: закупщик видит своих поставщиков, остальным — по праву
  if (seesAllContracts(u) || can(u, PERMS.suppliersEdit)) items.splice(4, 0, { href: "/contracts", label: "Договоры", icon: "contract" });
  if (can(u, PERMS.statsViewAll)) items.push({ href: "/analytics", label: "Аналитика", icon: "chart" });
  items.push({ href: "/help", label: "Инструкция", icon: "book" });

  const modules: ModuleKey[] = onlyWarehouse ? [] : ["purchases"];
  const stockView = can(u, PERMS.stockView);
  const stockCount = can(u, PERMS.stockEdit);
  if ((stockView || stockCount) && !onlyWarehouse) modules.push("stock");
  // склад Балашихи: сотрудники и зарплата; суммы — отдельным правом
  const whItems: NavItem[] = [];
  if (can(u, PERMS.whGoods))
    whItems.push(
      { href: "/warehouse/goods", label: "Остатки", icon: "boxes" },
      { href: "/warehouse/goods/transfers", label: "Перемещения", icon: "truck" },
      { href: "/warehouse/goods/count", label: "Пересчёт", icon: "count" },
      { href: "/warehouse/goods/list", label: "Список товаров", icon: "box" },
      { href: "/warehouse/goods/setup", label: "Настройка", icon: "sliders" },
    );
  if (can(u, PERMS.whReturns)) whItems.push({ href: "/warehouse/returns", label: "Возвраты", icon: "returns", badge: c.returns, badgeTone: "red" });
  if (can(u, PERMS.whStaff))
    whItems.push(
      { href: "/warehouse/timesheet", label: "Табель", icon: "clock" },
      { href: "/warehouse/output", label: "Выработка", icon: "output" },
      { href: "/warehouse/complaints", label: "Жалобы", icon: "complaint" },
      { href: "/warehouse/schedule", label: "График", icon: "schedule" },
    );
  if (can(u, PERMS.whPlan)) whItems.push({ href: "/warehouse/plan", label: "План", icon: "plan" });
  if (can(u, PERMS.whPay)) whItems.push({ href: "/warehouse/pay", label: "Зарплата", icon: "pay" }, { href: "/warehouse/tariffs", label: "Тарифы", icon: "tariff" });
  if (can(u, PERMS.whStaff)) whItems.push({ href: "/warehouse/staff", label: "Сотрудники", icon: "staff" });
  if (whItems.length) {
    modules.push("warehouse");
    whItems.push({ href: "/warehouse/help", label: "Инструкция", icon: "book" });
  }
  // «Фин СРМ»: кассы городов; какие кассы видны — решает deskScope
  const finItems: NavItem[] = [];
  if (seesFin(u)) {
    modules.push("fin");
    finItems.push(
      { href: "/fin", label: "Кассы", icon: "fin" },
      { href: "/fin/requests", label: "Заявки", icon: "orders", badge: c.fin_review, badgeTone: "red" },
      { href: "/fin/transfers", label: "Переводы", icon: "moves", badge: c.fin_path, badgeTone: "red" },
      { href: "/fin/handover", label: "Деньги по заказам", icon: "handover" },
    );
    if (can(u, PERMS.finManage)) finItems.push({ href: "/fin/setup", label: "Настройка", icon: "sliders" });
    finItems.push({ href: "/fin/help", label: "Инструкция", icon: "book" });
  }
  // пользователи — отдельный модуль: открываются из любого модуля, без переключения
  if (can(u, PERMS.usersManage) && !onlyWarehouse) modules.push("users");
  // настройки, журнал и удалённые — общие для всех модулей
  const settingsItems: NavItem[] = settingsSections(u).map((s) => ({ href: `/settings/${s.key}`, label: s.label, icon: s.icon }));
  if (settingsItems.length && !onlyWarehouse) modules.push("settings");
  const userItems: NavItem[] = [{ href: "/users", label: "Пользователи", icon: "users" }];
  const stockItems: NavItem[] = stockView
    ? [
        { href: "/stock", label: "Остатки", icon: "boxes" },
        { href: "/stock/requests", label: "Заявки", icon: "send" },
        { href: "/stock/products", label: "Товары и коробки", icon: "box" },
        { href: "/stock/new", label: "Новые товары", icon: "new", badge: c.new_goods, badgeTone: "red" },
        { href: "/stock/norms", label: "Нормы и склады", icon: "sliders" },
      ]
    : [];
  // накладные и получатели — с паспортными данными, поэтому не для права «только смотреть»
  if (can(u, PERMS.stockEdit)) stockItems.splice(2, 0, { href: "/stock/invoices", label: "Накладные", icon: "file" }, { href: "/stock/contacts", label: "Кому и от кого", icon: "contact" });
  if (stockCount) stockItems.splice(stockView ? stockItems.length - 3 : 0, 0, { href: "/stock/counts", label: "Инвентаризация", icon: "count" });
  if (can(u, PERMS.stockEdit)) stockItems.splice(stockItems.findIndex((i) => i.href === "/stock/counts") + 1, 0, { href: "/stock/writeoffs", label: "Акты списания", icon: "writeoff" });
  stockItems.push({ href: "/stock/help", label: "Инструкция", icon: "book" });
  const rail = modules.length > 1;

  const ny = isNewYear(today());
  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">
          З{ny && <SantaHat className="-right-2.5 -top-3.5 w-8 rotate-12" />}
        </div>
        <div className="text-sm font-semibold">CRM закупок</div>
      </div>
      <ModuleSwitcher allowed={modules} inMenu />
      {onlyWarehouse ? (
        <NavLinks items={whItems} />
      ) : (
        <>
          <InModule module="purchases">
            <NavLinks items={items} />
          </InModule>
          <InModule module="stock">
            <NavLinks items={stockItems} />
          </InModule>
          <InModule module="warehouse">
            <NavLinks items={whItems} />
          </InModule>
          <InModule module="fin">
            <NavLinks items={finItems} />
          </InModule>
          <InModule module="users">
            <NavLinks items={userItems} />
          </InModule>
          <InModule module="settings">
            <NavLinks items={settingsItems} />
          </InModule>
        </>
      )}
      <div className="mt-auto border-t border-slate-100 p-3">
        <ModuleLink href="/profile" className="block rounded-lg px-2 py-1.5 hover:bg-slate-50">
          <div className="truncate text-sm font-medium text-slate-800">{u.name}</div>
          <div className="text-xs text-slate-500">{ROLE_LABEL[u.role]}</div>
        </ModuleLink>
        <form action={logoutAction}>
          <button className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-sm text-slate-500 hover:bg-slate-50 hover:text-slate-800">Выйти</button>
        </form>
        {ny && <SnowToggle />}
      </div>
    </div>
  );

  const canEdit = can(u, PERMS.ordersEdit);
  return (
    <div className={rail ? "lg:pl-60 lg:pr-16 print:p-0" : "lg:pl-60 print:pl-0"}>
      {ny && <Snow />}
      <aside className="fixed inset-y-0 left-0 hidden w-60 border-r border-slate-200 bg-white lg:block print:hidden">{sidebar}</aside>
      {rail && (
        <aside className="fixed inset-y-0 right-0 z-20 hidden w-16 border-l border-slate-200 bg-white lg:block print:hidden">
          <ModuleSwitcher allowed={modules} />
        </aside>
      )}
      <header className="sticky top-0 z-30 flex items-center print:hidden gap-2 border-b border-slate-200 bg-white/90 px-3 py-2 backdrop-blur sm:px-6">
        <MobileNavToggle>{sidebar}</MobileNavToggle>
        {onlyWarehouse ? <div className="flex-1" /> : <><form action="/search" className="min-w-0 flex-1">
          <input name="q" placeholder="Поиск: № заказа, счёт, поставщик, товар" className="w-full max-w-md rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm focus:border-brand-500 focus:bg-white focus:outline-none" />
        </form>
        <Link href="/calendar" className={btnClass("secondary", "sm")} title="Календарь поставок">
          <CalendarDays size={16} strokeWidth={1.8} className="text-brand-600" />
          <span className="hidden sm:inline">Календарь поставок</span>
        </Link></>}
        {canEdit && !onlyWarehouse && (
          <InModule module="purchases">
          <div className="hidden gap-1.5 md:flex">
            <Link href="/orders/new" className={btnClass("primary", "sm")}>
              + Заказ
            </Link>
            <Link href="/deliveries/new" className={btnClass("secondary", "sm")}>
              + Поставка
            </Link>
            <Link href="/payments/new" className={btnClass("secondary", "sm")}>
              + Оплата
            </Link>
          </div>
          </InModule>
        )}
        <ModuleLink href="/notifications" className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100" aria-label="Уведомления">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
          {c.notif > 0 && <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-rose-500 px-1 text-center text-[10px] font-semibold leading-4 text-white">{c.notif}</span>}
        </ModuleLink>
      </header>
      {ny && <Garland />}
      <main className={`mx-auto max-w-[1400px] px-3 py-5 sm:px-6 print:max-w-none print:p-0 ${rail ? "lg:px-3 2xl:px-6" : ""}`}>
        {/* открытка — на первой странице каждого модуля; в «Закупках» она на главной, под приветствием */}
        {ny &&
          ([["stock", stockItems], ["warehouse", whItems], ["fin", finItems], ["users", userItems], ["settings", settingsItems]] as const).map(([m, list]) => (
            <OnPage key={m} href={list[0]?.href}>
              <NewYearBanner {...newYearGreeting(today(), m)} />
            </OnPage>
          ))}
        {children}
      </main>
    </div>
  );
}
