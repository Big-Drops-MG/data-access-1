CREATE TABLE "template_asset" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"template_id" uuid,
	"alias" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"s3_key" text NOT NULL,
	"public_url" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "template_asset_size_positive" CHECK ("size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "template_asset" ADD CONSTRAINT "template_asset_template_id_template_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."template"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_asset" ADD CONSTRAINT "template_asset_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "template_asset_s3_key_unique" ON "template_asset" USING btree ("s3_key");--> statement-breakpoint
CREATE INDEX "template_asset_created_at_idx" ON "template_asset" USING btree ("created_at" DESC);--> statement-breakpoint
CREATE INDEX "template_asset_template_created_at_idx" ON "template_asset" USING btree ("template_id","created_at" DESC);
