CREATE TABLE "fbl_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text DEFAULT 'pending' NOT NULL,
	"from_addr" text,
	"subject" text,
	"html" text,
	"text" text,
	"raw" text NOT NULL,
	"error" text,
	CONSTRAINT "fbl_messages_kind_check" CHECK ("kind" IN ('pending', 'inbox', 'complaint'))
);
--> statement-breakpoint
CREATE TABLE "fbl_complaints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"feedback_type" text,
	"arrival_date" text,
	"source_ip" text,
	"reported_domain" text,
	"dkim_domain" text,
	"original_message_id" text,
	"eh_id" text,
	"suppressed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "fbl_complaints" ADD CONSTRAINT "fbl_complaints_message_id_fbl_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."fbl_messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fbl_messages_kind_received_at_idx" ON "fbl_messages" USING btree ("kind","received_at" DESC);--> statement-breakpoint
CREATE INDEX "fbl_complaints_message_id_idx" ON "fbl_complaints" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "fbl_complaints_eh_id_idx" ON "fbl_complaints" USING btree ("eh_id");
