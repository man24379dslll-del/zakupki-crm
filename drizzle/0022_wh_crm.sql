CREATE TABLE "wh_crm_days" (
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"product_id" integer NOT NULL,
	"qty" integer NOT NULL,
	CONSTRAINT "wh_crm_days_date_kind_product_id_pk" PRIMARY KEY("date","kind","product_id")
);
--> statement-breakpoint
CREATE TABLE "wh_crm_links" (
	"key" text NOT NULL,
	"since" date NOT NULL,
	"goods_id" uuid,
	"auto" boolean DEFAULT false NOT NULL,
	CONSTRAINT "wh_crm_links_key_since_pk" PRIMARY KEY("key","since")
);
--> statement-breakpoint
CREATE TABLE "wh_crm_orders" (
	"id" integer PRIMARY KEY NOT NULL,
	"sent_on" date,
	"returned_on" date,
	"cancelled" boolean DEFAULT false NOT NULL,
	"items" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wh_crm_parts" (
	"product_id" integer NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"qty" integer NOT NULL,
	CONSTRAINT "wh_crm_parts_product_id_key_pk" PRIMARY KEY("product_id","key")
);
--> statement-breakpoint
CREATE TABLE "wh_crm_products" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"manual" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wh_crm_links" ADD CONSTRAINT "wh_crm_links_goods_id_wh_goods_id_fk" FOREIGN KEY ("goods_id") REFERENCES "public"."wh_goods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_crm_parts" ADD CONSTRAINT "wh_crm_parts_product_id_wh_crm_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."wh_crm_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wh_crm_orders_sent_idx" ON "wh_crm_orders" USING btree ("sent_on");--> statement-breakpoint
CREATE INDEX "wh_crm_orders_returned_idx" ON "wh_crm_orders" USING btree ("returned_on");--> statement-breakpoint
CREATE INDEX "wh_crm_parts_key_idx" ON "wh_crm_parts" USING btree ("key");