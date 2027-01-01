/**
 * Схема БД CRM закупок (PostgreSQL, Drizzle ORM).
 * Деньги — numeric(16,2), цены — numeric(16,4), количества — numeric(16,3).
 * Важные сущности удаляются мягко (deleted_at); физическое удаление — только администратором.
 */
import { relations, sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const qty = (n: string) => numeric(n, { precision: 16, scale: 3 });
const money = (n: string) => numeric(n, { precision: 16, scale: 2 });
const priceCol = (n: string) => numeric(n, { precision: 16, scale: 4 });

// ---------- enums ----------
export const roleCode = pgEnum("role_code", ["ADMIN", "BUYER", "VIEWER", "WAREHOUSE", "WAREHOUSE_HEAD", "FIN"]);
export const supplierStatus = pgEnum("supplier_status", ["NEGOTIATION", "ACTIVE", "PAUSED", "STOPPED"]);
export const orderStatus = pgEnum("order_status", ["DRAFT", "SENT", "CONFIRMED", "AWAITING", "PARTIAL", "DELIVERED", "CANCELLED"]);
export const paymentType = pgEnum("payment_type", ["ADVANCE", "PARTIAL", "FULL"]);
export const paymentMethod = pgEnum("payment_method", ["BANK", "CASH"]);
/// как платим по заказу: безнал, наличные или комплексно (часть нал, часть безнал)
export const orderPayMethod = pgEnum("order_pay_method", ["BANK", "CASH", "MIXED"]);
export const taskPriority = pgEnum("task_priority", ["LOW", "NORMAL", "HIGH", "URGENT"]);
/// REVIEW — исполнитель сдал задачу, ждёт согласования постановщика
export const taskStatus = pgEnum("task_status", ["NEW", "IN_PROGRESS", "WAITING", "REVIEW", "DONE", "CANCELLED"]);

// ---------- пользователи и доступ ----------
export const roles = pgTable("roles", {
  id: id(),
  code: roleCode("code").notNull().unique(),
  name: text("name").notNull(),
  permissions: text("permissions").array().notNull().default(sql`'{}'::text[]`),
});

export const users = pgTable("users", {
  id: id(),
  login: text("login").notNull().unique(),
  email: text("email"),
  name: text("name").notNull(),
  phone: text("phone"),
  position: text("position"),
  passwordHash: text("password_hash").notNull(),
  roleId: uuid("role_id").notNull().references(() => roles.id),
  /// дополнительные права, выданные руководителем (orders.viewAll, stats.viewAll …)
  extraPermissions: text("extra_permissions").array().notNull().default(sql`'{}'::text[]`),
  /// права роли, которые у этого сотрудника сняты (можно ограничить и руководителя)
  revokedPermissions: text("revoked_permissions").array().notNull().default(sql`'{}'::text[]`),
  isActive: boolean("is_active").notNull().default(true),
  /// удалён из списка сотрудников (только заблокированный); имя остаётся в заказах и истории, восстановление — Настройки → Удалённые
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  /// сотрудник отключил письма у себя в профиле (о новых задачах приходят всё равно)
  emailOff: boolean("email_off").notNull().default(false),
  createdAt: created(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(), // sha256 токена
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: created(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

// ---------- справочники ----------
export const legalEntities = pgTable("legal_entities", {
  id: id(),
  name: text("name").notNull(),
  /// как юрлицо называют в отделе («Добрынин»); в списках показывается оно, полное — в подсказке
  shortName: text("short_name"),
  key: text("key").notNull().unique(),
  inn: text("inn"),
  isActive: boolean("is_active").notNull().default(true),
});

export const directions = pgTable("directions", {
  id: id(),
  name: text("name").notNull(),
  key: text("key").notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
});

export const suppliers = pgTable("suppliers", {
  id: id(),
  name: text("name").notNull(),
  key: text("key").notNull().unique(),
  legalName: text("legal_name"),
  inn: text("inn"),
  contactPerson: text("contact_person"),
  phone: text("phone"),
  email: text("email"),
  address: text("address"),
  bankDetails: text("bank_details"),
  activity: text("activity"),
  comment: text("comment"),
  status: supplierStatus("status").notNull().default("ACTIVE"),
  startedAt: date("started_at"),
  createdAt: created(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const supplierBuyers = pgTable(
  "supplier_buyers",
  {
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    isPrimary: boolean("is_primary").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.supplierId, t.userId] })],
);

/// Договоры с поставщиком и допсоглашения к ним (parent_id). Действуют условия последнего документа, прежние остаются в истории.
/// Расчёты — src/lib/contracts.ts. Файлы — documents с entity_type = 'contract'
export const supplierContracts = pgTable(
  "supplier_contracts",
  {
    id: id(),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "cascade" }),
    /// основной договор, если это допсоглашение
    parentId: uuid("parent_id").references((): AnyPgColumn => supplierContracts.id, { onDelete: "set null" }),
    /// наше юрлицо по договору; у допсоглашения пусто — берётся у основного
    legalEntityId: uuid("legal_entity_id").references(() => legalEntities.id),
    number: text("number"),
    date: date("date"),
    /// null = бессрочный
    validUntil: date("valid_until"),
    /// допсоглашение не меняет срок договора (valid_until не учитывается)
    keepsTerm: boolean("keeps_term").notNull().default(false),
    note: text("note"),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /// когда напомнили об окончании — до появления contract_notices; новые напоминания пишутся туда
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    /// проект: ещё не подписан. Проект допсоглашения не меняет действующие условия договора
    isDraft: boolean("is_draft").notNull().default(false),
    /// когда подписан — отмечается кнопкой «Подписан»; у внесённых сразу подписанными пусто
    signedOn: date("signed_on"),
    signedById: uuid("signed_by_id").references(() => users.id),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("contracts_supplier_idx").on(t.supplierId), index("contracts_parent_idx").on(t.parentId)],
);

/// Условия из договора или допсоглашения: товар, цена, аванс. График — contract_weeks
export const contractStages = pgTable(
  "contract_stages",
  {
    id: id(),
    contractId: uuid("contract_id").notNull().references(() => supplierContracts.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull().references(() => products.id),
    /// null = цена не указана
    price: priceCol("price"),
    advancePercent: numeric("advance_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    advanceDue: date("advance_due"),
    /// остаток платится в первый рабочий день недели поставки; отсрочка — через столько дней после её начала
    restDays: integer("rest_days").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("contract_stages_contract_idx").on(t.contractId), index("contract_stages_product_idx").on(t.productId)],
);

export const contractWeeks = pgTable(
  "contract_weeks",
  {
    stageId: uuid("stage_id").notNull().references(() => contractStages.id, { onDelete: "cascade" }),
    /// первое число месяца, к которому объём отнесён в договоре
    month: date("month").notNull(),
    /// номер недели месяца; первая — та, на которую приходится 1-е число
    week: integer("week").notNull(),
    startDate: date("start_date").notNull(),
    /// 0 — допсоглашение отменило объём
    qty: qty("qty").notNull(),
  },
  (t) => [primaryKey({ columns: [t.stageId, t.month, t.week] })],
);

/// Важные даты договора: «до 30.03 согласовать график на второе полугодие»
export const contractDates = pgTable(
  "contract_dates",
  {
    id: id(),
    contractId: uuid("contract_id").notNull().references(() => supplierContracts.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    text: text("text").notNull(),
  },
  (t) => [index("contract_dates_contract_idx").on(t.contractId)],
);

/// Отправленные напоминания: каждое — один раз
export const contractNotices = pgTable(
  "contract_notices",
  {
    contractId: uuid("contract_id").notNull().references(() => supplierContracts.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.contractId, t.key] })],
);

/// Отправка договора на согласование. Согласуется именно то, что было в этот момент: условия (terms_hash) и файлы
export const contractApprovals = pgTable(
  "contract_approvals",
  {
    id: id(),
    contractId: uuid("contract_id").notNull().references(() => supplierContracts.id, { onDelete: "cascade" }),
    /// PENDING | APPROVED | RETURNED | WITHDRAWN
    status: text("status").notNull().default("PENDING"),
    submittedById: uuid("submitted_by_id").notNull().references(() => users.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    comment: text("comment"),
    termsHash: text("terms_hash").notNull(),
    files: jsonb("files").$type<{ id: string; name: string }[]>().notNull(),
    /// замечания проверки на момент отправки — их и видел согласующий
    findings: jsonb("findings").$type<{ key: string; level: "bad" | "warn"; title: string; detail: string }[]>().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("contract_approvals_contract_idx").on(t.contractId, t.submittedAt),
    uniqueIndex("contract_approvals_pending_uq").on(t.contractId).where(sql`status = 'PENDING'`),
  ],
);

/// Решение каждого согласующего; маршрут — APPROVAL_ROUTE в lib/contract-approval.ts
export const contractApprovalSteps = pgTable(
  "contract_approval_steps",
  {
    approvalId: uuid("approval_id").notNull().references(() => contractApprovals.id, { onDelete: "cascade" }),
    step: integer("step").notNull(),
    title: text("title").notNull(),
    /// APPROVED | RETURNED
    decision: text("decision").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id),
    comment: text("comment"),
    /// почему принято каждое серьёзное замечание: ключ замечания → текст
    answers: jsonb("answers").$type<Record<string, string>>().notNull().default({}),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.approvalId, t.step] })],
);

export const products = pgTable(
  "products",
  {
    id: id(),
    name: text("name").notNull(),
    key: text("key").notNull(),
    sku: text("sku"),
    category: text("category"),
    unit: text("unit").notNull().default("шт"),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    mergedIntoId: uuid("merged_into_id"),
    createdAt: created(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("products_key_idx").on(t.key)],
);

export const productSuppliers = pgTable(
  "product_suppliers",
  {
    productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id, { onDelete: "cascade" }),
    isMain: boolean("is_main").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.productId, t.supplierId] })],
);

