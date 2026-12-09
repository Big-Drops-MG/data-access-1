CREATE TYPE "public"."offer_unsubscribe_mode" AS ENUM('optizmo', 'custom');--> statement-breakpoint
CREATE TYPE "public"."optizmo_push_status" AS ENUM('pending', 'sent', 'failed', 'skipped');--> statement-breakpoint
ALTER TYPE "public"."suppression_source" ADD VALUE IF NOT EXISTS 'custom_unsubscribe';--> statement-breakpoint
ALTER TYPE "public"."suppression_source" ADD VALUE IF NOT EXISTS 'complaint';--> statement-breakpoint
ALTER TABLE "offer" ADD COLUMN "unsubscribe_mode" "offer_unsubscribe_mode" DEFAULT 'custom' NOT NULL;--> statement-breakpoint
ALTER TABLE "offer" ADD COLUMN "optizmo_one_click" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "offer" SET "unsubscribe_mode" = 'optizmo' WHERE "unsubscribe_url" IS NOT NULL AND btrim("unsubscribe_url") <> '';--> statement-breakpoint
ALTER TABLE "suppression_entry" ADD COLUMN "optizmo_push_status" "optizmo_push_status";--> statement-breakpoint
ALTER TABLE "suppression_entry" ADD COLUMN "optizmo_push_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "suppression_entry" ADD COLUMN "optizmo_push_last_error" text;--> statement-breakpoint
ALTER TABLE "suppression_entry" ADD COLUMN "optizmo_pushed_at" timestamp with time zone;
