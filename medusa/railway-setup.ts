import { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

// Runs before every start on Railway (see railway-start.sh), after the migrations, which seed the starter store
// on an empty database (dtc-starter's src/migration-scripts/initial-data-seed.ts).
// Sets the publishable API key's token to MEDUSA_PUBLISHABLE_KEY, a value generated at deploy, so the storefront
// can be built with it before the backend has ever run. Publishable keys aren't secret: they only scope storefront
// requests to a sales channel. The module API can't change a token, so this updates the row directly.
export default async function railwaySetup({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);

  // Persistent, concurrency-safe allocator; never reset on redeploy.
  await pg.transaction(async (trx) => {
    await trx.raw("SELECT pg_advisory_xact_lock(420261222::bigint)");
    await trx.raw("CREATE SEQUENCE IF NOT EXISTS public.doravelli_sku_seq AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE");
    await trx.raw("CREATE TABLE IF NOT EXISTS public.doravelli_variant_settings (variant_id text PRIMARY KEY, cost_cents integer CHECK (cost_cents >= 0), minimum_stock integer CHECK (minimum_stock >= 0), updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL)");

    await trx.raw(`
      CREATE TABLE IF NOT EXISTS public.doravelli_stock_movements (
        id text PRIMARY KEY,
        level_id text NOT NULL,
        item_id text NOT NULL,
        location_id text NOT NULL,
        sku text,
        item_title text,
        location_name text,
        direction text NOT NULL CHECK (direction IN ('entrada','saida')),
        quantity numeric NOT NULL CHECK (quantity > 0),
        previous_stock numeric NOT NULL,
        resulting_stock numeric NOT NULL,
        reason text NOT NULL,
        note text,
        actor_id text,
        actor_name text,
        status text NOT NULL CHECK (status IN ('pending','completed','failed')),
        created_at timestamptz NOT NULL DEFAULT now(),
        completed_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS doravelli_stock_movements_history_idx
        ON public.doravelli_stock_movements (completed_at DESC) WHERE status='completed';
      CREATE OR REPLACE FUNCTION public.doravelli_record_inventory_change() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE marker text; prior_marker text; pending public.doravelli_stock_movements%ROWTYPE;
      BEGIN
        marker := NEW.metadata::jsonb ->> 'doravelli_movement_id';
        prior_marker := OLD.metadata::jsonb ->> 'doravelli_movement_id';
        IF marker IS NOT NULL AND marker IS DISTINCT FROM prior_marker THEN
          SELECT * INTO pending FROM public.doravelli_stock_movements WHERE id=marker AND status='pending' FOR UPDATE;
          IF FOUND THEN
            IF pending.level_id <> NEW.id OR pending.item_id <> NEW.inventory_item_id
               OR pending.location_id <> NEW.location_id OR pending.previous_stock <> OLD.stocked_quantity
               OR pending.resulting_stock <> NEW.stocked_quantity
               OR NEW.stocked_quantity < 0 OR (pending.direction='saida' AND NEW.stocked_quantity < NEW.reserved_quantity)
               OR (pending.direction='entrada' AND NEW.stocked_quantity - OLD.stocked_quantity <> pending.quantity)
               OR (pending.direction='saida' AND OLD.stocked_quantity - NEW.stocked_quantity <> pending.quantity)
            THEN
              RAISE EXCEPTION 'DORAVELLI_STOCK_CONFLICT: saldo mudou ou quantidade insuficiente';
            END IF;
            UPDATE public.doravelli_stock_movements SET status='completed', completed_at=now() WHERE id=marker;
            RETURN NEW;
          END IF;
          IF EXISTS (SELECT 1 FROM public.doravelli_stock_movements WHERE id=marker AND status='failed') THEN
            RAISE EXCEPTION 'DORAVELLI_MOVEMENT_EXPIRED';
          END IF;
        END IF;
        IF NEW.stocked_quantity IS DISTINCT FROM OLD.stocked_quantity THEN
          INSERT INTO public.doravelli_stock_movements
          (id,level_id,item_id,location_id,sku,item_title,location_name,direction,quantity,previous_stock,resulting_stock,reason,status,completed_at)
          SELECT gen_random_uuid()::text,NEW.id,NEW.inventory_item_id,NEW.location_id,i.sku,i.title,l.name,
            CASE WHEN NEW.stocked_quantity>OLD.stocked_quantity THEN 'entrada' ELSE 'saida' END,
            abs(NEW.stocked_quantity-OLD.stocked_quantity),OLD.stocked_quantity,NEW.stocked_quantity,'Ajuste externo / sistema','completed',now()
          FROM (SELECT 1) AS x
          LEFT JOIN public.inventory_item i ON i.id=NEW.inventory_item_id
          LEFT JOIN public.stock_location l ON l.id=NEW.location_id;
        END IF;
        RETURN NEW;
      END;
      $$;
      DROP TRIGGER IF EXISTS doravelli_inventory_history ON public.inventory_level;
      CREATE TRIGGER doravelli_inventory_history AFTER UPDATE ON public.inventory_level
        FOR EACH ROW EXECUTE FUNCTION public.doravelli_record_inventory_change();

      CREATE TABLE IF NOT EXISTS doravelli_suppliers (
        id text PRIMARY KEY, name text NOT NULL, document text, contact text, email text, phone text, address text, notes text,
        active boolean NOT NULL DEFAULT true, is_test boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL
      );
      CREATE TABLE IF NOT EXISTS doravelli_purchases (
        id text PRIMARY KEY, supplier_id text NOT NULL REFERENCES doravelli_suppliers(id), supplier_name text NOT NULL,
        status text NOT NULL CHECK(status IN ('open','receiving','received','cancelled')),
        total_cents bigint NOT NULL CHECK(total_cents>0), due_date date NOT NULL, reference text, notes text,
        is_test boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
        receiving_at timestamptz, received_at timestamptz, received_by text
      );
      CREATE TABLE IF NOT EXISTS doravelli_purchase_lines (
        id text PRIMARY KEY, purchase_id text NOT NULL REFERENCES doravelli_purchases(id), level_id text NOT NULL,
        sku text, item_title text, location_name text, quantity integer NOT NULL CHECK(quantity>0),
        unit_cents bigint NOT NULL CHECK(unit_cents>0), movement_id text UNIQUE, UNIQUE(purchase_id,level_id)
      );
      CREATE TABLE IF NOT EXISTS doravelli_finance (
        id text PRIMARY KEY, purchase_id text UNIQUE REFERENCES doravelli_purchases(id),
        kind text NOT NULL CHECK(kind IN ('payable','receivable')), title text NOT NULL, category text NOT NULL,
        amount_cents bigint NOT NULL CHECK(amount_cents>0), due_date date NOT NULL,
        status text NOT NULL CHECK(status IN ('open','settled','cancelled')), settlement_date date, payment_method text,
        notes text, is_test boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
        created_by text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text
      );
      CREATE INDEX IF NOT EXISTS doravelli_finance_due_idx ON doravelli_finance(status,due_date);
      CREATE INDEX IF NOT EXISTS doravelli_purchase_supplier_idx ON doravelli_purchases(supplier_id);
      CREATE OR REPLACE FUNCTION doravelli_finish_purchase_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE pid text; p doravelli_purchases%ROWTYPE;
      BEGIN
        IF NEW.status <> 'completed' OR OLD.status = 'completed' THEN RETURN NEW; END IF;
        SELECT purchase_id INTO pid FROM doravelli_purchase_lines WHERE movement_id=NEW.id;
        IF NOT FOUND THEN RETURN NEW; END IF;
        SELECT * INTO p FROM doravelli_purchases WHERE id=pid FOR UPDATE;
        IF p.status <> 'receiving' THEN RAISE EXCEPTION 'DORAVELLI_RECEIPT_STATE'; END IF;
        IF NOT EXISTS (
          SELECT 1 FROM doravelli_purchase_lines pl
          LEFT JOIN doravelli_stock_movements m ON m.id=pl.movement_id
          WHERE pl.purchase_id=pid AND (m.status IS DISTINCT FROM 'completed')
        ) THEN
          UPDATE doravelli_purchases SET status='received',received_at=now() WHERE id=pid;
          INSERT INTO doravelli_finance(id,purchase_id,kind,title,category,amount_cents,due_date,status,notes,is_test,created_by)
          VALUES ('purchase-'||pid,pid,'payable','Compra - '||p.supplier_name,'Mercadorias',p.total_cents,p.due_date,'open',p.reference,p.is_test,coalesce(p.received_by,p.created_by));
        END IF;
        RETURN NEW;
      END;
      $$;
      DROP TRIGGER IF EXISTS doravelli_complete_purchase ON doravelli_stock_movements;
      CREATE TRIGGER doravelli_complete_purchase AFTER UPDATE OF status ON doravelli_stock_movements
        FOR EACH ROW EXECUTE FUNCTION doravelli_finish_purchase_receipt();

    `);
  });
  logger.info("[doravelli] SKU sequence, private settings and stock movement history ready");

  const wanted = process.env.MEDUSA_PUBLISHABLE_KEY;
  if (!wanted) return;
  const { data: keys } = await query.graph({ entity: "api_key", fields: ["id", "token"], filters: { type: "publishable" } });
  const key = keys[0];
  if (!key) {
    logger.warn("[railway] no publishable API key found; create one in the admin under Settings > Publishable API Keys");
    return;
  }
  if (key.token !== wanted) {
    await pg("api_key").where({ id: key.id }).update({ token: wanted, redacted: `${wanted.slice(0, 6)}***${wanted.slice(-3)}` });
    logger.info("[railway] publishable API key set to MEDUSA_PUBLISHABLE_KEY");
  }
}