// ---------- импорт ----------
export const importBatches = pgTable("import_batches", {
  id: id(),
  fileName: text("file_name").notNull(),
  createdById: uuid("created_by_id").notNull().references(() => users.id),
  createdAt: created(),
  status: text("status").notNull(), // preview | done | failed | rolled_back
  settings: jsonb("settings"),
  summary: jsonb("summary"),
});

// ---------- заказы ----------
export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: id(),
    number: serial("number").notNull().unique(),
    orderDate: date("order_date").notNull(),
    buyerId: uuid("buyer_id").references(() => users.id),
    createdById: uuid("created_by_id").references(() => users.id),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    legalEntityId: uuid("legal_entity_id").references(() => legalEntities.id),
    directionId: uuid("direction_id").references(() => directions.id),
    /// основной договор, по которому заказ (не допсоглашение)
    contractId: uuid("contract_id").references(() => supplierContracts.id, { onDelete: "set null" }),
    invoiceNumber: text("invoice_number"),
    invoiceDate: date("invoice_date"),
    plannedDeliveryDate: date("planned_delivery_date"),
    /// способ оплаты; null — не указан
    paymentMethod: orderPayMethod("payment_method"),
    /// для комплексной оплаты: сколько из суммы заказа платим наличными (остальное безнал)
    cashPlanned: money("cash_planned"),
    status: orderStatus("status").notNull().default("DRAFT"),
    comment: text("comment"),
    source: text("source"),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id),
    createdAt: created(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("po_supplier_idx").on(t.supplierId),
    index("po_buyer_idx").on(t.buyerId),
    index("po_status_idx").on(t.status),
    index("po_date_idx").on(t.orderDate),
    index("po_contract_idx").on(t.contractId),
  ],
);

/** Переносы заказов между нашими юрлицами: запросы закупщиков и выполненные переносы (services/transfer.ts) */
export const orderTransfers = pgTable(
  "order_transfers",
  {
    id: id(),
    orderId: uuid("order_id").notNull().references(() => purchaseOrders.id, { onDelete: "cascade" }),
    /// заказ, созданный на новое юрлицо, если перенесена часть
    newOrderId: uuid("new_order_id").references(() => purchaseOrders.id, { onDelete: "set null" }),
    fromLegalId: uuid("from_legal_id").notNull().references(() => legalEntities.id),
    toLegalId: uuid("to_legal_id").notNull().references(() => legalEntities.id),
    /// что выбрано в форме (TransferParams)
    params: jsonb("params").notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull(), // PENDING | DONE | REJECTED | WITHDRAWN
    requestedById: uuid("requested_by_id").notNull().references(() => users.id),
    createdAt: created(),
    decidedById: uuid("decided_by_id").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
  },
  (t) => [
    index("order_transfers_order_idx").on(t.orderId),
    index("order_transfers_new_idx").on(t.newOrderId),
    // по заказу — не больше одного запроса на рассмотрении
    uniqueIndex("order_transfers_pending_idx").on(t.orderId).where(sql`status = 'PENDING'`),
  ],
);

