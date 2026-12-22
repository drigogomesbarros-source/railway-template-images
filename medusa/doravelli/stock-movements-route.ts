import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { IInventoryService } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

const TABLE="doravelli_stock_movements"
const reasons={entrada:["Compra de mercadoria","Devolução de cliente","Ajuste de inventário","Outro"],saida:["Venda presencial","Perda","Avaria","Devolução ao fornecedor","Ajuste de inventário","Outro"]}
type Direction=keyof typeof reasons
type Level={id:string;inventory_item_id:string;location_id:string;stocked_quantity:number|string;reserved_quantity:number|string;metadata:Record<string,unknown>|null;sku:string|null;item_title:string|null;location_name:string}
function auth(req:AuthenticatedMedusaRequest,res:MedusaResponse){
  res.setHeader("Cache-Control","private, no-store")
  if(req.auth_context?.actor_type!=="user"||!req.auth_context.actor_id){res.status(401).json({message:"Acesso administrativo necessário."});return false}
  return true
}
function levels(pg:any){
  return pg("inventory_level as v").join("inventory_item as i","i.id","v.inventory_item_id").join("stock_location as l","l.id","v.location_id")
    .whereNull("v.deleted_at").whereNull("i.deleted_at").whereNull("l.deleted_at")
    .select("v.id","v.inventory_item_id","v.location_id","v.stocked_quantity","v.reserved_quantity","v.metadata","i.sku","i.title as item_title","l.name as location_name")
}
function publicLevel(l:Level){return {id:l.id,sku:l.sku,item_title:l.item_title,location_name:l.location_name,stocked:Number(l.stocked_quantity),reserved:Number(l.reserved_quantity),available:Number(l.stocked_quantity)-Number(l.reserved_quantity)}}
function validQuantity(q:unknown){return typeof q==="number"&&Number.isSafeInteger(q)&&q>0&&q<=1000000000}
function balance(stock:number,reserved:number,direction:Direction,quantity:number){
  if(!Number.isSafeInteger(stock)||!Number.isSafeInteger(reserved)||reserved<0)throw new Error("O saldo atual não é inteiro. Use o ajuste nativo para revisar este item.")
  const next=stock+(direction==="entrada"?quantity:-quantity)
  if(!Number.isSafeInteger(next)||next>2147483647||next<0||(direction==="saida"&&next<reserved))throw new Error("Saldo insuficiente. Não é permitido reduzir o estoque abaixo da quantidade reservada ou de zero.")
  return next
}
export async function GET(req:AuthenticatedMedusaRequest,res:MedusaResponse){
  if(!auth(req,res))return
  const pg=req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const q=typeof req.query.q==="string"?req.query.q.trim().slice(0,100):""
  const offset=Math.max(0,Math.min(100000,Number(req.query.offset)||0))
  let list=levels(pg)
  if(q)list=list.where((b:any)=>b.whereILike("i.sku","%"+q+"%").orWhereILike("i.title","%"+q+"%").orWhereILike("l.name","%"+q+"%"))
  const [rows,history]=await Promise.all([
    list.orderBy("i.sku","asc").orderBy("v.id","asc").limit(100),
    pg(TABLE).where({status:"completed"}).orderBy("completed_at","desc").orderBy("id","desc").offset(Math.floor(offset)).limit(51)
  ])
  return res.json({levels:(rows as Level[]).map(publicLevel),history:history.slice(0,50),has_more:history.length>50})
}
export async function POST(req:AuthenticatedMedusaRequest,res:MedusaResponse){
  if(!auth(req,res))return
  const body=req.body as {level_id?:unknown;direction?:unknown;quantity?:unknown;reason?:unknown;note?:unknown;request_id?:unknown}|undefined
  if(!body||typeof body.level_id!=="string"||(body.direction!=="entrada"&&body.direction!=="saida")||!validQuantity(body.quantity)||
    typeof body.reason!=="string"||!reasons[body.direction].includes(body.reason)||
    (body.note!==undefined&&(typeof body.note!=="string"||body.note.length>500))||
    typeof body.request_id!=="string"||!/^[a-f0-9-]{36}$/i.test(body.request_id)){
    return res.status(400).json({message:"Selecione o item, o motivo e uma quantidade inteira positiva."})
  }
  const actor=req.auth_context.actor_id
  const pg=req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const quantity=Number(body.quantity), direction=body.direction, note=typeof body.note==="string"?body.note.trim():"", id=body.request_id
  if(body.reason==="Outro"&&!note)return res.status(400).json({message:"Descreva o motivo no campo observação."})
  const prior=await pg(TABLE).where({id}).first()
  if(prior){
    if(prior.status==="completed"&&prior.actor_id===actor&&prior.level_id===body.level_id&&prior.direction===direction&&Number(prior.quantity)===quantity&&prior.reason===body.reason&&String(prior.note||"")===note)
      return res.json({movement:prior})
    return res.status(409).json({message:"Esta operação já foi recebida. Atualize os dados antes de tentar novamente."})
  }
  const l=await levels(pg).where("v.id",body.level_id).first() as Level|undefined
  if(!l)return res.status(404).json({message:"Item ou localização não encontrado."})
  let next:number
  try{next=balance(Number(l.stocked_quantity),Number(l.reserved_quantity),direction,quantity)}
  catch(e){return res.status(409).json({message:(e as Error).message})}
  const user=await pg("user").where({id:actor}).select("email","first_name","last_name").first()
  const actorName=[user?.first_name,user?.last_name].filter(Boolean).join(" ")||user?.email||actor
  const pending={id,level_id:l.id,item_id:l.inventory_item_id,location_id:l.location_id,sku:l.sku,item_title:l.item_title,location_name:l.location_name,
    direction,quantity,previous_stock:Number(l.stocked_quantity),resulting_stock:next,reason:body.reason,note,actor_id:actor,actor_name:actorName,status:"pending"}
  // The audit record is finalized in the same PostgreSQL transaction as Medusa's native inventory update.
  // A trigger checks the previous balance and current reservations while the level row is locked.
  const inserted=await pg(TABLE).insert(pending).onConflict("id").ignore().returning("id")
  if(!inserted.length)return res.status(409).json({message:"Operação já em processamento. Atualize o histórico."})
  try{
    const inventory:IInventoryService=req.scope.resolve(Modules.INVENTORY)
    // The inventory-level model supports metadata; the public input type omits that field.
    const update={inventory_item_id:l.inventory_item_id,location_id:l.location_id,stocked_quantity:next,
      metadata:{...(l.metadata||{}),doravelli_movement_id:id}}
    await inventory.updateInventoryLevels([update])
    const movement=await pg(TABLE).where({id,status:"completed"}).first()
    if(!movement)throw new Error("Não houve confirmação atômica do histórico.")
    return res.json({movement})
  }catch(error){
    const committed=await pg(TABLE).where({id,status:"completed"}).first()
    if(committed)return res.json({movement:committed})
    await pg(TABLE).where({id,status:"pending"}).update({status:"failed"})
    req.scope.resolve(ContainerRegistrationKeys.LOGGER).warn("[doravelli] stock movement failed: "+String(error))
    return res.status(409).json({message:"Movimentação não registrada. Confira o saldo e as reservas atuais e tente novamente."})
  }
}
