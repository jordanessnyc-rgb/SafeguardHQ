ALTER TABLE "board_items" ADD COLUMN "parent_item_id" uuid;--> statement-breakpoint
ALTER TABLE "board_items" ADD CONSTRAINT "board_items_parent_item_id_board_items_id_fk" FOREIGN KEY ("parent_item_id") REFERENCES "public"."board_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_items_parent_idx" ON "board_items" USING btree ("parent_item_id");