export const purchaseOrderItems = pgTable(
  "purchase_order_items",
  {
    id: id(),
    orderId: uuid("order_id").notNull().references(() => purchaseOrders.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull().references(() => products.id),
    directionId: uuid("direction_id").references(() => directions.id),
    qty: qty("qty").notNull(),
    /// null = цена не указана (не подменяется нулём)
    price: priceCol("price"),
    /// свой срок поставки позиции; null = как у заказа (purchase_orders.planned_delivery_date)
    plannedDeliveryDate: date("planned_delivery_date"),
    /// позиция закрыта: недопоставленный остаток больше не ожидается
    isClosed: boolean("is_closed").notNull().default(false),
    closedNote: text("closed_note"),
    /// превышение количества подтверждено руководителем (или пришло из Excel)
    overDeliveryApproved: boolean("over_delivery_approved").notNull().default(false),
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("poi_order_idx").on(t.orderId), index("poi_product_idx").on(t.productId)],
);

// ---------- поставки ----------
export const deliveries = pgTable(
  "deliveries",
  {
    id: id(),
    orderId: uuid("order_id").notNull().references(() => purchaseOrders.id),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    date: date("date").notNull(),
    /// дата в источнике не указана и подставлена
    dateAssumed: boolean("date_assumed").notNull().default(false),
    waybillNumber: text("waybill_number"),
    comment: text("comment"),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("del_order_idx").on(t.orderId), index("del_date_idx").on(t.date)],
);

export const deliveryItems = pgTable(
  "delivery_items",
  {
    id: id(),
    deliveryId: uuid("delivery_id").notNull().references(() => deliveries.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id").notNull().references(() => purchaseOrderItems.id),
    productId: uuid("product_id").notNull().references(() => products.id),
    qty: qty("qty").notNull(),
    /// фактическая цена за единицу; null = не указана
    price: priceCol("price"),
    /// не учитывать в средних ценах (условное количество «1 комплект»)
    excludeFromPrice: boolean("exclude_from_price").notNull().default(false),
    sourceCell: text("source_cell"),
  },
  (t) => [index("di_product_idx").on(t.productId), index("di_order_item_idx").on(t.orderItemId)],
);

// ---------- оплаты ----------
export const payments = pgTable(
  "payments",
  {
    id: id(),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    /// null = аванс поставщику без привязки к счёту
    orderId: uuid("order_id").references(() => purchaseOrders.id),
    /// аванс по договору (только без заказа: у оплаты заказа договор берётся из заказа)
    contractId: uuid("contract_id").references(() => supplierContracts.id, { onDelete: "set null" }),
    legalEntityId: uuid("legal_entity_id").references(() => legalEntities.id),
    type: paymentType("type").notNull().default("PARTIAL"),
    method: paymentMethod("method").notNull().default("BANK"),
    date: date("date"),
    amount: money("amount").notNull(),
    docNumber: text("doc_number"),
    comment: text("comment"),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("pay_supplier_idx").on(t.supplierId), index("pay_order_idx").on(t.orderId), index("pay_contract_idx").on(t.contractId)],
);

// ---------- задачи ----------
export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    title: text("title").notNull(),
    /// general — обычная задача; purchase — «закупить товар»: выполняется привязкой заказов (task_orders)
    kind: text("kind").notNull().default("general"),
    description: text("description"),
    assigneeId: uuid("assignee_id").notNull().references(() => users.id),
    creatorId: uuid("creator_id").notNull().references(() => users.id),
    createdAt: created(),
    dueDate: timestamp("due_date", { withTimezone: true }),
    priority: taskPriority("priority").notNull().default("NORMAL"),
    status: taskStatus("status").notNull().default("NEW"),
    supplierId: uuid("supplier_id").references(() => suppliers.id),
    orderId: uuid("order_id").references(() => purchaseOrders.id),
    /// когда исполнитель взял в работу (первый раз)
    startedAt: timestamp("started_at", { withTimezone: true }),
    /// когда последний раз отправил на согласование
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("task_assignee_idx").on(t.assigneeId, t.status)],
);

/** Что закупить по задаче «Закупка»: товар, количество, ориентир цены */
export const taskItems = pgTable(
  "task_items",
  {
    id: id(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull().references(() => products.id),
    qty: qty("qty").notNull(),
    targetPrice: priceCol("target_price"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("task_items_task_idx").on(t.taskId)],
);

/** Заказы, которыми исполнитель подтвердил задачу «Закупка» (их может быть несколько) */
export const taskOrders = pgTable(
  "task_orders",
  {
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").notNull().references(() => purchaseOrders.id),
    linkedById: uuid("linked_by_id").references(() => users.id),
    linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.orderId] }), index("task_orders_order_idx").on(t.orderId)],
);

/** Наблюдатели задачи: видят её, пишут в обсуждении, прикладывают файлы; ход задачи не меняют */
export const taskWatchers = pgTable(
  "task_watchers",
  {
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id),
    addedById: uuid("added_by_id").references(() => users.id),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_watchers_user_idx").on(t.userId)],
);

export const taskComments = pgTable("task_comments", {
  id: id(),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").notNull().references(() => users.id),
  text: text("text").notNull(),
  createdAt: created(),
});

