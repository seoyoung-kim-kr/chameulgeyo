-- 목적별 예산 (2026-12-07, 4차 계획). 추가만 한다: months.emergency_amount 는 남기고 두는 돈 합계를 계속 적는다.
CREATE TABLE "buckets" (
	"id" serial PRIMARY KEY NOT NULL,
	"month_id" integer NOT NULL,
	"name" varchar(20) NOT NULL,
	"amount" integer NOT NULL,
	"kind" varchar(5) NOT NULL,
	"sort" integer NOT NULL,
	CONSTRAINT "buckets_amount_nonneg" CHECK ("buckets"."amount" >= 0),
	CONSTRAINT "buckets_kind" CHECK ("buckets"."kind" in ('keep', 'spend'))
);
--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "bucket_id" integer;--> statement-breakpoint
ALTER TABLE "buckets" ADD CONSTRAINT "buckets_month_id_months_id_fk" FOREIGN KEY ("month_id") REFERENCES "public"."months"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "buckets_month_idx" ON "buckets" USING btree ("month_id");--> statement-breakpoint
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_bucket_id_buckets_id_fk" FOREIGN KEY ("bucket_id") REFERENCES "public"."buckets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- 기존 예비비를 주기마다 '두는 돈' 통 한 줄로 옮긴다 (0원이어도 넣어 화면이 전과 같게 보인다)
INSERT INTO "buckets" ("month_id", "name", "amount", "kind", "sort")
SELECT "id", '예비비', "emergency_amount", 'keep', 0 FROM "months";
