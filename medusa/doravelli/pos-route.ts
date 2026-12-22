
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { IInventoryService } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { randomUUID } from "node:crypto"
const S="doravelli_sales",L="doravelli_sale_lines",M="doravelli_stock_movements",F="doravelli_finance",P="doravelli_purchases"
class InputError extends Error{}
function check(v:unknown,msg:string):asserts v{if(!v)throw new InputError(msg)}
function str(v:unknown,max:number,required=false){check(v==null||typeof v==="string","Campo inválido.");const s=String(v??"").trim();check(s.length<=max&&(!required||s.length>0),"Preencha os dados solicitados.");return s}
function int(v:unknown,min:number,max:number){check(typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max,"Valor ou quantidade inválida.");return v}
function day(v:unknown){check(typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v),"Data inválida.");const d=new Date(v+"T12:00:00Z");check(!isNaN(d.getTime())&&d.toISOString().slice(0,10)===v,"Data inválida.");return v}
const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())
function auth(req:AuthenticatedMedusaRequest,res:MedusaResponse){res.setHeader("Cache-Control","private, no-store");if(req.auth_context?.actor_type!=="user"||!req.auth_context.actor_id){res.status(401).json({message:"Acesso administrativo necessário."});return false}return true}
type Item={variant_id:string;product_id:string;product_name:string;variant_name:string;sku:string;thumbnail:string|null;unit_cents:number;cost_cents:number|null;level_id:string;inventory_item_id:string;location_id:string;location_name:string;stocked:number;reserved:number;available:number;metadata:Record<string,unknown>|null;is_test:boolean}
function price(v:any){const p=(v.price_set?.prices||[]).find((p:any)=>String(p.currency_code).toLowerCase()==="brl"&&!p.price_list_id&&p.min_quantity==null&&p.max_quantity==null&&!(p.price_rules||[]).length);const n=Number(p?.amount);return Number.isFinite(n)&&n>0&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001?Math.round(n*100):null}
async function catalog(req:AuthenticatedMedusaRequest,pg:any,loc:string,test:boolean,q:string,variantIds?:string[]):Promise<Item[]>{
  let pq=pg("product as p").whereNull("p.deleted_at").select("p.id").whereRaw(test?"p.title ILIKE 'TESTE INTERNO%'":"p.title NOT ILIKE 'TESTE INTERNO%'")
  if(!test)pq=pq.where("p.status","published")
  if(variantIds)pq=pq.whereIn("p.id",pg("product_variant").whereIn("id",variantIds).whereNull("deleted_at").select("product_id"))
  else if(q)pq=pq.where((b:any)=>b.whereILike("p.title","%"+q+"%").orWhereIn("p.id",pg("product_variant").whereNull("deleted_at").whereILike("sku","%"+q+"%").select("product_id")))
  const ids:string[]=(await pq.orderBy("p.title").limit(100)).map((p:any)=>String(p.id))
  if(!ids.length)return []
  const query=req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const {data}=await query.graph({entity:"product",fields:["id","title","thumbnail","status","variants.id","variants.title","variants.sku","variants.manage_inventory","variants.price_set.prices.*","variants.price_set.prices.price_rules.id","variants.inventory_items.required_quantity","variants.inventory_items.inventory.id"],filters:{id:ids}})
  const variants=(data as unknown as any[]).flatMap(p=>(p.variants||[]).map((v:any)=>({p,v}))).filter(({v})=>!variantIds||variantIds.includes(v.id))
  const eligible=variants.filter(({v})=>v.manage_inventory&&v.inventory_items?.length===1&&Number(v.inventory_items[0].required_quantity)===1&&v.inventory_items[0].inventory?.id&&price(v)!==null)
  const inventoryIds=eligible.map(({v})=>v.inventory_items[0].inventory.id)
  if(!inventoryIds.length)return []
  const [levels,settings]=await Promise.all([
    pg("inventory_level as l").join("stock_location as s","s.id","l.location_id").whereNull("l.deleted_at").whereNull("s.deleted_at").whereIn("l.inventory_item_id",inventoryIds).where("l.location_id",loc).select("l.*","s.name as location_name"),
    pg("doravelli_variant_settings").whereIn("variant_id",eligible.map(({v})=>v.id))
  ])
  return eligible.flatMap(({p,v})=>{const lv=levels.find((l:any)=>l.inventory_item_id===v.inventory_items[0].inventory.id);if(!lv)return [];const st=Number(lv.stocked_quantity),rs=Number(lv.reserved_quantity);if(!Number.isSafeInteger(st)||!Number.isSafeInteger(rs)||st<0||rs<0)return [];return [{variant_id:v.id,product_id:p.id,product_name:p.title,variant_name:v.title,sku:v.sku||"",thumbnail:p.thumbnail||null,unit_cents:price(v)!,cost_cents:settings.find((s:any)=>s.variant_id===v.id)?.cost_cents??null,level_id:lv.id,inventory_item_id:lv.inventory_item_id,location_id:lv.location_id,location_name:lv.location_name,stocked:st,reserved:rs,available:Math.max(0,st-rs),metadata:lv.metadata,is_test:test}]})
}
async function dashboard(pg:any,days:number){
  const params=[days-1]
  const sales=await pg.raw("SELECT count(*)::int AS count,coalesce(sum(total_cents),0) AS revenue,coalesce(sum(discount_cents),0) AS discounts FROM doravelli_sales WHERE status='completed' AND NOT is_test AND (completed_at AT TIME ZONE 'America/Sao_Paulo')::date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - ?::int",params)
  const history=await pg.raw("SELECT d.day::date AS day,coalesce(sum(s.total_cents),0) AS revenue,count(s.id)::int AS count FROM generate_series((now() AT TIME ZONE 'America/Sao_Paulo')::date - ?::int,(now() AT TIME ZONE 'America/Sao_Paulo')::date, interval '1 day') AS d(day) LEFT JOIN doravelli_sales s ON (s.completed_at AT TIME ZONE 'America/Sao_Paulo')::date=d.day::date AND s.status='completed' AND NOT s.is_test GROUP BY d.day ORDER BY d.day",params)
  const finance=await pg.raw("SELECT kind,status,coalesce(sum(amount_cents),0) AS total FROM doravelli_finance WHERE NOT is_test AND status <> 'cancelled' AND (status='open' OR settlement_date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - ?::int) GROUP BY kind,status",params)
  const counts=await pg.raw("SELECT (SELECT count(*) FROM product WHERE deleted_at IS NULL AND title NOT ILIKE 'TESTE INTERNO%') AS products,(SELECT count(*) FROM doravelli_suppliers WHERE NOT is_test AND active) AS suppliers,(SELECT count(*) FROM doravelli_purchases WHERE NOT is_test AND status='open') AS purchases,(SELECT count(*) FROM doravelli_finance WHERE NOT is_test AND status='open' AND due_date < (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS overdue")
  const low=await pg.raw("SELECT pv.id,pv.sku,p.title,vs.minimum_stock,coalesce(sum(greatest(l.stocked_quantity-l.reserved_quantity,0)),0) AS available FROM doravelli_variant_settings vs JOIN product_variant pv ON pv.id=vs.variant_id AND pv.deleted_at IS NULL JOIN product p ON p.id=pv.product_id AND p.deleted_at IS NULL LEFT JOIN inventory_item i ON i.sku=pv.sku AND i.deleted_at IS NULL LEFT JOIN inventory_level l ON l.inventory_item_id=i.id AND l.deleted_at IS NULL WHERE p.title NOT ILIKE 'TESTE INTERNO%' AND pv.manage_inventory AND vs.minimum_stock IS NOT NULL GROUP BY pv.id,pv.sku,p.title,vs.minimum_stock HAVING coalesce(sum(greatest(l.stocked_quantity-l.reserved_quantity,0)),0)<=vs.minimum_stock ORDER BY available,p.title LIMIT 20")
  const recent=await pg(S).where({status:"completed",is_test:false}).orderBy("completed_at","desc").limit(8).select("number","total_cents","payment_method","completed_at")
  const top=await pg.raw("SELECT sl.product_name, sum(sl.quantity) AS units, sum(sl.quantity*sl.unit_cents) AS gross FROM doravelli_sale_lines sl JOIN doravelli_sales s ON s.id=sl.sale_id WHERE s.status='completed' AND NOT s.is_test AND (s.completed_at AT TIME ZONE 'America/Sao_Paulo')::date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - ?::int GROUP BY sl.product_name ORDER BY units DESC LIMIT 5",params)
  return {sales:sales.rows[0],history:history.rows,finance:finance.rows,counts:counts.rows[0],low:low.rows,recent,top:top.rows,days}
}
export async function GET(req:AuthenticatedMedusaRequest,res:MedusaResponse){
  if(!auth(req,res))return
  const pg=req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  try{
    if(req.query.view==="dashboard"){const n=Number(req.query.days);return res.json(await dashboard(pg,[7,30,90].includes(n)?n:30))}
    const test=req.query.tests==="1",q=typeof req.query.q==="string"?req.query.q.trim().slice(0,100):""
    const locations:{id:string;name:string}[]=await pg("stock_location").whereNull("deleted_at").orderBy("name").select("id","name")
    const loc=typeof req.query.location_id==="string"?req.query.location_id:locations[0]?.id
    const items=loc?await catalog(req,pg,loc,test,q):[]
    const sales=await pg(S).where({status:"completed",is_test:test}).orderBy("completed_at","desc").limit(50)
    const lines:any[]=sales.length?await pg(L).whereIn("sale_id",sales.map(s=>s.id)):[]
    return res.json({locations,location_id:loc,items:items.map(({metadata,...i})=>i),sales:sales.map(s=>({...s,lines:lines.filter(l=>l.sale_id===s.id)}))})
  }catch(e){req.scope.resolve(ContainerRegistrationKeys.LOGGER).warn("[doravelli] POS GET: "+String(e));return res.status(500).json({message:"Não foi possível carregar os dados."})}
}
export async function POST(req:AuthenticatedMedusaRequest,res:MedusaResponse){
  if(!auth(req,res))return
  const pg=req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION),actor=req.auth_context.actor_id
  try{
    const b=req.body as Record<string,any>|undefined
    check(b&&b.confirmed===true,"Confirme o pagamento presencial antes de concluir.")
    const id=str(b.request_id,36,true),loc=str(b.location_id,100,true),test=b.is_test===true
    check(/^[a-f0-9-]{36}$/i.test(id),"Identificador inválido.")
    const prior=await pg(S).where({id}).first()
    if(prior){check(prior.created_by===actor,"Venda não disponível.");if(prior.status==="completed")return res.json({sale:prior});return res.status(409).json({message:prior.status==="failed"?"Venda não concluída. Inicie uma nova venda após conferir o estoque.":"Venda em processamento. Confira o histórico.",retry_new:prior.status==="failed"})}
    check(Array.isArray(b.lines)&&b.lines.length>0&&b.lines.length<=50,"Inclua entre 1 e 50 itens.")
    const lines=b.lines.map((l:any)=>({variant_id:str(l.variant_id,100,true),quantity:int(l.quantity,1,100000),unit_cents:int(l.unit_cents,1,100000000000)}))
    check(new Set(lines.map((l:any)=>l.variant_id)).size===lines.length,"Não repita variantes.")
    const method=str(b.payment_method,20,true);check(["Dinheiro","Pix","Débito","Crédito"].includes(method),"Selecione uma forma de pagamento.")
    const due=method==="Dinheiro"||method==="Pix"?today():day(b.due_date),discount=int(b.discount_cents??0,0,100000000000),customer=str(b.customer_name,150)
    const items=await catalog(req,pg,loc,test,"",lines.map((l:any)=>l.variant_id));check(items.length===lines.length,"Produto indisponível ou sem preço/estoque gerenciado.")
    check(new Set(items.map(i=>i.level_id)).size===items.length,"Variantes compartilham um item de estoque. Separe em vendas distintas.")
    const subtotal=lines.reduce((sum:number,l:any)=>sum+l.quantity*l.unit_cents,0);int(subtotal,1,100000000000);check(discount<subtotal,"Desconto deve ser menor que o total.")
    for(const l of lines){const i=items.find(x=>x.variant_id===l.variant_id)!;check(i.unit_cents===l.unit_cents,"Preço alterado. Atualize os itens antes de vender.");check(l.quantity<=i.available,"Estoque insuficiente para "+i.product_name+".")}
    const user=await pg("user").where({id:actor}).select("first_name","last_name","email").first()
    const actorName=[user?.first_name,user?.last_name].filter(Boolean).join(" ")||user?.email||actor
    const updates=await pg.transaction(async trx=>{
      await trx(S).insert({id,status:"processing",location_id:loc,location_name:items[0].location_name,customer_name:customer,subtotal_cents:subtotal,discount_cents:discount,total_cents:subtotal-discount,payment_method:method,due_date:due,is_test:test,created_by:actor})
      const updates:{inventory_item_id:string;location_id:string;stocked_quantity:number;metadata:Record<string,unknown>}[]=[]
      for(const i of items.sort((a,b)=>a.level_id.localeCompare(b.level_id))){
        const l=lines.find((l:any)=>l.variant_id===i.variant_id);check(l,"Item da venda não encontrado.");const mid=randomUUID(),after=i.stocked-l.quantity
        await trx(M).insert({id:mid,level_id:i.level_id,item_id:i.inventory_item_id,location_id:loc,sku:i.sku,item_title:i.product_name,location_name:i.location_name,direction:"saida",quantity:l.quantity,previous_stock:i.stocked,resulting_stock:after,reason:"Venda presencial",note:(test?"TESTE INTERNO - ":"")+"Venda PDV "+id,actor_id:actor,actor_name:actorName,status:"pending"})
        await trx(L).insert({id:randomUUID(),sale_id:id,variant_id:i.variant_id,level_id:i.level_id,sku:i.sku,product_name:i.product_name,variant_name:i.variant_name,quantity:l.quantity,unit_cents:i.unit_cents,cost_cents:i.cost_cents,movement_id:mid})
        updates.push({inventory_item_id:i.inventory_item_id,location_id:loc,stocked_quantity:after,metadata:{...(i.metadata||{}),doravelli_movement_id:mid}})
      }
      return updates
    })
    try{
      const inv:IInventoryService=req.scope.resolve(Modules.INVENTORY);await inv.updateInventoryLevels(updates)
      const sale=await pg(S).where({id,status:"completed"}).first();check(sale,"Venda não confirmada.")
      return res.json({sale})
    }catch(e){
      const status=await pg.transaction(async trx=>{
        const s=await trx(S).where({id}).forUpdate().first();if(s?.status==="completed")return "completed"
        const ls=await trx(L).where({sale_id:id});const mids=ls.map(l=>l.movement_id)
        if(await trx(M).whereIn("id",mids).where({status:"completed"}).first())return "partial"
        await trx(M).whereIn("id",mids).where({status:"pending"}).update({status:"failed"})
        await trx(S).where({id,status:"processing"}).update({status:"failed"});return "failed"
      })
      if(status==="completed")return res.json({sale:await pg(S).where({id}).first()})
      req.scope.resolve(ContainerRegistrationKeys.LOGGER).warn("[doravelli] POS sale failed: "+String(e))
      return res.status(409).json({message:status==="partial"?"Venda requer conferência. Não repita.":"Venda não concluída. Consulte o estoque e tente novamente.",retry_new:status==="failed"})
    }
  }catch(e){if(e instanceof InputError)return res.status(409).json({message:e.message});req.scope.resolve(ContainerRegistrationKeys.LOGGER).warn("[doravelli] POS: "+String(e));return res.status(500).json({message:"Não foi possível concluir. Confira o histórico antes de repetir."})}
}
