/**
 * Права доступа. Роль даёт набор прав по умолчанию; руководитель может выдать сотруднику дополнительные права.
 * Все проверки выполняются на сервере (requirePerm / scope-фильтры в запросах).
 */
export const PERMS = {
  ordersViewAll: "orders.viewAll", // видеть заказы всех закупщиков
  ordersEdit: "orders.edit", // создавать и менять заказы, поставки, оплаты
  ordersCancel: "orders.cancel",
  overDeliveryApprove: "orders.overDeliveryApprove", // подтверждать превышение количества
  ordersTransfer: "orders.transferLegal", // переносить заказы между нашими юрлицами и подтверждать запросы закупщиков
  deliveriesEdit: "deliveries.edit", // исправлять уже принятые поставки
  suppliersEdit: "suppliers.edit",
  contractsViewAll: "contracts.viewAll", // договоры всех поставщиков; без него — только своих (supplier_buyers)
  contractsApprove: "contracts.approve", // согласовывать договоры и менять правила проверки; видит договоры всех поставщиков
  productsEdit: "products.edit",
  productsMerge: "products.merge",
  tasksAssign: "tasks.assign", // ставить задачи другим
  tasksViewAll: "tasks.viewAll",
  statsViewAll: "stats.viewAll", // аналитика по всему отделу и чужие показатели
  usersManage: "users.manage",
  auditView: "audit.view",
  importRun: "import.run",
  deleteRecords: "records.delete",
  settingsEdit: "settings.edit",
  stockView: "stock.view", // модуль «Остатки»: смотреть остатки и заявки
  stockEdit: "stock.edit", // модуль «Остатки»: менять нормы и склады, накладные с данными получателей, назначать и утверждать инвентаризации
  whGoods: "warehouse.goods",
  whReturns: "warehouse.returns", // модуль «Склады»: возвраты посылок
  whStaff: "warehouse.staff", // модуль «Склады»: сотрудники, табель, выработка, жалобы, график — без сумм
  whPay: "warehouse.pay", // модуль «Склады»: зарплата, авансы и тарифы
  whPlan: "warehouse.plan", // модуль «Склады»: план на смену
  finWork: "fin.work", // «Фин СРМ»: вести назначенные кассы
  finAll: "fin.all", // «Фин СРМ»: видеть все кассы, без изменений
  finManage: "fin.manage", // «Фин СРМ»: все кассы, согласование, настройка
} as const;

export type Perm = (typeof PERMS)[keyof typeof PERMS];

export const PERM_LABELS: Record<Perm, string> = {
  "orders.viewAll": "Видеть заказы всех закупщиков",
  "orders.edit": "Создавать и изменять заказы, поставки, оплаты",
  "orders.cancel": "Отменять заказы",
  "orders.overDeliveryApprove": "Подтверждать поставку сверх заказа",
  "orders.transferLegal": "Подтверждать перенос заказов между юрлицами",
  "deliveries.edit": "Исправлять принятые поставки",
  "suppliers.edit": "Изменять поставщиков и договоры",
  "contracts.viewAll": "Видеть договоры всех поставщиков",
  "contracts.approve": "Согласовывать договоры (видит договоры всех поставщиков)",
  "products.edit": "Изменять товары",
  "products.merge": "Объединять дубли товаров",
  "tasks.assign": "Ставить задачи сотрудникам",
  "tasks.viewAll": "Видеть все задачи",
  "stats.viewAll": "Видеть аналитику всего отдела",
  "users.manage": "Управлять пользователями",
  "audit.view": "Смотреть журнал действий",
  "import.run": "Импортировать Excel",
  "records.delete": "Удалять записи",
  "settings.edit": "Менять настройки",
  "stock.view": "Модуль «Остатки»: смотреть остатки и заявки",
  "stock.edit": "Модуль «Остатки»: менять нормы, делать накладные, назначать и утверждать инвентаризации и акты списания",
  "warehouse.goods": "Модуль «Склады»: остатки товара, движение за день, перемещения, пересчёт",
  "warehouse.returns": "Модуль «Склады»: возвраты посылок по ИП",
  "warehouse.staff": "Модуль «Склады»: сотрудники, табель, выработка, жалобы, график (без сумм)",
  "warehouse.pay": "Модуль «Склады»: видеть и считать зарплату, вносить авансы, менять тарифы",
  "warehouse.plan": "Модуль «Склады»: видеть и менять план",
  "fin.work": "Модуль «Фин СРМ»: вести свою кассу — заявки, переводы, приём денег по заказам",
  "fin.all": "Модуль «Фин СРМ»: видеть все кассы (только смотреть)",
  "fin.manage": "Модуль «Фин СРМ»: согласовывать заявки, настраивать кассы (видит все кассы)",
};

const ALL = Object.values(PERMS) as Perm[];
/** Модули «Остатки», «Склады» и «Фин СРМ» пока тестовые: руководителю — только по галочке. Из ролей «Склады» есть лишь у начальника склада, «Фин СРМ» — у роли «Фин СРМ» */
const BY_HAND: Perm[] = [PERMS.stockView, PERMS.stockEdit, PERMS.whGoods, PERMS.whReturns, PERMS.whStaff, PERMS.whPay, PERMS.whPlan, PERMS.finWork, PERMS.finAll, PERMS.finManage];

