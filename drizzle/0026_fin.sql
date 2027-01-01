CREATE TABLE "fin_areas" (
	"region" text NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"desk_id" uuid NOT NULL,
	CONSTRAINT "fin_areas_region_city_pk" PRIMARY KEY("region","city")
);
--> statement-breakpoint
CREATE TABLE "fin_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"direction" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"desk_id" uuid NOT NULL,
	"counted" numeric(16, 2) NOT NULL,
	"expected" numeric(16, 2) NOT NULL,
	"comment" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_desk_users" (
	"desk_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "fin_desk_users_desk_id_user_id_pk" PRIMARY KEY("desk_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "fin_desks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"kind" text DEFAULT 'CASH' NOT NULL,
	"warehouse_id" uuid,
	"start_on" date NOT NULL,
	"start_sum" numeric(16, 2) DEFAULT '0' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fin_desks_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "fin_orders" (
	"id" integer PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"delivered_on" date NOT NULL,
	"region" text NOT NULL,
	"city" text NOT NULL,
	"amount" numeric(16, 2),
	"request_id" uuid
);
--> statement-breakpoint
CREATE TABLE "fin_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"desk_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"article_id" uuid NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"period" text NOT NULL,
	"due_on" date NOT NULL,
	"counterparty" text,
	"comment" text,
	"status" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"paid_on" date,
	"paid_by_id" uuid,
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fin_requests_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "fin_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"from_id" uuid NOT NULL,
	"to_id" uuid NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"sent_on" date NOT NULL,
	"received_on" date,
	"status" text DEFAULT 'PATH' NOT NULL,
	"comment" text,
	"created_by_id" uuid,
	"received_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fin_transfers_number_unique" UNIQUE("number")
);
--> statement-breakpoint
ALTER TABLE "fin_areas" ADD CONSTRAINT "fin_areas_desk_id_fin_desks_id_fk" FOREIGN KEY ("desk_id") REFERENCES "public"."fin_desks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_checks" ADD CONSTRAINT "fin_checks_desk_id_fin_desks_id_fk" FOREIGN KEY ("desk_id") REFERENCES "public"."fin_desks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_checks" ADD CONSTRAINT "fin_checks_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_desk_users" ADD CONSTRAINT "fin_desk_users_desk_id_fin_desks_id_fk" FOREIGN KEY ("desk_id") REFERENCES "public"."fin_desks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_desk_users" ADD CONSTRAINT "fin_desk_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_desks" ADD CONSTRAINT "fin_desks_warehouse_id_stock_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."stock_warehouses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_orders" ADD CONSTRAINT "fin_orders_request_id_fin_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."fin_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_requests" ADD CONSTRAINT "fin_requests_desk_id_fin_desks_id_fk" FOREIGN KEY ("desk_id") REFERENCES "public"."fin_desks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_requests" ADD CONSTRAINT "fin_requests_article_id_fin_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."fin_articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_requests" ADD CONSTRAINT "fin_requests_paid_by_id_users_id_fk" FOREIGN KEY ("paid_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_requests" ADD CONSTRAINT "fin_requests_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_requests" ADD CONSTRAINT "fin_requests_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transfers" ADD CONSTRAINT "fin_transfers_from_id_fin_desks_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."fin_desks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transfers" ADD CONSTRAINT "fin_transfers_to_id_fin_desks_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."fin_desks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transfers" ADD CONSTRAINT "fin_transfers_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transfers" ADD CONSTRAINT "fin_transfers_received_by_id_users_id_fk" FOREIGN KEY ("received_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fin_articles_name_idx" ON "fin_articles" USING btree ("direction","name");--> statement-breakpoint
CREATE INDEX "fin_checks_desk_idx" ON "fin_checks" USING btree ("desk_id","created_at");--> statement-breakpoint
CREATE INDEX "fin_orders_day_idx" ON "fin_orders" USING btree ("delivered_on");--> statement-breakpoint
CREATE INDEX "fin_orders_request_idx" ON "fin_orders" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "fin_requests_desk_idx" ON "fin_requests" USING btree ("desk_id","status");--> statement-breakpoint
CREATE INDEX "fin_requests_paid_idx" ON "fin_requests" USING btree ("paid_on");--> statement-breakpoint
CREATE INDEX "fin_transfers_from_idx" ON "fin_transfers" USING btree ("from_id");--> statement-breakpoint
CREATE INDEX "fin_transfers_to_idx" ON "fin_transfers" USING btree ("to_id");--> statement-breakpoint
INSERT INTO "fin_articles" ("direction", "name") VALUES
	('IN', 'Выручка по заказам'), ('IN', 'Прочий приход'),
	('OUT', 'Аренда офиса'), ('OUT', 'Возврат покупателю'), ('OUT', 'ГСМ'), ('OUT', 'Доставка грузов'), ('OUT', 'Закупка товара'), ('OUT', 'Зарплата и авансы'), ('OUT', 'Канцтовары'), ('OUT', 'Командировочные'), ('OUT', 'Коммунальные услуги'), ('OUT', 'Мебель и техника'), ('OUT', 'Парковка'), ('OUT', 'Прочий расход'), ('OUT', 'Реклама'), ('OUT', 'Хозяйственные расходы')
ON CONFLICT DO NOTHING;
