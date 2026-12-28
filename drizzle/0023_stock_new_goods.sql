ALTER TABLE "stock_products" ADD COLUMN "crm_id" integer;--> statement-breakpoint
ALTER TABLE "stock_products" ADD COLUMN "is_new" boolean DEFAULT false NOT NULL;