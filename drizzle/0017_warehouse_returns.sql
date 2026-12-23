ALTER TYPE "public"."role_code" ADD VALUE 'WAREHOUSE';--> statement-breakpoint
CREATE TABLE "wh_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"received_on" date NOT NULL,
	"track" text,
	"owner" text NOT NULL,
	"delivery" text,
	"reason" text,
	"quality" text,
	"processed_on" date,
	"scenario" text,
	"new_order" text,
	"refund" numeric(16, 2),
	"shipping" numeric(16, 2),
	"commission" numeric(16, 2),
	"back_shipping" numeric(16, 2),
	"note" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "wh_returns_number_unique" UNIQUE("number")
);
--> statement-breakpoint
ALTER TABLE "wh_returns" ADD CONSTRAINT "wh_returns_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wh_returns_received_idx" ON "wh_returns" USING btree ("received_on");