
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { IInventoryService } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { randomUUID } from "node:crypto"
const S="doravelli_suppliers",P="doravelli_purchases",L="doravelli_purchase_lines",F="doravelli_finance",M="doravelli_stock_movements"
class InputError extends Error {}
function check(ok:unknown,msg:string):asserts ok {if(!ok)throw new InputError(msg)}
function str(v:unknown,max:number,required=false){check(v==null||typeof v==="string","Campo inválido.");const s=String(v??"").trim();check(s.length<=max&&(!required||s.length>0),"Preencha os campos obrigatórios e respeite o limite de caracteres.");return s}
function cents(v:unknown){check(typeof v==="number"&&Number.isSafeInteger(v)&&v>0&&v<=100000000000,"Informe um valor positivo válido.");return v}
function qty(v:unknown){check(typeof v==="number"&&Number.isSafeInteger(v)&&v>0&&v<=1000000,"Informe quantidade inteira positiva.");return v}
function day(v:unknown){check(typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v),"Informe uma data válida."); const d=new Date(v+"T12:00:00Z");check(!isNaN(d.getTime())&&d.toISOString().slice(0,10)===v,"Informe uma data válida.");return v}
function auth(req:AuthenticatedMedusaRequest,res:MedusaResponse){res.setHeader("Cache-Control","private, no-store");if(req.auth_context?.actor_type!=="user"||!req.auth_context.actor_id){res.status(401).json({message:"Acesso administrativo necessário."});return false}return true}
function levels(pg:any){return pg("inventory_level as v").join("inventory_item as i","i.id","v.inventory_item_id").join("stock_location as s","s.id","v.location_id").whereNull("v.deleted_at").whereNull("i.deleted_at").whereNull("s.deleted_at").select("v.id","v.inventory_item_id","v.location_id","v.stocked_quantity","v.metadata","i.sku","i.title as item_title","s.name as location_name",pg.raw("(SELECT p.title FROM product_variant pv JOIN product p ON p.id=pv.product_id WHERE pv.sku=i.sku AND pv.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY pv.id LIMIT 1) AS product_title"))}
export async function GET(req:AuthenticatedMedusaRequest,res:MedusaResponse){
  if(!auth(req,res))return
  const pg=req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const include=req.query.tests==="1", search=typeof req.query.q==="string"?req.query.q.trim().slice(0,100):""
  const base=(name:string)=>include?pg(name):pg(name).where({is_test:false})
  let items=levels(pg);if(search)items=items.where((b:any)=>b.whereILike("i.sku","%"+search+"%").orWhereILike("i.title","%"+search+"%"))
  const [suppliers,purchases,finance,inventory,totals]=await Promise.all([
    base(S).orderBy("name").limit(500),base(P).orderBy("created_at","desc").limit(200),base(F).orderBy("due_date").limit(500),
    items.orderBy("i.sku").limit(200),pg(F).where({is_test:false}).whereNot({status:"cancelled"}).select("kind","status").sum("amount_cents as total").groupBy("kind","status")
  ])
  const lines=purchases.length?await pg(L).whereIn("purchase_id",purchases.map(x=>x.id)).orderBy("sku"):[]
  return res.json({suppliers,purchases:purchases.map(p=>({...p,lines:lines.filter(l=>l.purchase_id===p.id)})),finance,inventory:inventory.map(({metadata,...l}:any)=>l),totals})
}
export async function POST(req:AuthenticatedMedusaRequest,res:MedusaResponse){
  if(!auth(req,res))return
  const pg=req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const actor=req.auth_context.actor_id
  const b=req.body as Record<string,any>|undefined
  try{
    check(b&&typeof b.action==="string","Operação inválida.")
    const id=typeof b.id==="string"?b.id:""
    const isTest=b.is_test===true
    switch(b.action){
      case "supplier_save":{
        const name=str(b.name,150,true),doc=str(b.document,30).replace(/\D/g,"")
        check(!doc||doc.length===11||doc.length===14,"CPF/CNPJ deve conter 11 ou 14 dígitos.")
        const email=str(b.email,150);check(!email||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),"E-mail inválido.")
        const data={name,document:doc,contact:str(b.contact,100),email,phone:str(b.phone,40),address:str(b.address,300),notes:str(b.notes,500),updated_by:actor,updated_at:new Date()}
        if(id){const n=await pg(S).where({id}).update(data);check(n===1,"Fornecedor não encontrado.")}
        else await pg(S).insert({id:randomUUID(),...data,is_test:isTest})
        break
      }
      case "supplier_active":{
        check(typeof b.active==="boolean","Estado inválido.")
        const n=await pg(S).where({id}).update({active:b.active,updated_by:actor,updated_at:new Date()});check(n===1,"Fornecedor não encontrado.");break
      }
      case "purchase_create":{
        const supplierId=str(b.supplier_id,100,true),due=day(b.due_date)
        check(Array.isArray(b.lines)&&b.lines.length>0&&b.lines.length<=50,"Inclua de 1 a 50 itens.")
        const lines=b.lines.map((x:any)=>({level_id:str(x?.level_id,100,true),quantity:qty(x?.quantity),unit_cents:cents(x?.unit_cents)}))
        check(new Set(lines.map((x:any)=>x.level_id)).size===lines.length,"Não repita o mesmo item e localização.")
        const total=lines.reduce((sum:number,x:any)=>sum+x.quantity*x.unit_cents,0);cents(total)
        const purchaseId=str(b.request_id,50,true);check(/^[a-f0-9-]{36}$/i.test(purchaseId),"Identificador inválido.")
        await pg.transaction(async trx=>{
          const prior=await trx(P).where({id:purchaseId}).first();if(prior){check(prior.created_by===actor,"Operação já existe.");return}
          const s=await trx(S).where({id:supplierId,active:true}).first();check(s,"Selecione fornecedor ativo.")
          check(Boolean(s.is_test)===isTest,"Fornecedor e compra devem ter a mesma classificação de teste.")
          const rows=await levels(trx).whereIn("v.id",lines.map((x:any)=>x.level_id))
          check(rows.length===lines.length,"Um dos itens não está vinculado ao estoque.")
          check(rows.every((l:any)=>/^TESTE INTERNO/i.test(l.product_title||"")===isTest),"Produtos de teste só podem entrar em compras de teste e vice-versa.")
          await trx(P).insert({id:purchaseId,supplier_id:s.id,supplier_name:s.name,status:"open",total_cents:total,due_date:due,reference:str(b.reference,100),notes:str(b.notes,500),is_test:isTest,created_by:actor})
          await trx(L).insert(lines.map((x:any)=>{const l=rows.find((y:any)=>y.id===x.level_id);return {id:randomUUID(),purchase_id:purchaseId,level_id:l.id,sku:l.sku,item_title:l.item_title,location_name:l.location_name,quantity:x.quantity,unit_cents:x.unit_cents}}))
        });break
      }
      case "purchase_cancel":{
        const n=await pg(P).where({id,status:"open"}).update({status:"cancelled"});check(n===1,"Somente compras abertas podem ser canceladas.");break
      }
      case "purchase_receive":{
        const u=await pg("user").where({id:actor}).select("first_name","last_name","email").first()
        const actorName=[u?.first_name,u?.last_name].filter(Boolean).join(" ")||u?.email||actor
        const updates=await pg.transaction(async trx=>{
          const p=await trx(P).where({id}).forUpdate().first();check(p,"Compra não encontrada.")
          if(p.status==="received")return []
          check(p.status==="open","Compra não está aberta. Se ficou em recebimento, aguarde e confira o histórico.")
          const lines=await trx(L).where({purchase_id:id}).orderBy("level_id")
          const rows=await levels(trx).whereIn("v.id",lines.map(x=>x.level_id))
          check(rows.length===lines.length,"Uma localização não está mais disponível.")
          check(rows.every((l:any)=>/^TESTE INTERNO/i.test(l.product_title||"")===Boolean(p.is_test)),"Classificação do produto mudou; revise antes de receber.")
          await trx(P).where({id}).update({status:"receiving",receiving_at:new Date(),received_by:actor})
          const updates:{inventory_item_id:string;location_id:string;stocked_quantity:number;metadata:Record<string,unknown>}[]=[]
          for(const x of lines){
            const l=rows.find((y:any)=>y.id===x.level_id),before=Number(l.stocked_quantity),after=before+Number(x.quantity),mid=randomUUID()
            check(Number.isSafeInteger(before)&&Number.isSafeInteger(after)&&after>=0&&after<=2147483647,"Saldo inválido ou limite excedido.")
            await trx(M).insert({id:mid,level_id:l.id,item_id:l.inventory_item_id,location_id:l.location_id,sku:l.sku,item_title:l.item_title,location_name:l.location_name,direction:"entrada",quantity:x.quantity,previous_stock:before,resulting_stock:after,reason:"Compra de mercadoria",note:(p.is_test?"TESTE INTERNO - ":"")+"Compra "+id+" / "+p.supplier_name,actor_id:actor,actor_name:actorName,status:"pending"})
            await trx(L).where({id:x.id}).update({movement_id:mid})
            updates.push({inventory_item_id:l.inventory_item_id,location_id:l.location_id,stocked_quantity:after,metadata:{...(l.metadata||{}),doravelli_movement_id:mid}})
          }
          return updates
        })
        if(!updates.length)break
        try{
          const inv:IInventoryService=req.scope.resolve(Modules.INVENTORY)
          await inv.updateInventoryLevels(updates)
          const p=await pg(P).where({id}).first();check(p?.status==="received","Recebimento não confirmado.")
        }catch(error){
          const state=await pg.transaction(async trx=>{
            const p=await trx(P).where({id}).forUpdate().first()
            if(p?.status==="received")return "received"
            const lines=await trx(L).where({purchase_id:id})
            const mids=lines.map(x=>x.movement_id).filter(Boolean)
            const done=await trx(M).whereIn("id",mids).where({status:"completed"}).first()
            if(done)return "partial"
            await trx(M).whereIn("id",mids).where({status:"pending"}).update({status:"failed"})
            await trx(L).where({purchase_id:id}).update({movement_id:null})
            await trx(P).where({id,status:"receiving"}).update({status:"open",receiving_at:null,received_by:null})
            return "open"
          })
          if(state==="received")break
          req.scope.resolve(ContainerRegistrationKeys.LOGGER).warn("[doravelli] receipt: "+String(error))
          throw new InputError(state==="partial"?"Recebimento requer conferência do histórico. Não repita.":"Recebimento não concluído. Confira o estoque e tente novamente.")
        }
        break
      }
      case "finance_create":{
        check(b.kind==="payable"||b.kind==="receivable","Tipo inválido.")
        const rid=str(b.request_id,50,true);check(/^[a-f0-9-]{36}$/i.test(rid),"Identificador inválido.")
        await pg(F).insert({id:rid,kind:b.kind,title:str(b.title,180,true),category:str(b.category,100,true),amount_cents:cents(b.amount_cents),due_date:day(b.due_date),notes:str(b.notes,500),status:"open",is_test:isTest,created_by:actor}).onConflict("id").ignore();break
      }
      case "finance_settle":{
        const n=await pg(F).where({id,status:"open"}).update({status:"settled",settlement_date:day(b.settlement_date),payment_method:str(b.payment_method,60,true),updated_at:new Date(),updated_by:actor})
        check(n===1,"Somente contas abertas podem ser baixadas.");break
      }
      case "finance_cancel":{
        const n=await pg(F).where({id,status:"open"}).whereNull("purchase_id").whereNot("id","like","sale-%").update({status:"cancelled",updated_at:new Date(),updated_by:actor})
        check(n===1,"Somente contas manuais abertas podem ser canceladas.");break
      }
      default:throw new InputError("Operação inválida.")
    }
    return res.json({ok:true})
  }catch(e){
    if(e instanceof InputError)return res.status(409).json({message:e.message})
    req.scope.resolve(ContainerRegistrationKeys.LOGGER).warn("[doravelli] business operation: "+String(e))
    return res.status(500).json({message:"Não foi possível concluir. Atualize a tela e confira os registros."})
  }
}
