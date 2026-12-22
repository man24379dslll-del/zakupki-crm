CREATE TABLE "stock_count_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_id" uuid NOT NULL,
	"product_id" uuid,
	"name" text NOT NULL,
	"book_qty" numeric(16, 3) DEFAULT '0' NOT NULL,
	"cost" numeric(16, 4),
	"counted" numeric(16, 3),
	"recounted" numeric(16, 3),
	"defect" numeric(16, 3) DEFAULT '0' NOT NULL,
	"reason" text,
	"is_extra" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_count_regrades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_id" uuid NOT NULL,
	"short_line_id" uuid NOT NULL,
	"surplus_line_id" uuid NOT NULL,
	"qty" numeric(16, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"planned_date" date NOT NULL,
	"responsible_id" uuid,
	"responsible_name" text,
	"status" text DEFAULT 'PLANNED' NOT NULL,
	"note" text,
	"started_at" timestamp with time zone,
	"started_by_id" uuid,
	"submitted_at" timestamp with time zone,
	"moves_during" jsonb,
	"approved_at" timestamp with time zone,
	"approved_by_id" uuid,
	"reminded_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "stock_writeoff_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"writeoff_id" uuid NOT NULL,
	"product_id" uuid,
	"name" text NOT NULL,
	"qty" numeric(16, 3) NOT NULL,
	"cost" numeric(16, 4),
	"reason" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_writeoffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"date" date NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"legal_entity_id" uuid,
	"count_id" uuid,
	"basis" text,
	"commission" text,
	"note" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by_id" uuid,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_counts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_product_id_stock_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."stock_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_regrades" ADD CONSTRAINT "stock_count_regrades_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_counts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_regrades" ADD CONSTRAINT "stock_count_regrades_short_line_id_stock_count_lines_id_fk" FOREIGN KEY ("short_line_id") REFERENCES "public"."stock_count_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_regrades" ADD CONSTRAINT "stock_count_regrades_surplus_line_id_stock_count_lines_id_fk" FOREIGN KEY ("surplus_line_id") REFERENCES "public"."stock_count_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_warehouse_id_stock_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."stock_warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_responsible_id_users_id_fk" FOREIGN KEY ("responsible_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_started_by_id_users_id_fk" FOREIGN KEY ("started_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_writeoff_items" ADD CONSTRAINT "stock_writeoff_items_writeoff_id_stock_writeoffs_id_fk" FOREIGN KEY ("writeoff_id") REFERENCES "public"."stock_writeoffs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_writeoff_items" ADD CONSTRAINT "stock_writeoff_items_product_id_stock_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."stock_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_writeoffs" ADD CONSTRAINT "stock_writeoffs_warehouse_id_stock_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."stock_warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_writeoffs" ADD CONSTRAINT "stock_writeoffs_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_writeoffs" ADD CONSTRAINT "stock_writeoffs_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_counts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_writeoffs" ADD CONSTRAINT "stock_writeoffs_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_writeoffs" ADD CONSTRAINT "stock_writeoffs_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_count_lines_count_idx" ON "stock_count_lines" USING btree ("count_id");--> statement-breakpoint
CREATE INDEX "stock_counts_date_idx" ON "stock_counts" USING btree ("planned_date");--> statement-breakpoint
CREATE INDEX "stock_writeoff_items_writeoff_idx" ON "stock_writeoff_items" USING btree ("writeoff_id");