export type Role = "ADMIN" | "BUYER" | "VIEWER" | "WAREHOUSE" | "WAREHOUSE_HEAD" | "FIN";
/** Роли одного модуля: видят только его, остальное закрывает requireUser() */
const ROLE_MODULE: Partial<Record<Role, "warehouse" | "fin">> = { WAREHOUSE: "warehouse", WAREHOUSE_HEAD: "warehouse", FIN: "fin" };
export const onlyModule = (r: Role) => ROLE_MODULE[r] ?? null;
export const isWarehouseRole = (r: Role) => onlyModule(r) === "warehouse";

export const ROLE_DEFAULTS: Record<Role, { name: string; perms: Perm[] }> = {
  ADMIN: { name: "Администратор / Руководитель", perms: ALL.filter((p) => !BY_HAND.includes(p)) },
  BUYER: { name: "Закупщик", perms: [PERMS.ordersEdit, PERMS.suppliersEdit, PERMS.productsEdit] },
  VIEWER: { name: "Наблюдатель", perms: [] },
  // в модуле «Склады» — только то, что отмечено галочками
  WAREHOUSE: { name: "Склад", perms: [] },
  // весь склад, кроме сумм: зарплата — отдельной галочкой
  WAREHOUSE_HEAD: { name: "Начальник склада", perms: [PERMS.whGoods, PERMS.whReturns, PERMS.whStaff, PERMS.whPlan] },
  // своя касса; видеть все и согласовывать — галочкой
  FIN: { name: "Фин СРМ", perms: [PERMS.finWork] },
};

/** Права, которые руководитель может выдать закупщику/наблюдателю дополнительно */
export const GRANTABLE: Perm[] = [PERMS.ordersViewAll, PERMS.contractsViewAll, PERMS.contractsApprove, PERMS.statsViewAll, PERMS.tasksViewAll, PERMS.tasksAssign, PERMS.ordersCancel, PERMS.productsMerge, PERMS.auditView, PERMS.stockView, PERMS.stockEdit, PERMS.whGoods, PERMS.whReturns, PERMS.whStaff, PERMS.whPay, PERMS.whPlan, PERMS.finWork, PERMS.finAll, PERMS.finManage];

export interface SessionUser {
  id: string;
  name: string;
  login: string;
  role: Role;
  perms: Set<string>;
}

export function can(u: SessionUser | null | undefined, p: Perm): boolean {
  return !!u && u.perms.has(p);
}

/** Договоры всех поставщиков: согласующий тоже должен их видеть */
export const seesAllContracts = (u: SessionUser) => can(u, PERMS.contractsViewAll) || can(u, PERMS.contractsApprove);

/** «Фин СРМ»: кому открыт модуль и кому видны все кассы. Ролям склада модуль закрыт */
export const FIN_PERMS: Perm[] = [PERMS.finWork, PERMS.finAll, PERMS.finManage];
export const seesFin = (u: SessionUser) => !isWarehouseRole(u.role) && FIN_PERMS.some((p) => can(u, p));
export const seesAllFin = (u: SessionUser) => !isWarehouseRole(u.role) && (can(u, PERMS.finAll) || can(u, PERMS.finManage));

/** Права, которые могут быть у роли. Роли «Фин СРМ» чужие модули не открыть и галочкой */
export const permsFor = (role: Role, perms: Iterable<string>) => (role === "FIN" ? [...perms].filter((p) => (FIN_PERMS as string[]).includes(p)) : [...perms]);

/** Новые товары из СРМ подтверждает руководитель, которому выдан модуль «Остатки» */
export const canReviewGoods = (u: { role: string; perms: Set<string> }) => u.role === "ADMIN" && u.perms.has(PERMS.stockEdit);

/** Итоговые права сотрудника: права роли без снятых + выданные дополнительно */
export function effectivePerms(rolePerms: string[], extra: string[] = [], revoked: string[] = []): Set<string> {
  return new Set([...rolePerms.filter((p) => !revoked.includes(p)), ...extra]);
}

/** Из отмеченных галочек: что выдано сверх роли и что у роли снято */
export function permDelta(rolePerms: string[], checked: string[]) {
  const all = new Set<string>(ALL);
  const on = checked.filter((p) => all.has(p));
  return { extra: on.filter((p) => !rolePerms.includes(p)), revoked: rolePerms.filter((p) => !on.includes(p)) };
}

/** Группы прав для экрана «Пользователи» */
export const PERM_GROUPS: { title: string; perms: Perm[] }[] = [
  { title: "Заказы, поставки, оплаты", perms: [PERMS.ordersEdit, PERMS.ordersViewAll, PERMS.ordersCancel, PERMS.overDeliveryApprove, PERMS.deliveriesEdit, PERMS.ordersTransfer] },
  { title: "Справочники", perms: [PERMS.suppliersEdit, PERMS.contractsViewAll, PERMS.contractsApprove, PERMS.productsEdit, PERMS.productsMerge] },
  { title: "Задачи и аналитика", perms: [PERMS.tasksAssign, PERMS.tasksViewAll, PERMS.statsViewAll] },
  { title: "Модуль «Остатки» (тест)", perms: [PERMS.stockView, PERMS.stockEdit] },
  { title: "Модуль «Склады» (тест)", perms: [PERMS.whGoods, PERMS.whReturns, PERMS.whStaff, PERMS.whPay, PERMS.whPlan] },
  { title: "Модуль «Фин СРМ» (тест)", perms: FIN_PERMS },
  { title: "Управление", perms: [PERMS.usersManage, PERMS.auditView, PERMS.importRun, PERMS.deleteRecords, PERMS.settingsEdit] },
];
