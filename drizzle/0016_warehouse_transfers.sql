CREATE TABLE "wh_transfer_lines" (
	"transfer_id" uuid NOT NULL,
	"goods_id" uuid NOT NULL,
	"sent" integer,
	"received" integer,
	"defect" integer,
	CONSTRAINT "wh_transfer_lines_transfer_id_goods_id_pk" PRIMARY KEY("transfer_id","goods_id")
);
--> statement-breakpoint
CREATE TABLE "wh_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"direction" text NOT NULL,
	"partner" text NOT NULL,
	"sent_on" date NOT NULL,
	"received_on" date,
	"note" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "wh_transfers_number_unique" UNIQUE("number")
);
--> statement-breakpoint
ALTER TABLE "wh_transfer_lines" ADD CONSTRAINT "wh_transfer_lines_transfer_id_wh_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."wh_transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_transfer_lines" ADD CONSTRAINT "wh_transfer_lines_goods_id_wh_goods_id_fk" FOREIGN KEY ("goods_id") REFERENCES "public"."wh_goods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_transfers" ADD CONSTRAINT "wh_transfers_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wh_transfer_lines_goods_idx" ON "wh_transfer_lines" USING btree ("goods_id");--> statement-breakpoint
CREATE INDEX "wh_transfers_sent_idx" ON "wh_transfers" USING btree ("sent_on");