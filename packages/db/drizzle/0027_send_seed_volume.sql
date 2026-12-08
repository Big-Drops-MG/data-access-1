ALTER TABLE "send" ADD COLUMN "seed_volume_mode" "send_volume_mode";--> statement-breakpoint
ALTER TABLE "send" ADD COLUMN "seed_volume_value" integer;--> statement-breakpoint
ALTER TABLE "send" ADD CONSTRAINT "send_seed_volume_value_positive" CHECK ("seed_volume_value" IS NULL OR "seed_volume_value" > 0);--> statement-breakpoint
ALTER TABLE "send" ADD CONSTRAINT "send_seed_volume_percent_max" CHECK ("seed_volume_mode" IS NULL OR "seed_volume_mode" <> 'percent' OR "seed_volume_value" <= 100);--> statement-breakpoint
ALTER TABLE "send" ADD CONSTRAINT "send_seed_volume_both_required" CHECK (
  ("audience_scope" <> 'both' AND "seed_volume_mode" IS NULL AND "seed_volume_value" IS NULL)
  OR ("audience_scope" = 'both' AND "seed_volume_mode" IS NOT NULL AND "seed_volume_value" IS NOT NULL)
);--> statement-breakpoint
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
    OR NEW.seed_volume_mode IS DISTINCT FROM OLD.seed_volume_mode
    OR NEW.seed_volume_value IS DISTINCT FROM OLD.seed_volume_value
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.id IS DISTINCT FROM OLD.id
  THEN
    RAISE EXCEPTION 'send can only be edited while status is draft';
  END IF;
  RETURN NEW;
END;
$$;