// ---------- общее ----------
export const comments = pgTable(
  "comments",
  {
    id: id(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    authorId: uuid("author_id").notNull().references(() => users.id),
    text: text("text").notNull(),
    createdAt: created(),
  },
  (t) => [index("comments_entity_idx").on(t.entityType, t.entityId)],
);

export const documents = pgTable(
  "documents",
  {
    id: id(),
    entityType: text("entity_type").notNull(), // supplier | order | delivery | payment | task
    entityId: uuid("entity_id").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    storagePath: text("storage_path").notNull(),
    uploadedById: uuid("uploaded_by_id").notNull().references(() => users.id),
    createdAt: created(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("docs_entity_idx").on(t.entityType, t.entityId)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    createdAt: created(),
    readAt: timestamp("read_at", { withTimezone: true }),
    /// письмо поставлено в очередь или не нужно (нет почты, письма отключены, уже прочитано)
    mailedAt: timestamp("mailed_at", { withTimezone: true }),
  },
  (t) => [index("notif_user_idx").on(t.userId, t.readAt)],
);

/// Очередь писем сотрудникам; тексты хранятся месяц (src/lib/services/mail.ts)
export const mailOutbox = pgTable(
  "mail_outbox",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /// now — сразу, comments — комментарии пачкой, digest — утренняя сводка, test — проверочное
    kind: text("kind").notNull(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    html: text("html").notNull(),
    text: text("text").notNull(),
    createdAt: created(),
    nextTryAt: timestamp("next_try_at", { withTimezone: true }).notNull().defaultNow(),
    tries: integer("tries").notNull().default(0),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /// больше не пробуем: адрес не принимает или кончились попытки
    failedAt: timestamp("failed_at", { withTimezone: true }),
    error: text("error"),
  },
  (t) => [index("mail_outbox_queue_idx").on(t.nextTryAt).where(sql`sent_at IS NULL AND failed_at IS NULL`)],
);

/// Журнал действий: кто, что, когда, какие поля и значения до/после
export const activityLogs = pgTable(
  "activity_logs",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    summary: text("summary").notNull(),
    /// { поле: [было, стало] }
    changes: jsonb("changes"),
    createdAt: created(),
    ip: text("ip"),
  },
  (t) => [
    index("log_entity_idx").on(t.entityType, t.entityId),
    index("log_user_idx").on(t.userId, t.createdAt),
    index("log_created_idx").on(t.createdAt),
  ],
);

/// План поставок (лист «ПРИБОРЫ»): понедельные количества, не факт
export const supplyPlanEntries = pgTable(
  "supply_plan_entries",
  {
    id: id(),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    productId: uuid("product_id").notNull().references(() => products.id),
    legalEntityId: uuid("legal_entity_id").references(() => legalEntities.id),
    weekStart: date("week_start"),
    qty: qty("qty"),
    status: text("status"),
    note: text("note"),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id),
  },
  (t) => [index("plan_supplier_idx").on(t.supplierId), index("plan_product_idx").on(t.productId)],
);

export const savedViews = pgTable("saved_views", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  page: text("page").notNull(),
  name: text("name").notNull(),
  query: text("query").notNull(),
  createdAt: created(),
});

// ---------- модуль «Остатки» ----------
/// склады из отчёта СРМ: РЦ, ХАБы и обычные; parent_id — какой ХАБ снабжает склад (пусто — напрямую с РЦ)
export const stockWarehouses = pgTable("stock_warehouses", {
  id: id(),
  name: text("name").notNull(),
  shortName: text("short_name").notNull(),
  key: text("key").notNull().unique(),
  kind: text("kind").$type<"RC" | "HUB" | "STORE">().notNull().default("STORE"),
  parentId: uuid("parent_id"),
  /// не участвует в расчёте
  isIgnored: boolean("is_ignored").notNull().default(false),
  /// своя норма в неделях; пусто — общая
  minWeeks: numeric("min_weeks", { precision: 6, scale: 1 }),
  targetWeeks: numeric("target_weeks", { precision: 6, scale: 1 }),
  createdAt: created(),
});

/// товары из отчёта СРМ; product_id — тот же товар в модуле «Закупки»
export const stockProducts = pgTable("stock_products", {
  id: id(),
  name: text("name").notNull(),
  key: text("key").notNull().unique(),
  boxQty: integer("box_qty"),
  /// срок годности для накладной, как печатается: «24 мес.»
  shelfLife: text("shelf_life"),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  /// остатки не ведутся (газеты, купоны): в расчёте не участвует
  isIgnored: boolean("is_ignored").notNull().default(false),
  minWeeks: numeric("min_weeks", { precision: 6, scale: 1 }),
  targetWeeks: numeric("target_weeks", { precision: 6, scale: 1 }),
  /// номер карточки в СРМ: по нему видно, что товар переименовали, а не завели новый
  crmId: integer("crm_id"),
  /// появился в СРМ, руководитель ещё не подтвердил: виден в остатках, в заявки не входит
  isNew: boolean("is_new").notNull().default(false),
  createdAt: created(),
});

