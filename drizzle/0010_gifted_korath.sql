CREATE TYPE "public"."tv_state" AS ENUM('idle', 'thinking', 'answer', 'referral');--> statement-breakpoint
CREATE TABLE "tv_messages" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tv_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"state" "tv_state" NOT NULL,
	"question" text,
	"answer" text,
	"office_name" varchar(255),
	"office_room" varchar(100),
	"office_hours" varchar(255),
	"audio_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "tv_messages_created_at_idx" ON "tv_messages" USING btree ("created_at");