CREATE TABLE "wh_goods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"category" text,
	"channel" text,
	"mark" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wh_goods_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "wh_goods_counts" (
	"goods_id" uuid NOT NULL,
	"date" date NOT NULL,
	"qty" integer,
	"defect" integer,
	CONSTRAINT "wh_goods_counts_goods_id_date_pk" PRIMARY KEY("goods_id","date")
);
--> statement-breakpoint
CREATE TABLE "wh_goods_moves" (
	"goods_id" uuid NOT NULL,
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"qty" integer NOT NULL,
	CONSTRAINT "wh_goods_moves_goods_id_date_kind_pk" PRIMARY KEY("goods_id","date","kind")
);
--> statement-breakpoint
ALTER TABLE "wh_goods" ADD CONSTRAINT "wh_goods_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_goods_counts" ADD CONSTRAINT "wh_goods_counts_goods_id_wh_goods_id_fk" FOREIGN KEY ("goods_id") REFERENCES "public"."wh_goods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_goods_moves" ADD CONSTRAINT "wh_goods_moves_goods_id_wh_goods_id_fk" FOREIGN KEY ("goods_id") REFERENCES "public"."wh_goods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wh_goods_counts_date_idx" ON "wh_goods_counts" USING btree ("date");--> statement-breakpoint
CREATE INDEX "wh_goods_moves_date_idx" ON "wh_goods_moves" USING btree ("date");