/// один снимок остатков: из СРМ по API (старые — из файла Excel)
export const stockSnapshots = pgTable("stock_snapshots", {
  id: id(),
  source: text("source").$type<"file" | "api">().notNull().default("file"),
  fileName: text("file_name"),
  salesDays: integer("sales_days"),
  createdById: uuid("created_by_id").references(() => users.id),
  createdAt: created(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const stockRows = pgTable(
  "stock_rows",
  {
    snapshotId: uuid("snapshot_id").notNull().references(() => stockSnapshots.id, { onDelete: "cascade" }),
    warehouseId: uuid("warehouse_id").notNull().references(() => stockWarehouses.id),
    productId: uuid("product_id").notNull().references(() => stockProducts.id),
    qty: qty("qty").notNull(),
    inTransit: qty("in_transit").notNull().default("0"),
    packed: qty("packed").notNull().default("0"),
    returns: qty("returns").notNull().default("0"),
    returnsForecast: qty("returns_forecast").notNull().default("0"),
    avgDaily: priceCol("avg_daily").notNull().default("0"),
    /** расход за 14 дней — по нему делится нехватка на РЦ; пусто у снимков, сделанных раньше */
    avgLong: priceCol("avg_long"),
  },
  (t) => [primaryKey({ columns: [t.snapshotId, t.warehouseId, t.productId] })],
);

/// отправители и получатели накладных; details — строка для печати целиком (адрес, ФИО, паспорт, телефон): персональные данные
export const stockContacts = pgTable("stock_contacts", {
  id: id(),
  name: text("name").notNull(),
  key: text("key").notNull().unique(),
  details: text("details").notNull(),
  /// чей это склад в остатках: по нему накладная сама подставляет отправителя и получателя
  warehouseId: uuid("warehouse_id").references(() => stockWarehouses.id, { onDelete: "set null" }),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: created(),
});

/// расходные накладные; sender_text / recipient_text — как напечатано, чтобы правка справочника не меняла старые
export const stockInvoices = pgTable(
  "stock_invoices",
  {
    id: id(),
    number: serial("number").notNull(),
    date: date("date").notNull(),
    senderId: uuid("sender_id").notNull().references(() => stockContacts.id),
    recipientId: uuid("recipient_id").notNull().references(() => stockContacts.id),
    senderText: text("sender_text").notNull(),
    recipientText: text("recipient_text").notNull(),
    delivery: text("delivery").$type<"AVIA" | "TK">(),
    note: text("note"),
    /// по заявке из какого отчёта сделана; пусто — вручную
    snapshotId: uuid("snapshot_id").references(() => stockSnapshots.id),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("stock_invoices_date_idx").on(t.date)],
);

export const stockInvoiceItems = pgTable(
  "stock_invoice_items",
  {
    id: id(),
    invoiceId: uuid("invoice_id").notNull().references(() => stockInvoices.id, { onDelete: "cascade" }),
    /// пусто — товар вписан вручную
    productId: uuid("product_id").references(() => stockProducts.id),
    name: text("name").notNull(),
    boxQty: integer("box_qty"),
    qty: integer("qty").notNull(),
    shelfLife: text("shelf_life"),
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("stock_invoice_items_invoice_idx").on(t.invoiceId)],
);

/// инвентаризация склада: назначается на дату, ответственный пересчитывает «вслепую», руководитель утверждает акт
export const stockCounts = pgTable(
  "stock_counts",
  {
    id: id(),
    number: serial("number").notNull(),
    warehouseId: uuid("warehouse_id").notNull().references(() => stockWarehouses.id),
    plannedDate: date("planned_date").notNull(),
    /// ответственный с входом в программу; без входа — только имя, пересчёт вносится бланком
    responsibleId: uuid("responsible_id").references(() => users.id),
    responsibleName: text("responsible_name"),
    status: text("status").$type<"PLANNED" | "COUNTING" | "RECOUNT" | "REVIEW" | "APPROVED" | "CANCELLED">().notNull().default("PLANNED"),
    note: text("note"),
    /// момент снятия учётного остатка из СРМ
    startedAt: timestamp("started_at", { withTimezone: true }),
    startedById: uuid("started_by_id").references(() => users.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    /// движения по складу в СРМ, пока шёл пересчёт: { count, products: [{ name, qty }] }
    movesDuring: jsonb("moves_during"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedById: uuid("approved_by_id").references(() => users.id),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("stock_counts_date_idx").on(t.plannedDate)],
);

/// строка описи: учётный остаток на момент начала, пересчёт и повторный пересчёт (при расхождении)
export const stockCountLines = pgTable(
  "stock_count_lines",
  {
    id: id(),
    countId: uuid("count_id").notNull().references(() => stockCounts.id, { onDelete: "cascade" }),
    /// пусто — найден товар, которого нет в справочнике
    productId: uuid("product_id").references(() => stockProducts.id),
    name: text("name").notNull(),
    bookQty: qty("book_qty").notNull().default("0"),
    /// себестоимость за штуку из СРМ на момент начала; неизвестна — пусто
    cost: priceCol("cost"),
    counted: qty("counted"),
    recounted: qty("recounted"),
    /// из фактического количества — брак и просрочка (к списанию)
    defect: qty("defect").notNull().default("0"),
    reason: text("reason"),
    /// добавлен при пересчёте (нет в учёте)
    isExtra: boolean("is_extra").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("stock_count_lines_count_idx").on(t.countId)],
);

/// пересортица: недостача одного товара закрывается излишком другого
export const stockCountRegrades = pgTable("stock_count_regrades", {
  id: id(),
  countId: uuid("count_id").notNull().references(() => stockCounts.id, { onDelete: "cascade" }),
  shortLineId: uuid("short_line_id").notNull().references(() => stockCountLines.id, { onDelete: "cascade" }),
  surplusLineId: uuid("surplus_line_id").notNull().references(() => stockCountLines.id, { onDelete: "cascade" }),
  qty: qty("qty").notNull(),
  createdAt: created(),
});

/// акт о списании товаров (ТОРГ-16): по итогам инвентаризации или отдельно (бой, брак, просрочка)
export const stockWriteoffs = pgTable("stock_writeoffs", {
  id: id(),
  number: serial("number").notNull(),
  date: date("date").notNull(),
  warehouseId: uuid("warehouse_id").notNull().references(() => stockWarehouses.id),
  legalEntityId: uuid("legal_entity_id").references(() => legalEntities.id),
  countId: uuid("count_id").references(() => stockCounts.id),
  /// основание: приказ, распоряжение
  basis: text("basis"),
  /// комиссия: строка на человека «должность — ФИО», первая — председатель
  commission: text("commission"),
  note: text("note"),
  status: text("status").$type<"DRAFT" | "APPROVED">().notNull().default("DRAFT"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedById: uuid("approved_by_id").references(() => users.id),
  createdById: uuid("created_by_id").references(() => users.id),
  createdAt: created(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const stockWriteoffItems = pgTable(
  "stock_writeoff_items",
  {
    id: id(),
    writeoffId: uuid("writeoff_id").notNull().references(() => stockWriteoffs.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => stockProducts.id),
    name: text("name").notNull(),
    qty: qty("qty").notNull(),
    cost: priceCol("cost"),
    reason: text("reason").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("stock_writeoff_items_writeoff_idx").on(t.writeoffId)],
);

// ---------- модуль «Склады» ----------
/// сотрудники склада: своего входа в программу у них нет, поэтому не users
export const whEmployees = pgTable("wh_employees", {
  id: id(),
  name: text("name").notNull(),
  position: text("position"),
  /// точка, где работает
  site: text("site"),
  hiredOn: date("hired_on").notNull(),
  /// последний рабочий день; пусто — работает
  firedOn: date("fired_on"),
  createdById: uuid("created_by_id").references(() => users.id),
  createdAt: created(),
});

/// табель: отработанное время за день в минутах; нет строки — не работал
export const whTimesheet = pgTable(
  "wh_timesheet",
  {
    employeeId: uuid("employee_id").notNull().references(() => whEmployees.id),
    date: date("date").notNull(),
    minutes: integer("minutes").notNull(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.date] }), index("wh_timesheet_date_idx").on(t.date)],
);

/// выработка за день, штук
export const whOutput = pgTable(
  "wh_output",
  {
    employeeId: uuid("employee_id").notNull().references(() => whEmployees.id),
    date: date("date").notNull(),
    retail: integer("retail").notNull().default(0),
    wholesale: integer("wholesale").notNull().default(0),
    ft: integer("ft").notNull().default(0),
    catalog: integer("catalog").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.date] }), index("wh_output_date_idx").on(t.date)],
);

export const whComplaints = pgTable(
  "wh_complaints",
  {
    employeeId: uuid("employee_id").notNull().references(() => whEmployees.id),
    date: date("date").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.date] }), index("wh_complaints_date_idx").on(t.date)],
);

/// график: Р — работа, В — выходной, О — отпуск, Б — больничный
export const whSchedule = pgTable(
  "wh_schedule",
  {
    employeeId: uuid("employee_id").notNull().references(() => whEmployees.id),
    date: date("date").notNull(),
    code: text("code").$type<"Р" | "В" | "О" | "Б">().notNull(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.date] }), index("wh_schedule_date_idx").on(t.date)],
);

