CREATE TABLE "stock_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"details" text NOT NULL,
	"warehouse_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_contacts_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "stock_invoice_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"product_id" uuid,
	"name" text NOT NULL,
	"box_qty" integer,
	"qty" integer NOT NULL,
	"shelf_life" text,
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"date" date NOT NULL,
	"sender_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"sender_text" text NOT NULL,
	"recipient_text" text NOT NULL,
	"delivery" text,
	"note" text,
	"snapshot_id" uuid,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "stock_products" ADD COLUMN "shelf_life" text;--> statement-breakpoint
ALTER TABLE "stock_contacts" ADD CONSTRAINT "stock_contacts_warehouse_id_stock_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."stock_warehouses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_invoice_items" ADD CONSTRAINT "stock_invoice_items_invoice_id_stock_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."stock_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_invoice_items" ADD CONSTRAINT "stock_invoice_items_product_id_stock_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."stock_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_invoices" ADD CONSTRAINT "stock_invoices_sender_id_stock_contacts_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."stock_contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_invoices" ADD CONSTRAINT "stock_invoices_recipient_id_stock_contacts_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."stock_contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_invoices" ADD CONSTRAINT "stock_invoices_snapshot_id_stock_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."stock_snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_invoices" ADD CONSTRAINT "stock_invoices_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_invoice_items_invoice_idx" ON "stock_invoice_items" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "stock_invoices_date_idx" ON "stock_invoices" USING btree ("date");