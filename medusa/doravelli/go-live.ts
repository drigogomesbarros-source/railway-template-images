import { ExecArgs, IAuthModuleService } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { deleteProductsWorkflow, deleteInventoryItemWorkflow } from "@medusajs/medusa/core-flows"

const schema="doravelli_golive_archive_20261222"
const custom=["doravelli_sale_lines","doravelli_sales","doravelli_finance","doravelli_purchase_lines","doravelli_purchases","doravelli_suppliers","doravelli_stock_movements","doravelli_variant_settings"]
const allowedProducts=["prod_01MAFEPESZ8S4KY0G47AJKP08M","prod_01MAFHVMQPBTKFTSQN1K3ES0TB"]
export async function initialGoLive(container:ExecArgs["container"]){
 if(process.env.DORAVELLI_INITIAL_CLEANUP!=="2026-12-22-launch-v1")return
 const pg=container.resolve(ContainerRegistrationKeys.PG_CONNECTION)
 const logger=container.resolve(ContainerRegistrationKeys.LOGGER)
 const email=process.env.MEDUSA_ADMIN_EMAIL
 const password=process.env.MEDUSA_ADMIN_PASSWORD
 if(!email||!password)throw Error("Doravelli: credenciais administrativas ausentes.")
 const completed=await pg.raw("SELECT to_regclass('doravelli_golive_archive_20261222.completed') AS name")
 if(completed.rows[0].name){logger.info("[doravelli] Go-live cleanup previously completed; skipping");return}
 const user=await pg("user").where({email}).whereNull("deleted_at").first()
 if(!user)throw Error("Doravelli: administrador esperado não encontrado.")
 const auth:IAuthModuleService=container.resolve(Modules.AUTH)
 let verified=await auth.authenticate("emailpass",{body:{email,password}})
 if(!verified.success){
   const changed=await auth.updateProvider("emailpass",{entity_id:email,password})
   if(!changed.success)throw Error("Doravelli: não foi possível configurar a senha.")
   verified=await auth.authenticate("emailpass",{body:{email,password}})
 }
 if(!verified.success||verified.authIdentity?.app_metadata?.user_id!==user.id)throw Error("Doravelli: autenticação administrativa não confirmada.")
 logger.info("[doravelli] Requested administrator credentials verified")
 const products=await pg("product").whereNull("deleted_at").select("id","title")
 if(products.some(p=>!allowedProducts.includes(p.id)))throw Error("Doravelli: catálogo mudou; limpeza interrompida.")
 const orders=await pg("order").whereNull("deleted_at").select("id").limit(1)
 const customers=await pg("customer").whereNull("deleted_at").select("id").limit(1)
 if(orders.length||customers.length)throw Error("Doravelli: pedidos ou clientes encontrados; limpeza interrompida.")
 const inventory=await pg("inventory_item").whereNull("deleted_at").select("id","sku")
 if(inventory.some(i=>i.id!=="iitem_01MAFHVN6DEH4M3SWP4M5060VR"))throw Error("Doravelli: inventário mudou; limpeza interrompida.")
 for(const name of ["doravelli_sales","doravelli_finance","doravelli_purchases","doravelli_suppliers"]){
   const actual=await pg(name).where({is_test:false}).select("id").limit(1)
   if(actual.length)throw Error("Doravelli: registros reais encontrados; limpeza interrompida.")
 }
 // Snapshot of current operational tables, kept in a private schema and never exposed through API.
 await pg.transaction(async trx=>{
   await trx.raw("SELECT pg_advisory_xact_lock(420261223::bigint)")
   await trx.raw("CREATE SCHEMA IF NOT EXISTS doravelli_golive_archive_20261222")
   await trx.raw("REVOKE ALL ON SCHEMA doravelli_golive_archive_20261222 FROM PUBLIC")
   const names=await trx("information_schema.tables").where({table_schema:"public",table_type:"BASE TABLE"}).select("table_name")
   for(const row of names){
     const n=String(row.table_name)
     if(!/^(doravelli_|product|inventory|price|.*product_variant.*|.*inventory_item.*)/.test(n))continue
     // Only identifiers read from the database catalog are used and quoted by Knex.
     await trx.raw("CREATE TABLE IF NOT EXISTS ??.?? AS TABLE public.??",[schema,n,n])
   }
 })
 // Native workflows delete links, variants and managed inventory safely.
 if(products.length)await deleteProductsWorkflow(container).run({input:{ids:products.map(p=>p.id)}})
 const remaining=await pg("inventory_item").whereNull("deleted_at").select("id")
 if(remaining.length)await deleteInventoryItemWorkflow(container).run({input:remaining.map(i=>i.id)})
 await pg.transaction(async trx=>{
   for(const name of custom)await trx(name).del()
   // Restart sale and SKU numbering after all active operational records were removed.
   await trx.raw("ALTER SEQUENCE public.doravelli_sale_seq RESTART WITH 1")
   await trx.raw("ALTER SEQUENCE public.doravelli_sku_seq RESTART WITH 1")
   const checks:Record<string,number>={}
   for(const name of custom){const r=await trx(name).count("* as n").first();checks[name]=Number(r?.n||0)}
   for(const name of ["product","product_variant","inventory_item","inventory_level","order","customer"]){
     const r=await trx(name).whereNull("deleted_at").count("* as n").first();checks[name]=Number(r?.n||0)
   }
   if(Object.values(checks).some(v=>v!==0))throw Error("Doravelli: saldos não zerados.")
   await trx.raw("CREATE TABLE doravelli_golive_archive_20261222.completed (completed_at timestamptz DEFAULT now(), counts jsonb NOT NULL)")
   await trx("doravelli_golive_archive_20261222.completed").insert({counts:JSON.stringify(checks)})
   logger.info("[doravelli] Go-live cleanup verified: "+JSON.stringify(checks))
 })
}
