CREATE TABLE "template_test_recipient" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" "citext" NOT NULL,
	"email_type" "email_type" NOT NULL,
	"offer_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "template_test_recipient" ADD CONSTRAINT "template_test_recipient_offer_id_offer_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_test_recipient" ADD CONSTRAINT "template_test_recipient_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "template_test_recipient_offer_email_unique" ON "template_test_recipient" USING btree ("email_type","offer_id","email") WHERE "offer_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "template_test_recipient_default_email_unique" ON "template_test_recipient" USING btree ("email_type","email") WHERE "offer_id" IS NULL;--> statement-breakpoint
CREATE INDEX "template_test_recipient_lookup_idx" ON "template_test_recipient" USING btree ("email_type","offer_id","created_at");