/// тарифы действуют с месяца month (YYYY-MM) до следующей записи; value — Tariffs из src/lib/warehouse/pay.ts
export const whTariffs = pgTable("wh_tariffs", {
  month: text("month").primaryKey(),
  value: jsonb("value").notNull(),
  updatedById: uuid("updated_by_id").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/// план на смену, действует с месяца month до следующей записи
export const whPlans = pgTable("wh_plans", {
  month: text("month").primaryKey(),
  retail: integer("retail").notNull(),
  wholesale: integer("wholesale").notNull(),
  note: text("note"),
});

export const whAdvances = pgTable(
  "wh_advances",
  {
    id: id(),
    employeeId: uuid("employee_id").notNull().references(() => whEmployees.id),
    /// за какой месяц удержать, YYYY-MM
    month: text("month").notNull(),
    date: date("date").notNull(),
    amount: money("amount").notNull(),
    note: text("note"),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("wh_advances_month_idx").on(t.month)],
);

/// закрытые месяцы: табель, выработка, жалобы, авансы и тарифы в них не меняются. Нет строки — месяц открыт
export const whClosedMonths = pgTable("wh_closed_months", {
  month: text("month").primaryKey(),
  closedById: uuid("closed_by_id").references(() => users.id),
  closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
});

/// товары склада Балашихи: свой список, с «Товарами» закупок и с СРМ не связан
export const whGoods = pgTable("wh_goods", {
  id: id(),
  name: text("name").notNull(),
  key: text("key").notNull().unique(),
  category: text("category"),
  /// канал сбыта: только CHANNELS из src/lib/warehouse/channels.ts
  channel: text("channel"),
  /// линейка из справочника наборов: ЗДР-1, ПП-2, Лаки, Тест…
  line: text("line"),
  /// пометка из таблицы склада: СНЯТО, ТЕСТ
  mark: text("mark"),
  /// скрытый товар не предлагается в таблицах ввода
  isActive: boolean("is_active").notNull().default(true),
  createdById: uuid("created_by_id").references(() => users.id),
  createdAt: created(),
});

/// движение товара за день, штук; виды — MOVES из src/lib/warehouse/goods.ts. Остаток не хранится, считается от последнего пересчёта
export const whGoodsMoves = pgTable(
  "wh_goods_moves",
  {
    goodsId: uuid("goods_id").notNull().references(() => whGoods.id),
    date: date("date").notNull(),
    kind: text("kind").$type<"income" | "returned" | "shipped" | "sent" | "defect" | "scrapped">().notNull(),
    qty: integer("qty").notNull(),
  },
  (t) => [primaryKey({ columns: [t.goodsId, t.date, t.kind] }), index("wh_goods_moves_date_idx").on(t.date)],
);

/// пересчёт на конец дня; null — не считали (это не ноль)
export const whGoodsCounts = pgTable(
  "wh_goods_counts",
  {
    goodsId: uuid("goods_id").notNull().references(() => whGoods.id),
    date: date("date").notNull(),
    qty: integer("qty"),
    defect: integer("defect"),
  },
  (t) => [primaryKey({ columns: [t.goodsId, t.date] }), index("wh_goods_counts_date_idx").on(t.date)],
);

/// перемещение между Балашихой и другим складом. Принято — есть received_on; отменено — deleted_at
export const whTransfers = pgTable(
  "wh_transfers",
  {
    id: id(),
    number: serial("number").notNull().unique(),
    /// in — к нам, out — от нас
    direction: text("direction").$type<"in" | "out">().notNull(),
    /// другой склад: РЦ, ВБ, ОЗОН…
    partner: text("partner").notNull(),
    sentOn: date("sent_on").notNull(),
    receivedOn: date("received_on"),
    note: text("note"),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("wh_transfers_sent_idx").on(t.sentOn)],
);

/// строки перемещения, штук; null — не указано (это не ноль). defect — сколько из пришедшего испорчено
export const whTransferLines = pgTable(
  "wh_transfer_lines",
  {
    transferId: uuid("transfer_id").notNull().references(() => whTransfers.id),
    goodsId: uuid("goods_id").notNull().references(() => whGoods.id),
    sent: integer("sent"),
    received: integer("received"),
    defect: integer("defect"),
  },
  (t) => [primaryKey({ columns: [t.transferId, t.goodsId] }), index("wh_transfer_lines_goods_idx").on(t.goodsId)],
);

/// возврат — посылка от клиента, а не товар по наименованиям: на остаток и выработку не влияет.
/// Обработан — есть processed_on. Суммы: null — не указана
/// заказы СРМ, ушедшие с Балашихи: номер, дни и товары. Имена, телефоны и адреса клиентов не хранятся. Обновление — src/lib/services/crm-sync.ts
export const whCrmOrders = pgTable(
  "wh_crm_orders",
  {
    /// номер заказа в СРМ
    id: integer("id").primaryKey(),
    /// день статуса «Отправлен»; пусто — ушёл до начала учёта, известен только возврат
    sentOn: date("sent_on"),
    /// день статуса «Вернулся» или отмены уже отправленного
    returnedOn: date("returned_on"),
    cancelled: boolean("cancelled").notNull().default(false),
    /// [[товар СРМ, штук], …]
    items: jsonb("items").$type<[number, number][]>().notNull(),
  },
  (t) => [index("wh_crm_orders_sent_idx").on(t.sentOn), index("wh_crm_orders_returned_idx").on(t.returnedOn)],
);
/// товары заказов за день, штук товара СРМ (набор — одна штука). Пересчитывается из wh_crm_orders той же транзакцией: заказов за год сотни тысяч
export const whCrmDays = pgTable(
  "wh_crm_days",
  {
    date: date("date").notNull(),
    kind: text("kind").$type<"shipped" | "returned">().notNull(),
    productId: integer("product_id").notNull(),
    qty: integer("qty").notNull(),
  },
  (t) => [primaryKey({ columns: [t.date, t.kind, t.productId] })],
);
/// товары и наборы СРМ — из справочника наборов и из заказов
export const whCrmProducts = pgTable("wh_crm_products", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  /// линейка из справочника наборов: ЗДР-1, ПП-2…
  line: text("line"),
  /// состав указал человек: загрузка справочника его не меняет
  manual: boolean("manual").notNull().default(false),
});
/// из чего состоит товар СРМ: линейка и сколько упаковок. Нет строк — состав неизвестен
export const whCrmParts = pgTable(
  "wh_crm_parts",
  {
    productId: integer("product_id").notNull().references(() => whCrmProducts.id),
    key: text("key").notNull(),
    name: text("name").notNull(),
    qty: integer("qty").notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.key] }), index("wh_crm_parts_key_idx").on(t.key)],
);
/// линейка → товар склада, действует с дня since до следующей записи (новый номер газеты). Без товара — «не вести»
export const whCrmLinks = pgTable(
  "wh_crm_links",
  {
    key: text("key").notNull(),
    since: date("since").notNull(),
    goodsId: uuid("goods_id").references(() => whGoods.id, { onDelete: "cascade" }),
    /// программа узнала товар сама по названию
    auto: boolean("auto").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.key, t.since] })],
);

