import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

type Price = { amount: number | string; currency_code: string; price_list_id?: string | null; min_quantity?: number | null; max_quantity?: number | null; price_rules?: { id: string }[] }
type Level = { location_id: string; stocked_quantity: number | string; reserved_quantity: number | string }
type Item = { required_quantity: number | string; inventory?: { location_levels?: Level[] } }
type Variant = { id: string; title: string; sku?: string; manage_inventory: boolean; allow_backorder: boolean; price_set?: { prices?: Price[] }; inventory_items?: Item[] }
type Settings = { variant_id: string; cost_cents: number | null; minimum_stock: number | null }

const TABLE = "doravelli_variant_settings"
function authorize(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  if (req.auth_context?.actor_type !== "user" || !req.auth_context.actor_id) {
    res.status(401).json({ message: "Acesso administrativo necessário." })
    return false
  }
  return true
}
function available(v: Variant): number | null {
  if (!v.manage_inventory) return null
  const items = v.inventory_items || []
  if (!items.length) return 0
  // Kits are limited by the scarcest component at each location.
  const locations = new Set(items.flatMap(i => (i.inventory?.location_levels || []).map(l => l.location_id)))
  let total = 0
  for (const location of locations) {
    const quantities = items.map(i => {
      const required = Number(i.required_quantity)
      const l = i.inventory?.location_levels?.find(l => l.location_id === location)
      if (!l || !Number.isFinite(required) || required <= 0) return 0
      const stocked = Number(l.stocked_quantity), reserved = Number(l.reserved_quantity)
      return Number.isFinite(stocked) && Number.isFinite(reserved) ? Math.max(0, Math.floor((stocked-reserved)/required)) : 0
    })
    total += Math.min(...quantities)
  }
  return total
}
function basePrice(v: Variant): number | null {
  const p = (v.price_set?.prices || []).find(p => p.currency_code.toLowerCase() === "brl" && !p.price_list_id &&
    p.min_quantity == null && p.max_quantity == null && !(p.price_rules || []).length)
  if (!p || !Number.isFinite(Number(p.amount))) return null
  return Number(p.amount)
}

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  if (!authorize(req,res)) return
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const { data } = await query.graph({
    entity: "product",
    fields: ["id", "variants.id", "variants.title", "variants.sku", "variants.manage_inventory", "variants.allow_backorder",
      "variants.price_set.prices.*", "variants.price_set.prices.price_rules.id",
      "variants.inventory_items.required_quantity", "variants.inventory_items.inventory.location_levels.location_id",
      "variants.inventory_items.inventory.location_levels.stocked_quantity", "variants.inventory_items.inventory.location_levels.reserved_quantity"],
    filters: { id: req.params.id },
  })
  const product = data[0] as unknown as { id: string; variants: Variant[] } | undefined
  if (!product) return res.status(404).json({ message: "Produto não encontrado." })
  const variants = product.variants || []
  const rows: Settings[] = variants.length ? await pg(TABLE).whereIn("variant_id", variants.map(v => v.id)).select("variant_id","cost_cents","minimum_stock") : []
  const settings = new Map(rows.map(r => [r.variant_id,r]))
  return res.json({ variants: variants.map(v => ({
    id: v.id, title: v.title, sku: v.sku, manage_inventory: v.manage_inventory, allow_backorder: v.allow_backorder,
    sale_price: basePrice(v), available_stock: available(v),
    cost_cents: settings.get(v.id)?.cost_cents ?? null,
    minimum_stock: settings.get(v.id)?.minimum_stock ?? null,
  })) })
}

function validInteger(value: unknown, max: number) {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max)
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  if (!authorize(req,res)) return
  const body = req.body as Partial<Settings> | undefined
  if (!body || typeof body.variant_id !== "string" || !validInteger(body.cost_cents, 2147483647) || !validInteger(body.minimum_stock, 2147483647)) {
    return res.status(400).json({ message: "Informe custo e estoque mínimo válidos, não negativos." })
  }
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({ entity: "product_variant", fields: ["id", "product_id"], filters: { id: body.variant_id, product_id: req.params.id } })
  if (!data.length) return res.status(404).json({ message: "Variante não encontrada neste produto." })
  const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const settings = { variant_id: body.variant_id, cost_cents: body.cost_cents, minimum_stock: body.minimum_stock, updated_at: new Date(), updated_by: req.auth_context.actor_id }
  await pg(TABLE).insert(settings).onConflict("variant_id").merge()
  return res.json({ variant_id: body.variant_id, cost_cents: body.cost_cents, minimum_stock: body.minimum_stock })
}
