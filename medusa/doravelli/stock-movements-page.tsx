import { StockIcon } from "../../lib/doravelli-brand"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Button, Container, Heading, Input } from "@medusajs/ui"
import { useEffect,useState } from "react"

type Level={id:string;sku:string|null;item_title:string|null;location_name:string;stocked:number;reserved:number;available:number}
type Movement={id:string;sku:string|null;item_title:string|null;location_name:string;direction:"entrada"|"saida";quantity:number|string;previous_stock:number|string;resulting_stock:number|string;reason:string;note?:string;actor_name?:string;completed_at:string}
type Data={levels:Level[];history:Movement[];has_more:boolean}
const reasons={entrada:["Compra de mercadoria","Devolução de cliente","Ajuste de inventário","Outro"],saida:["Venda presencial","Perda","Avaria","Devolução ao fornecedor","Ajuste de inventário","Outro"]}
type Direction=keyof typeof reasons
const date=new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"})
const number=new Intl.NumberFormat("pt-BR",{maximumFractionDigits:4})
const fmt=(v:number|string)=>number.format(Number(v))
const selectClass="w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 py-2 text-sm text-ui-fg-base"
async function request<T>(query:string,body?:object):Promise<T>{
  const res=await fetch("/admin/doravelli/movements"+query,{credentials:"include",method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined,cache:"no-store"})
  if(!res.ok){const e=await res.json().catch(()=>({}));throw new Error(res.status===401||res.status===403?"Sessão expirada. Entre novamente.":res.status>=500?"Não foi possível concluir a operação. Recarregue e confira o histórico.":e.message||"Não foi possível concluir a operação.")}
  return res.json()
}
const Movements=()=>{
  const [data,setData]=useState<Data|null>(null)
  const [search,setSearch]=useState("")
  const [applied,setApplied]=useState("")
  const [levelId,setLevelId]=useState("")
  const [direction,setDirection]=useState<Direction>("entrada")
  const [quantity,setQuantity]=useState("")
  const [reason,setReason]=useState(reasons.entrada[0])
  const [note,setNote]=useState("")
  const [offset,setOffset]=useState(0)
  const [refresh,setRefresh]=useState(0)
  const [loading,setLoading]=useState(false)
  const [saving,setSaving]=useState(false)
  const [feedback,setFeedback]=useState("")
  const [error,setError]=useState("")
  useEffect(()=>{
    let active=true
    setLoading(true)
    request<Data>("?q="+encodeURIComponent(applied)+"&offset="+offset).then(value=>{
      if(!active)return
      setData(value)
      setLevelId(old=>value.levels.some(l=>l.id===old)?old:"")
    }).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
  },[applied,offset,refresh])
  const level=data?.levels.find(l=>l.id===levelId)
  const count=/^[1-9]\d*$/.test(quantity)?Number(quantity):0
  const validCount=Number.isSafeInteger(count)&&count>0&&count<=1000000000
  const after=level&&validCount?level.stocked+(direction==="entrada"?count:-count):null
  const invalid=after!==null&&(after<0||after>2147483647||(direction==="saida"&&after<(level?.reserved||0)))
  async function submit(){
    if(!level||!validCount||invalid||saving)return
    setSaving(true);setFeedback("");setError("")
    try{
      const {movement}=await request<{movement:Movement}>("",{level_id:level.id,direction,quantity:count,reason,note,request_id:crypto.randomUUID()})
      setFeedback((direction==="entrada"?"Entrada":"Saída")+" registrada. Novo saldo: "+fmt(movement.resulting_stock)+".")
      setQuantity("");setNote("");setOffset(0);setRefresh(v=>v+1)
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível registrar.");setRefresh(v=>v+1)}
    finally{setSaving(false)}
  }
  return <div className="flex flex-col gap-4">
    <Container className="p-0 overflow-hidden">
      <div className="px-6 py-4 flex flex-wrap justify-between items-center gap-3">
        <div><Heading level="h1">Movimentações de estoque</Heading><p className="txt-small text-ui-fg-subtle mt-1">Registre entradas e saídas no estoque oficial da Doravelli.</p></div>
        <Button variant="secondary" size="small" onClick={()=>setRefresh(v=>v+1)} disabled={saving||loading}>Atualizar</Button>
      </div>
      <div className="border-t border-ui-border-base px-6 py-5 flex flex-col gap-4">
        <div className="flex flex-col gap-1"><label htmlFor="dor-search" className="txt-small-plus">Buscar por SKU, item ou localização</label>
          <div className="flex gap-2"><Input id="dor-search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Ex.: DOR-000002" onKeyDown={e=>{if(e.key==="Enter")setApplied(search)}} disabled={saving}/><Button variant="secondary" onClick={()=>setApplied(search)} disabled={saving}>Buscar</Button></div>
        </div>
        <label className="flex flex-col gap-1 txt-small-plus">Item e localização
          <select className={selectClass} value={levelId} onChange={e=>{setLevelId(e.target.value);setFeedback("");setError("")}} disabled={saving||loading}>
            <option value="">Selecione o item</option>
            {data?.levels.map(l=><option key={l.id} value={l.id}>{l.sku||"Sem SKU"} — {l.item_title||"Item"} — {l.location_name}</option>)}
          </select>
        </label>
        {!loading&&data?.levels.length===0&&<p className="txt-small text-ui-fg-subtle">Nenhum item com localização de estoque encontrado. Vincule uma localização no módulo Inventário.</p>}
        {level&&<div className="grid grid-cols-3 gap-2 rounded-lg bg-ui-bg-subtle border border-ui-border-base p-3">
          {([["Em estoque",level.stocked],["Reservado",level.reserved],["Disponível",level.available]] as const).map(([label,value])=><div key={label}><p className="txt-small text-ui-fg-subtle">{label}</p><p className="text-xl font-semibold">{fmt(value)}</p></div>)}
        </div>}
        <div className="flex flex-col gap-2">
          <span className="txt-small-plus">Tipo</span>
          <div className="flex gap-2">
            <Button variant={direction==="entrada"?"primary":"secondary"} onClick={()=>{setDirection("entrada");setReason(reasons.entrada[0]);setFeedback("")}} disabled={saving}>+ Entrada</Button>
            <Button variant={direction==="saida"?"primary":"secondary"} onClick={()=>{setDirection("saida");setReason(reasons.saida[0]);setFeedback("")}} disabled={saving}>− Saída</Button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 txt-small-plus">Quantidade
            <Input value={quantity} onChange={e=>setQuantity(e.target.value)} inputMode="numeric" placeholder="Ex.: 10" disabled={saving}/>
          </label>
          <label className="flex flex-col gap-1 txt-small-plus">Motivo
            <select className={selectClass} value={reason} onChange={e=>setReason(e.target.value)} disabled={saving}>{reasons[direction].map(r=><option key={r}>{r}</option>)}</select>
          </label>
        </div>
        <label className="flex flex-col gap-1 txt-small-plus">Observação {reason==="Outro"?"(obrigatória)":"(opcional)"}
          <textarea className={selectClass+" min-h-[72px]"} value={note} maxLength={500} onChange={e=>setNote(e.target.value)} placeholder="Nota fiscal, motivo do ajuste ou referência..." disabled={saving}/>
        </label>
        {after!==null&&<p className={invalid?"txt-small text-ui-fg-error":"txt-small font-medium"}>{invalid?"Saldo insuficiente ou limite inválido. A saída não pode consumir unidades reservadas.":"Saldo após movimentação: "+fmt(after)+" unidades."}</p>}
        {error&&<p role="alert" className="txt-small text-ui-fg-error">{error}</p>}
        {feedback&&<p role="status" className="txt-small font-medium text-ui-fg-base">{feedback}</p>}
        <div className="flex justify-end"><Button onClick={submit} isLoading={saving} disabled={saving||loading||!level||!validCount||invalid||(reason==="Outro"&&!note.trim())}>Registrar {direction==="entrada"?"entrada":"saída"}</Button></div>
      </div>
    </Container>
    <Container className="p-0 overflow-hidden">
      <div className="px-6 py-4"><Heading level="h2">Histórico de movimentações</Heading><p className="txt-small text-ui-fg-subtle mt-1">Somente registros concluídos. Data e hora de Brasília. Ajustes externos são identificados sem atribuição de responsável.</p></div>
      <div className="overflow-x-auto border-t border-ui-border-base">
        <table className="w-full text-left txt-small">
          <thead className="bg-ui-bg-subtle"><tr>{["Data e hora","Item / local","Tipo","Quantidade","Saldo anterior","Saldo final","Motivo / observação","Responsável"].map(h=><th key={h} className="px-4 py-3 font-medium whitespace-nowrap">{h}</th>)}</tr></thead>
          <tbody>{data?.history.map(m=><tr key={m.id} className="border-t border-ui-border-base">
            <td className="px-4 py-3 whitespace-nowrap">{date.format(new Date(m.completed_at))}</td>
            <td className="px-4 py-3"><p className="font-medium whitespace-nowrap">{m.sku||m.item_title||"Sem SKU"}</p><p className="text-ui-fg-subtle">{m.location_name||"Local"}</p></td>
            <td className="px-4 py-3">{m.direction==="entrada"?"Entrada":"Saída"}</td>
            <td className="px-4 py-3 font-medium">{m.direction==="entrada"?"+":"−"}{fmt(m.quantity)}</td>
            <td className="px-4 py-3">{fmt(m.previous_stock)}</td><td className="px-4 py-3">{fmt(m.resulting_stock)}</td>
            <td className="px-4 py-3"><p>{m.reason}</p>{m.note&&<p className="text-ui-fg-subtle whitespace-pre-wrap break-words max-w-xs">{m.note}</p>}</td>
            <td className="px-4 py-3">{m.actor_name||"Sistema / externo"}</td>
          </tr>)}</tbody>
        </table>
        {!data?.history.length&&<p className="p-6 text-ui-fg-subtle txt-small">{loading?"Carregando...":"Nenhuma movimentação registrada."}</p>}
      </div>
      <div className="flex items-center justify-between px-6 py-3 border-t border-ui-border-base"><span className="txt-small text-ui-fg-subtle">Página {Math.floor(offset/50)+1}</span><div className="flex gap-2"><Button variant="secondary" size="small" onClick={()=>setOffset(v=>Math.max(0,v-50))} disabled={offset===0||loading}>Anterior</Button><Button variant="secondary" size="small" onClick={()=>setOffset(v=>v+50)} disabled={!data?.has_more||loading}>Próxima</Button></div></div>
    </Container>
  </div>
}
export const config=defineRouteConfig({label:"Movimentações",icon:StockIcon})
export default Movements
