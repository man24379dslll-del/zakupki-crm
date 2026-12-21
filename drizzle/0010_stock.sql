CREATE TABLE "stock_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"box_qty" integer,
	"product_id" uuid,
	"is_ignored" boolean DEFAULT false NOT NULL,
	"min_weeks" numeric(6, 1),
	"target_weeks" numeric(6, 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_products_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "stock_rows" (
	"snapshot_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"qty" numeric(16, 3) NOT NULL,
	"in_transit" numeric(16, 3) DEFAULT '0' NOT NULL,
	"packed" numeric(16, 3) DEFAULT '0' NOT NULL,
	"returns" numeric(16, 3) DEFAULT '0' NOT NULL,
	"returns_forecast" numeric(16, 3) DEFAULT '0' NOT NULL,
	"avg_daily" numeric(16, 4) DEFAULT '0' NOT NULL,
	CONSTRAINT "stock_rows_snapshot_id_warehouse_id_product_id_pk" PRIMARY KEY("snapshot_id","warehouse_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "stock_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text DEFAULT 'file' NOT NULL,
	"file_name" text,
	"sales_days" integer,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "stock_warehouses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"short_name" text NOT NULL,
	"key" text NOT NULL,
	"kind" text DEFAULT 'STORE' NOT NULL,
	"parent_id" uuid,
	"is_ignored" boolean DEFAULT false NOT NULL,
	"min_weeks" numeric(6, 1),
	"target_weeks" numeric(6, 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_warehouses_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "stock_products" ADD CONSTRAINT "stock_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_rows" ADD CONSTRAINT "stock_rows_snapshot_id_stock_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."stock_snapshots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_rows" ADD CONSTRAINT "stock_rows_warehouse_id_stock_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."stock_warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_rows" ADD CONSTRAINT "stock_rows_product_id_stock_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."stock_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_snapshots" ADD CONSTRAINT "stock_snapshots_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;