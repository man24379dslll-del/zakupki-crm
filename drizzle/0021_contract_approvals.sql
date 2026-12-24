CREATE TABLE "contract_approval_steps" (
	"approval_id" uuid NOT NULL,
	"step" integer NOT NULL,
	"title" text NOT NULL,
	"decision" text NOT NULL,
	"user_id" uuid NOT NULL,
	"comment" text,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_approval_steps_approval_id_step_pk" PRIMARY KEY("approval_id","step")
);
--> statement-breakpoint
CREATE TABLE "contract_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_id" uuid NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"submitted_by_id" uuid NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"comment" text,
	"terms_hash" text NOT NULL,
	"files" jsonb NOT NULL,
	"findings" jsonb NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD COLUMN "is_draft" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD COLUMN "signed_on" date;--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD COLUMN "signed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "contract_approval_steps" ADD CONSTRAINT "contract_approval_steps_approval_id_contract_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."contract_approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_approval_steps" ADD CONSTRAINT "contract_approval_steps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_approvals" ADD CONSTRAINT "contract_approvals_contract_id_supplier_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."supplier_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_approvals" ADD CONSTRAINT "contract_approvals_submitted_by_id_users_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_approvals_contract_idx" ON "contract_approvals" USING btree ("contract_id","submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "contract_approvals_pending_uq" ON "contract_approvals" USING btree ("contract_id") WHERE status = 'PENDING';--> statement-breakpoint
ALTER TABLE "supplier_contracts" ADD CONSTRAINT "supplier_contracts_signed_by_id_users_id_fk" FOREIGN KEY ("signed_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;