CREATE TABLE "momo_attempts" (
	"momo_order_id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"order_version" integer NOT NULL,
	"amount_vnd" bigint NOT NULL,
	"pay_url" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "session_flows" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"epoch" integer DEFAULT 0 NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"mandate_id" uuid,
	"order_id" uuid,
	"ui" jsonb,
	"tab_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "seat_consent" jsonb;--> statement-breakpoint
ALTER TABLE "session_flows" ADD CONSTRAINT "session_flows_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE no action ON UPDATE no action;