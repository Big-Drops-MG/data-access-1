CREATE TYPE "public"."send_audience_scope" AS ENUM('lead', 'seed', 'both');--> statement-breakpoint
CREATE TYPE "public"."send_volume_mode" AS ENUM('percent', 'absolute');--> statement-breakpoint
ALTER TABLE "send" ADD COLUMN "audience_scope" "send_audience_scope" DEFAULT 'lead' NOT NULL;--> statement-breakpoint
ALTER TABLE "send" ADD COLUMN "volume_mode" "send_volume_mode" DEFAULT 'percent' NOT NULL;--> statement-breakpoint
ALTER TABLE "send" ADD COLUMN "volume_value" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "send" ADD CONSTRAINT "send_volume_value_positive" CHECK ("volume_value" > 0);--> statement-breakpoint
ALTER TABLE "send" ADD CONSTRAINT "send_volume_percent_max" CHECK ("volume_mode" <> 'percent' OR "volume_value" <= 100);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."send_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'draft' THEN
    RETURN NEW;
  END IF;
  IF NEW.name IS DISTINCT FROM OLD.name
    OR NEW.email_type IS DISTINCT FROM OLD.email_type
    OR NEW.template_version_id IS DISTINCT FROM OLD.template_version_id
    OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
    OR NEW.category_id IS DISTINCT FROM OLD.category_id
    OR NEW.offer_id IS DISTINCT FROM OLD.offer_id
    OR NEW.scheduled_for IS DISTINCT FROM OLD.scheduled_for
    OR NEW.audience_scope IS DISTINCT FROM OLD.audience_scope
    OR NEW.volume_mode IS DISTINCT FROM OLD.volume_mode
    OR NEW.volume_value IS DISTINCT FROM OLD.volume_value
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.id IS DISTINCT FROM OLD.id
  THEN
    RAISE EXCEPTION 'send can only be edited while status is draft';
  END IF;
  RETURN NEW;
END;
$$;
