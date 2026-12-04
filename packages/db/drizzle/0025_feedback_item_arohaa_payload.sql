ALTER TABLE "feedback_item" ADD COLUMN "response_payload" jsonb;--> statement-breakpoint
ALTER TABLE "feedback_item" ADD COLUMN "arohaa_submission_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_item_arohaa_submission_id_unique" ON "feedback_item" USING btree ("arohaa_submission_id");
