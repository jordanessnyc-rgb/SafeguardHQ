ALTER TABLE "activities" ADD COLUMN "group_key" text;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "group_participants" text[];--> statement-breakpoint
CREATE INDEX "activities_group_idx" ON "activities" USING btree ("group_key");