export const whReturns = pgTable(
  "wh_returns",
  {
    id: id(),
    number: serial("number").notNull().unique(),
    receivedOn: date("received_on").notNull(),
    track: text("track"),
    /// ИП, на которое оформлен заказ
    owner: text("owner").notNull(),
    delivery: text("delivery"),
    reason: text("reason"),
    quality: text("quality").$type<"good" | "defect" | "mixed">(),
    processedOn: date("processed_on"),
    scenario: text("scenario").$type<"refund" | "exchange" | "back" | "other">(),
    newOrder: text("new_order"),
    refund: money("refund"),
    shipping: money("shipping"),
    commission: money("commission"),
    backShipping: money("back_shipping"),
    note: text("note"),
    /// растёт с каждым изменением: не даёт двоим молча затереть друг друга
    version: integer("version").notNull().default(1),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("wh_returns_received_idx").on(t.receivedOn)],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});

// ---------- модуль «Фин СРМ» ----------
/// касса — деньги на руках у ответственного или счёт. Остаток не хранится: start_sum на утро start_on + движение с этого дня
export const finDesks = pgTable("fin_desks", {
  id: id(),
  name: text("name").notNull(),
  key: text("key").notNull().unique(),
  kind: text("kind").$type<"CASH" | "ACCOUNT">().notNull().default("CASH"),
  /// склад Lucky Stock в этом городе
  warehouseId: uuid("warehouse_id").references(() => stockWarehouses.id, { onDelete: "set null" }),
  startOn: date("start_on").notNull(),
  startSum: money("start_sum").notNull().default("0"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: created(),
});

/// кто ведёт кассу
export const finDeskUsers = pgTable(
  "fin_desk_users",
  {
    deskId: uuid("desk_id").notNull().references(() => finDesks.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.deskId, t.userId] })],
);

/// в какую кассу приходят деньги по заказам области; city — исключение: город, который сдаёт в другую кассу
export const finAreas = pgTable(
  "fin_areas",
  {
    region: text("region").notNull(),
    city: text("city").notNull().default(""),
    deskId: uuid("desk_id").notNull().references(() => finDesks.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.region, t.city] })],
);

