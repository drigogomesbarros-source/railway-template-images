import { configureStoreSearch, defineMiddlewares } from '@medusajs/framework/http'
import type { MedusaRequest, MedusaResponse, MedusaNextFunction } from '@medusajs/framework/http'
import { ContainerRegistrationKeys, MedusaError } from '@medusajs/framework/utils'

type RecordBody = Record<string, unknown>
type Mode = 'product' | 'variant' | 'product-batch' | 'variant-batch'

function record(value: unknown): value is RecordBody {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function variantsFor(body: RecordBody, mode: Mode): RecordBody[] {
  const list = (value: unknown) => Array.isArray(value) ? value.filter(record) : []
  switch (mode) {
    case 'product': return list(body.variants)
    case 'variant': return [body]
    case 'product-batch': return list(body.create).flatMap(p => list(p.variants))
    case 'variant-batch': return list(body.create)
  }
}

function generateSku(mode: Mode) {
  return async (req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) => {
    try {
      // The core validators may run before or after a custom middleware.
      // Use the validated payload when available, otherwise let core validation
      // validate the augmented request body.
      const body = record(req.validatedBody) ? req.validatedBody : req.body
      if (!record(body)) return next()
      const variants = variantsFor(body, mode)
      if (!variants.length) return next()
      const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
      for (const variant of variants) {
        const entered = typeof variant.sku === 'string' ? variant.sku.trim() : ''
        if (entered && /^DOR-/i.test(entered)) {
          throw new MedusaError(MedusaError.Types.INVALID_DATA,
            'O prefixo DOR- é reservado ao SKU automático. Deixe o campo SKU em branco.')
        }
        if (entered) continue
        // Keep invalid non-string input for native validation instead of hiding it.
        if (variant.sku != null && typeof variant.sku !== 'string') continue
        while (true) {
          const result = await pg.raw("SELECT nextval('public.doravelli_sku_seq')::text AS value")
          const sku = 'DOR-' + String(result.rows[0].value).padStart(6, '0')
          // Also avoid pre-existing and soft-deleted product/inventory records.
          const [product, inventory] = await Promise.all([
            pg('product_variant').where({ sku }).first('id'),
            pg('inventory_item').where({ sku }).first('id'),
          ])
          if (!product && !inventory) {
            variant.sku = sku
            break
          }
        }
      }
      next()
    } catch (error) {
      next(error)
    }
  }
}

export default defineMiddlewares({
  routes: [
    { method: ['POST'], matcher: '/admin/products', middlewares: [generateSku('product')] },
    { method: ['POST'], matcher: '/admin/products/:id/variants', middlewares: [generateSku('variant')] },
    { method: ['POST'], matcher: '/admin/products/batch', middlewares: [generateSku('product-batch')] },
    { method: ['POST'], matcher: '/admin/products/:id/variants/batch', middlewares: [generateSku('variant-batch')] },
    {
      method: ['POST'],
      matcher: '/store/search',
      middlewares: [
        configureStoreSearch({ allowed_indexes: { product: true } }),
      ],
    },
  ],
})
