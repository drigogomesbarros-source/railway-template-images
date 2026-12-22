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