/// статьи прихода и расхода
export const finArticles = pgTable(
  "fin_articles",
  {
    id: id(),
    direction: text("direction").$type<"IN" | "OUT">().notNull(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
  },
  (t) => [uniqueIndex("fin_articles_name_idx").on(t.direction, t.name)],
);

/// заявка: приход или расход. В остаток входит только DONE, днём paid_on. Отмена — статусом, записи не удаляются
export const finRequests = pgTable(
  "fin_requests",
  {
    id: id(),
    number: serial("number").notNull().unique(),
    deskId: uuid("desk_id").notNull().references(() => finDesks.id),
    direction: text("direction").$type<"IN" | "OUT">().notNull(),
    articleId: uuid("article_id").notNull().references(() => finArticles.id),
    amount: money("amount").notNull(),
    /// за какой месяц: «2026-12»
    period: text("period").notNull(),
    /// когда нужно оплатить; у прихода — когда получили
    dueOn: date("due_on").notNull(),
    counterparty: text("counterparty"),
    comment: text("comment"),
    status: text("status").$type<"DRAFT" | "REVIEW" | "RETURNED" | "TO_PAY" | "DONE" | "REJECTED" | "CANCELLED">().notNull(),
    /// orders — деньги по заказам СРМ, состав — fin_orders.request_id
    source: text("source").$type<"manual" | "orders">().notNull().default("manual"),
    paidOn: date("paid_on"),
    paidById: uuid("paid_by_id").references(() => users.id),
    decidedById: uuid("decided_by_id").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /// почему вернули, отклонили или отменили
    note: text("note"),
    version: integer("version").notNull().default(1),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
  },
  (t) => [index("fin_requests_desk_idx").on(t.deskId, t.status), index("fin_requests_paid_idx").on(t.paidOn)],
);

/// перевод между кассами: ушёл — sent_on, получатель подтвердил — received_on
export const finTransfers = pgTable(
  "fin_transfers",
  {
    id: id(),
    number: serial("number").notNull().unique(),
    fromId: uuid("from_id").notNull().references(() => finDesks.id),
    toId: uuid("to_id").notNull().references(() => finDesks.id),
    amount: money("amount").notNull(),
    sentOn: date("sent_on").notNull(),
    receivedOn: date("received_on"),
    status: text("status").$type<"PATH" | "DONE" | "CANCELLED">().notNull().default("PATH"),
    comment: text("comment"),
    createdById: uuid("created_by_id").references(() => users.id),
    receivedById: uuid("received_by_id").references(() => users.id),
    createdAt: created(),
  },
  (t) => [index("fin_transfers_from_idx").on(t.fromId), index("fin_transfers_to_idx").on(t.toId)],
);

/// доставленные заказы «Своей курьерской (л)», Лаки и ЗДР. Имён, телефонов и адресов клиентов нет и быть не должно. Обновление — src/lib/services/fin-sync.ts
export const finOrders = pgTable(
  "fin_orders",
  {
    /// номер заказа в СРМ
    id: integer("id").primaryKey(),
    channel: text("channel").$type<"ZDR" | "LAKI">().notNull(),
    deliveredOn: date("delivered_on").notNull(),
    region: text("region").notNull(),
    city: text("city").notNull(),
    /// null — сумму СРМ не дала, это не ноль
    amount: money("amount"),
    /// внесён в кассу этой заявкой: после этого СРМ его не меняет
    requestId: uuid("request_id").references(() => finRequests.id),
  },
  (t) => [index("fin_orders_day_idx").on(t.deliveredOn), index("fin_orders_request_idx").on(t.requestId)],
);

/// пересчёт денег в кассе. expected — сколько показывала программа в ту минуту: это запись о событии, а не остаток
export const finChecks = pgTable(
  "fin_checks",
  {
    id: id(),
    deskId: uuid("desk_id").notNull().references(() => finDesks.id),
    counted: money("counted").notNull(),
    expected: money("expected").notNull(),
    comment: text("comment"),
    createdById: uuid("created_by_id").references(() => users.id),
    createdAt: created(),
  },
  (t) => [index("fin_checks_desk_idx").on(t.deskId, t.createdAt)],
);

// ---------- relations ----------
export const usersRelations = relations(users, ({ one }) => ({ role: one(roles, { fields: [users.roleId], references: [roles.id] }) }));
export const supplierRelations = relations(suppliers, ({ many }) => ({ buyers: many(supplierBuyers), orders: many(purchaseOrders), products: many(productSuppliers) }));
export const supplierBuyersRelations = relations(supplierBuyers, ({ one }) => ({
  supplier: one(suppliers, { fields: [supplierBuyers.supplierId], references: [suppliers.id] }),
  user: one(users, { fields: [supplierBuyers.userId], references: [users.id] }),
}));
export const productSuppliersRelations = relations(productSuppliers, ({ one }) => ({
  supplier: one(suppliers, { fields: [productSuppliers.supplierId], references: [suppliers.id] }),
  product: one(products, { fields: [productSuppliers.productId], references: [products.id] }),
}));
export const orderRelations = relations(purchaseOrders, ({ one, many }) => ({
  supplier: one(suppliers, { fields: [purchaseOrders.supplierId], references: [suppliers.id] }),
  buyer: one(users, { fields: [purchaseOrders.buyerId], references: [users.id] }),
  legalEntity: one(legalEntities, { fields: [purchaseOrders.legalEntityId], references: [legalEntities.id] }),
  direction: one(directions, { fields: [purchaseOrders.directionId], references: [directions.id] }),
  items: many(purchaseOrderItems),
  deliveries: many(deliveries),
  payments: many(payments),
}));
export const orderItemRelations = relations(purchaseOrderItems, ({ one, many }) => ({
  order: one(purchaseOrders, { fields: [purchaseOrderItems.orderId], references: [purchaseOrders.id] }),
  product: one(products, { fields: [purchaseOrderItems.productId], references: [products.id] }),
  direction: one(directions, { fields: [purchaseOrderItems.directionId], references: [directions.id] }),
  deliveryItems: many(deliveryItems),
}));
export const deliveryRelations = relations(deliveries, ({ one, many }) => ({
  order: one(purchaseOrders, { fields: [deliveries.orderId], references: [purchaseOrders.id] }),
  supplier: one(suppliers, { fields: [deliveries.supplierId], references: [suppliers.id] }),
  createdBy: one(users, { fields: [deliveries.createdById], references: [users.id] }),
  items: many(deliveryItems),
}));
export const deliveryItemRelations = relations(deliveryItems, ({ one }) => ({
  delivery: one(deliveries, { fields: [deliveryItems.deliveryId], references: [deliveries.id] }),
  orderItem: one(purchaseOrderItems, { fields: [deliveryItems.orderItemId], references: [purchaseOrderItems.id] }),
  product: one(products, { fields: [deliveryItems.productId], references: [products.id] }),
}));
export const paymentRelations = relations(payments, ({ one }) => ({
  order: one(purchaseOrders, { fields: [payments.orderId], references: [purchaseOrders.id] }),
  supplier: one(suppliers, { fields: [payments.supplierId], references: [suppliers.id] }),
  createdBy: one(users, { fields: [payments.createdById], references: [users.id] }),
}));
export const taskRelations = relations(tasks, ({ one, many }) => ({
  assignee: one(users, { fields: [tasks.assigneeId], references: [users.id], relationName: "assignee" }),
  creator: one(users, { fields: [tasks.creatorId], references: [users.id], relationName: "creator" }),
  supplier: one(suppliers, { fields: [tasks.supplierId], references: [suppliers.id] }),
  order: one(purchaseOrders, { fields: [tasks.orderId], references: [purchaseOrders.id] }),
  comments: many(taskComments),
}));
export const taskCommentRelations = relations(taskComments, ({ one }) => ({
  task: one(tasks, { fields: [taskComments.taskId], references: [tasks.id] }),
  author: one(users, { fields: [taskComments.authorId], references: [users.id] }),
}));
export const activityRelations = relations(activityLogs, ({ one }) => ({ user: one(users, { fields: [activityLogs.userId], references: [users.id] }) }));

void uniqueIndex;
