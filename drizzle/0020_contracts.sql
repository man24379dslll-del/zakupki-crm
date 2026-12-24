CREATE TABLE "contract_dates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_id" uuid NOT NULL,
	"date" date NOT NULL,
	"text" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_notices" (
	"contract_id" uuid NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_notices_contract_id_key_pk" PRIMARY KEY("contract_id","key")
);
--> statement-breakpoint
CREATE TABLE "contract_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"price" numeric(16, 4),
	"advance_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"advance_due" date,
	"rest_days" integer DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_weeks" (
	"stage_id" uuid NOT NULL,
	"month" date NOT NULL,
	"week" integer NOT NULL,
	"start_date" date NOT NULL,
	"qty" numeric(16, 3) NOT NULL,
	CONSTRAINT "contract_weeks_stage_id_month_week_pk" PRIMARY KEY("stage_id","month","week")
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "contract_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "contract_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD COLUMN "legal_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD COLUMN "keeps_term" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "contract_dates" ADD CONSTRAINT "contract_dates_contract_id_supplier_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."supplier_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_notices" ADD CONSTRAINT "contract_notices_contract_id_supplier_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."supplier_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_stages" ADD CONSTRAINT "contract_stages_contract_id_supplier_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."supplier_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_stages" ADD CONSTRAINT "contract_stages_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_weeks" ADD CONSTRAINT "contract_weeks_stage_id_contract_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."contract_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_dates_contract_idx" ON "contract_dates" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "contract_stages_contract_idx" ON "contract_stages" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "contract_stages_product_idx" ON "contract_stages" USING btree ("product_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_contract_id_supplier_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."supplier_contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_contract_id_supplier_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."supplier_contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD CONSTRAINT "supplier_contracts_parent_id_supplier_contracts_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."supplier_contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD CONSTRAINT "supplier_contracts_legal_entity_id_legal_entities_id_fk" FOREIGN KEY ("legal_entity_id") REFERENCES "public"."legal_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pay_contract_idx" ON "payments" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "po_contract_idx" ON "purchase_orders" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "contracts_parent_idx" ON "supplier_contracts" USING btree ("parent_id");