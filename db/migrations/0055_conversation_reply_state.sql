CREATE TABLE "conversation_reply_state" (
	"conversation_key" text PRIMARY KEY NOT NULL,
	"needs_reply" boolean NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_reply_state" ADD CONSTRAINT "conversation_reply_state_updated_by_profiles_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("user_id") ON DELETE set null ON UPDATE no action;