CREATE TABLE "wh_advances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"month" text NOT NULL,
	"date" date NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"note" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "wh_closed_months" (
	"month" text PRIMARY KEY NOT NULL,
	"closed_by_id" uuid,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wh_complaints" (
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "wh_complaints_employee_id_date_pk" PRIMARY KEY("employee_id","date")
);
--> statement-breakpoint
CREATE TABLE "wh_employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"position" text,
	"site" text,
	"hired_on" date NOT NULL,
	"fired_on" date,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wh_output" (
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"retail" integer DEFAULT 0 NOT NULL,
	"wholesale" integer DEFAULT 0 NOT NULL,
	"ft" integer DEFAULT 0 NOT NULL,
	"catalog" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "wh_output_employee_id_date_pk" PRIMARY KEY("employee_id","date")
);
--> statement-breakpoint
CREATE TABLE "wh_plans" (
	"month" text PRIMARY KEY NOT NULL,
	"retail" integer NOT NULL,
	"wholesale" integer NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "wh_schedule" (
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"code" text NOT NULL,
	CONSTRAINT "wh_schedule_employee_id_date_pk" PRIMARY KEY("employee_id","date")
);
--> statement-breakpoint
CREATE TABLE "wh_tariffs" (
	"month" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wh_timesheet" (
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"minutes" integer NOT NULL,
	CONSTRAINT "wh_timesheet_employee_id_date_pk" PRIMARY KEY("employee_id","date")
);
--> statement-breakpoint
ALTER TABLE "wh_advances" ADD CONSTRAINT "wh_advances_employee_id_wh_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."wh_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_advances" ADD CONSTRAINT "wh_advances_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_closed_months" ADD CONSTRAINT "wh_closed_months_closed_by_id_users_id_fk" FOREIGN KEY ("closed_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_complaints" ADD CONSTRAINT "wh_complaints_employee_id_wh_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."wh_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_employees" ADD CONSTRAINT "wh_employees_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_output" ADD CONSTRAINT "wh_output_employee_id_wh_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."wh_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_schedule" ADD CONSTRAINT "wh_schedule_employee_id_wh_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."wh_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_tariffs" ADD CONSTRAINT "wh_tariffs_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wh_timesheet" ADD CONSTRAINT "wh_timesheet_employee_id_wh_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."wh_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wh_advances_month_idx" ON "wh_advances" USING btree ("month");--> statement-breakpoint
CREATE INDEX "wh_complaints_date_idx" ON "wh_complaints" USING btree ("date");--> statement-breakpoint
CREATE INDEX "wh_output_date_idx" ON "wh_output" USING btree ("date");--> statement-breakpoint
CREATE INDEX "wh_schedule_date_idx" ON "wh_schedule" USING btree ("date");--> statement-breakpoint
CREATE INDEX "wh_timesheet_date_idx" ON "wh_timesheet" USING btree ("date");