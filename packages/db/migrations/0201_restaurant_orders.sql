CREATE TABLE "menu_items" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"assistant_id" text NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"price_cents" integer DEFAULT 0 NOT NULL,
	"sizes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extras" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allergens" text DEFAULT '' NOT NULL,
	"available" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" bigint DEFAULT nextval('row_version') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"assistant_id" text,
	"call_id" text,
	"number" integer NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"fulfillment" text NOT NULL,
	"customer_name" text DEFAULT '' NOT NULL,
	"customer_phone" text,
	"address" text,
	"payment" text,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allergies" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"total_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" bigint DEFAULT nextval('row_version') NOT NULL
);
--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_assistant_id_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_assistant_id_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."assistants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "menu_items_ws" ON "menu_items" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "menu_items_assistant" ON "menu_items" USING btree ("assistant_id","position");--> statement-breakpoint
CREATE INDEX "orders_ws" ON "orders" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_call" ON "orders" USING btree ("call_id");--> statement-breakpoint
create trigger menu_items_version before update on menu_items for each row execute function bump_row_version();--> statement-breakpoint
create trigger orders_version before update on orders for each row execute function bump_row_version();--> statement-breakpoint
create trigger menu_items_sync_delete after delete on menu_items referencing old table as old_rows for each statement execute function record_sync_delete();--> statement-breakpoint
create trigger orders_sync_delete after delete on orders referencing old table as old_rows for each statement execute function record_sync_delete();
