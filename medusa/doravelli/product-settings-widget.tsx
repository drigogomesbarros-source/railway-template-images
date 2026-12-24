import { defineWidgetConfig } from "@medusajs/admin-sdk"
import { Button, Container, Heading, Input } from "@medusajs/ui"
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types"
import { useEffect, useState } from "react"

type Variant = { id: string; title: string; sku?: string; sale_price: number | null; available_stock: number | null; manage_inventory: boolean; allow_backorder: boolean; cost_cents: number | null; minimum_stock: number | null }
const brl = new Intl.NumberFormat("pt-BR", { style:"currency",currency:"BRL" })
const percent = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2, minimumFractionDigits: 2 })
function moneyInput(value: number | null) {
  return value === null ? "" : (value/100).toFixed(2).replace(".",",")
}
function parseCost(value: string): number | null {
  const s = value.trim()
  if (!s) return null
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(s)) throw new Error("Informe o custo em reais, por exemplo 35,90.")
  const [whole, decimals=""] = s.replace(",",".").split(".")
  const amount = Number(whole)*100 + Number(decimals.padEnd(2,"0"))
  if (!Number.isSafeInteger(amount) || amount > 2147483647) throw new Error("O custo excede o limite permitido.")
  return amount
}
function parseMinimum(value: string): number | null {
  const s = value.trim()
  if (!s) return null
  const n = Number(s)
  if (!/^\d+$/.test(s) || !Number.isSafeInteger(n) || n > 2147483647) throw new Error("Informe um estoque mínimo inteiro e não negativo.")
  return n
}
async function api<T>(id: string, body?: object): Promise<T> {
  const res = await fetch("/admin/doravelli/product-settings/" + encodeURIComponent(id), {
    credentials:"include",
    method:body?"POST":"GET",
    headers:body?{"Content-Type":"application/json"}:undefined,
    body:body?JSON.stringify(body):undefined,
    cache:"no-store",
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(res.status===401 || res.status===403 ? "Sessão expirada. Entre novamente." :
      res.status===400 || res.status===404 ? (err.message || "Dados inválidos.") : "Não foi possível acessar os dados. Tente novamente.")
  }
  return res.json()
}
function VariantEditor({v,productId,onSaved}:{v:Variant;productId:string;onSaved:(v:Variant)=>void}) {
  const [cost,setCost]=useState(moneyInput(v.cost_cents))
  const [minimum,setMinimum]=useState(v.minimum_stock===null?"":String(v.minimum_stock))
  const [saving,setSaving]=useState(false)
  const [feedback,setFeedback]=useState("")
  const [error,setError]=useState(false)
  const dirty = cost!==moneyInput(v.cost_cents) || minimum!==(v.minimum_stock===null?"":String(v.minimum_stock))
  let cents:number|null=null
  try { cents=parseCost(cost) } catch {}
  const sale=v.sale_price
  const gross=cents!==null && sale!==null ? sale-cents/100:null
  const margin=gross!==null && sale!==null && sale>0 ? gross/sale*100:null
  const low=v.available_stock!==null && v.minimum_stock!==null && v.available_stock<=v.minimum_stock
  async function save() {
    setSaving(true);setFeedback("");setError(false)
    try {
      const payload={variant_id:v.id,cost_cents:parseCost(cost),minimum_stock:parseMinimum(minimum)}
      const saved=await api<Pick<Variant,"cost_cents"|"minimum_stock">>(productId,payload)
      setCost(moneyInput(saved.cost_cents))
      setMinimum(saved.minimum_stock===null?"":String(saved.minimum_stock))
      onSaved({...v,...saved})
      setFeedback("Dados salvos.")
    } catch(e) {
      setError(true);setFeedback(e instanceof Error?e.message:"Não foi possível salvar.")
    } finally {setSaving(false)}
  }
  return <div className="flex flex-col gap-y-3 border-t border-ui-border-base px-6 py-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><p className="txt-small-plus font-medium">{v.title}</p><p className="txt-small text-ui-fg-subtle">SKU: {v.sku || "Não informado"}</p></div>
      <div className={low?"txt-small font-medium text-ui-fg-error":"txt-small text-ui-fg-subtle"}>
        {v.available_stock===null?"Estoque não gerenciado":low?"Estoque baixo: "+v.available_stock+" disponíveis":v.available_stock+" disponíveis"}
      </div>
    </div>
    {!v.manage_inventory && <p className="txt-small text-ui-fg-subtle">Ative o gerenciamento de inventário nos detalhes desta variante.</p>}
    {v.allow_backorder && <p className="txt-small text-ui-fg-error">Atenção: pré-venda habilitada, podendo vender sem estoque.</p>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 txt-small">Custo unitário (R$)
        <Input value={cost} onChange={e=>{setCost(e.target.value);setFeedback("")}} placeholder="0,00" inputMode="decimal" disabled={saving}/>
      </label>
      <label className="flex flex-col gap-1 txt-small">Estoque mínimo
        <Input value={minimum} onChange={e=>{setMinimum(e.target.value);setFeedback("")}} placeholder="Não definido" inputMode="numeric" disabled={saving}/>
      </label>
    </div>
    <div className="grid grid-cols-1 gap-3 rounded-lg border border-ui-border-base bg-ui-bg-subtle p-3 sm:grid-cols-3">
      <div><p className="txt-small text-ui-fg-subtle">Preço de venda (BRL)</p><p className="txt-small-plus font-medium">{sale===null?"Não definido":brl.format(sale)}</p></div>
      <div><p className="txt-small text-ui-fg-subtle">Lucro bruto unitário</p><p className="txt-small-plus font-medium">{gross===null?"—":brl.format(gross)}</p></div>
      <div><p className="txt-small text-ui-fg-subtle">Margem bruta</p><p className="txt-small-plus font-medium">{margin===null?"—":percent.format(margin)+"%"}</p></div>
    </div>
    <div className="flex items-center justify-between gap-3"><p role={error?"alert":"status"} className={error?"txt-small text-ui-fg-error":"txt-small text-ui-fg-subtle"}>{feedback}</p><Button size="small" variant="primary" onClick={save} disabled={!dirty||saving} isLoading={saving}>Salvar dados</Button></div>
  </div>
}
type StockDetails={supplier_id:string|null;color:string;extra:string}
type StockSupplier={id:string;name:string;active:boolean}
function StockDetailsEditor({productId,details,suppliers,onSaved}:{productId:string;details:StockDetails;suppliers:StockSupplier[];onSaved:(d:StockDetails)=>void}){
 const [value,setValue]=useState(details),[busy,setBusy]=useState(false),[feedback,setFeedback]=useState("")
 const change=(k:keyof StockDetails,v:string|null)=>{setValue(x=>({...x,[k]:v}));setFeedback("")}
 const dirty=value.supplier_id!==details.supplier_id||value.color!==details.color||value.extra!==details.extra
 async function save(){setBusy(true);setFeedback("");try{const r=await api<{stock_details:StockDetails}>(productId,{stock_details:value});setValue(r.stock_details);onSaved(r.stock_details);setFeedback("Dados de estoque salvos.")}catch(e){setFeedback(e instanceof Error?e.message:"Erro ao salvar.")}finally{setBusy(false)}}
 return <div className="flex flex-col gap-3 px-6 py-4 border-t border-ui-border-base">
 <Heading level="h2">Dados internos de estoque</Heading>
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
 <label className="flex flex-col gap-1 txt-small">Fornecedor<select className="w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 py-2 text-sm" value={value.supplier_id||""} onChange={e=>change("supplier_id",e.target.value||null)} disabled={busy}><option value="">Sem fornecedor</option>{suppliers.filter(s=>s.active||s.id===value.supplier_id).map(s=><option key={s.id} value={s.id}>{s.name}{!s.active?" (inativo)":""}</option>)}</select></label>
 <label className="flex flex-col gap-1 txt-small">Cor<Input value={value.color} onChange={e=>change("color",e.target.value)} maxLength={80} disabled={busy}/></label>
 </div><label className="flex flex-col gap-1 txt-small">Extra / observações internas<textarea className="w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 py-2" rows={3} value={value.extra} onChange={e=>change("extra",e.target.value)} maxLength={500} disabled={busy}/></label>
 <div className="flex justify-between items-center gap-2"><p role="status" className="txt-small">{feedback}</p><Button size="small" onClick={save} isLoading={busy} disabled={busy||!dirty}>Salvar dados de estoque</Button></div>
 </div>
}

const ProductSettings=({data}:DetailWidgetProps<AdminProduct>)=>{
  const [variants,setVariants]=useState<Variant[]|null>(null)
  const [stock,setStock]=useState<StockDetails|null>(null)
  const [suppliers,setSuppliers]=useState<StockSupplier[]>([])
  const [error,setError]=useState("")
  const [version,setVersion]=useState(0)
  useEffect(()=>{
    let active=true
    setVariants(null);setStock(null);setError("")
    api<{variants:Variant[];stock_details:StockDetails;suppliers:StockSupplier[]}>(data.id).then(result=>{if(active){setVariants(result.variants);setStock(result.stock_details);setSuppliers(result.suppliers||[])}})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:"Não foi possível carregar.")})
    return ()=>{active=false}
  },[data.id,version])
  return <Container className="p-0 overflow-hidden">
    <div className="flex flex-col gap-2 px-6 py-4">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <Heading level="h2">Custos e reposição</Heading>
        <Button size="small" variant="secondary" onClick={()=>setVersion(v=>v+1)}>Atualizar dados</Button>
      </div>
      <p className="txt-small text-ui-fg-subtle">Dados privados da administração. O preço de venda é o preço base em reais, editável nas variantes. Margem bruta não inclui taxas, impostos, frete ou descontos. Estoque disponível considera todos os locais e reservas.</p>
    </div>
    {stock&&<StockDetailsEditor key={data.id+":"+version} productId={data.id} details={stock} suppliers={suppliers} onSaved={setStock}/>}
    {error?<div className="px-6 pb-4 txt-small text-ui-fg-error" role="alert">{error}</div>:variants===null?<p className="px-6 pb-4 txt-small text-ui-fg-subtle">Carregando dados...</p>:variants.length===0?<p className="px-6 pb-4 txt-small text-ui-fg-subtle">Nenhuma variante cadastrada.</p>:variants.map(v=><VariantEditor key={v.id} v={v} productId={data.id} onSaved={updated=>setVariants(current=>current?.map(item=>item.id===updated.id?updated:item)||[])}/>)}
  </Container>
}
export const config=defineWidgetConfig({zone:"product.details"})
export default ProductSettings
