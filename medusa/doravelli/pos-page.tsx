
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { useEffect,useState } from "react"
import { BrandHeader,Icon,PosIcon,brl,datetime } from "../../lib/doravelli-brand"
type Item={variant_id:string;product_name:string;variant_name:string;sku:string;thumbnail:string|null;unit_cents:number;available:number;level_id:string}
type Line=Item&{quantity:number}
type Sale=Record<string,any>
type Data={items:Item[];locations:{id:string,name:string}[];location_id:string;sales:Sale[]}
const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())
const number=(s:string)=>{const t=s.trim().replace(",",".");return /^\d+(\.\d{1,2})?$/.test(t)?Math.round(Number(t)*100):NaN}
export const config=defineRouteConfig({label:"PDV",icon:PosIcon})
const Pos=()=>{
 const [data,setData]=useState<Data|null>(null),[loc,setLoc]=useState(""),[test,setTest]=useState(false),[q,setQ]=useState(""),[search,setSearch]=useState(""),[cart,setCart]=useState<Line[]>([]),[customer,setCustomer]=useState(""),[discount,setDiscount]=useState("0"),[method,setMethod]=useState("Pix"),[due,setDue]=useState(today),[confirmed,setConfirmed]=useState(false),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[refresh,setRefresh]=useState(0),[id,setId]=useState(()=>crypto.randomUUID()),[receipt,setReceipt]=useState<Sale|null>(null)
 useEffect(()=>{let active=true;setLoading(true);fetch("/admin/doravelli/pos?tests="+(test?"1":"0")+"&q="+encodeURIComponent(search)+(loc?"&location_id="+encodeURIComponent(loc):""),{credentials:"include",cache:"no-store"}).then(async r=>{if(!r.ok)throw Error("Não foi possível carregar o PDV.");return r.json()}).then(d=>{if(active){setData(d);if(!loc)setLoc(d.location_id||"")}}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[loc,test,search,refresh])
 const subtotal=cart.reduce((s,l)=>s+l.quantity*l.unit_cents,0),disc=number(discount),total=subtotal-disc
 const invalid=!Number.isSafeInteger(disc)||disc<0||disc>=subtotal||!Number.isSafeInteger(total)||total<=0
 const card=method==="Débito"||method==="Crédito"
 function add(i:Item){if(saving||i.available<1)return;setReceipt(null);setConfirmed(false);setCart(c=>{const old=c.find(l=>l.variant_id===i.variant_id);return old?c.map(l=>l.variant_id===i.variant_id?{...l,quantity:Math.min(l.quantity+1,i.available)}:l):[...c,{...i,quantity:1}]})}
 function quantity(vid:string,n:number){setConfirmed(false);setCart(c=>n<=0?c.filter(l=>l.variant_id!==vid):c.map(l=>l.variant_id===vid?{...l,quantity:Math.min(n,l.available)}:l))}
 function clear(){setCart([]);setDiscount("0");setCustomer("");setConfirmed(false);setId(crypto.randomUUID())}
 async function finish(){if(saving||loading||invalid||!confirmed||!cart.length)return;setSaving(true);setError("");try{
  const r=await fetch("/admin/doravelli/pos",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({request_id:id,location_id:loc,is_test:test,customer_name:customer,discount_cents:disc,payment_method:method,due_date:due,confirmed,lines:cart.map(l=>({variant_id:l.variant_id,quantity:l.quantity,unit_cents:l.unit_cents}))})})
  const d=await r.json().catch(()=>({}));if(!r.ok){if(d.retry_new)setId(crypto.randomUUID());throw new Error(d.message||"Venda não confirmada. Confira o histórico.")}
  setReceipt({...d.sale,lines:cart.map(l=>({...l}))});clear();setRefresh(x=>x+1)
 }catch(e){setError(e instanceof Error?e.message:"Falha ao concluir.");setConfirmed(false);setRefresh(x=>x+1)}finally{setSaving(false)}}
 return <div className="dor-page">
  <BrandHeader title="Ponto de venda" subtitle="Vendas presenciais · Estoque integrado"/>
  <div className="dor-toolbar"><label className="dor-field">Local de estoque<select value={loc} disabled={cart.length>0||saving} onChange={e=>setLoc(e.target.value)}>{data?.locations.map(l=><option value={l.id} key={l.id}>{l.name}</option>)}</select></label><label className="dor-check"><input type="checkbox" checked={test} disabled={cart.length>0||saving} onChange={e=>{setTest(e.target.checked);setReceipt(null)}}/> Modo teste</label><button className="dor-secondary" disabled={loading||saving} onClick={()=>setRefresh(x=>x+1)}>Atualizar</button></div>
  {test&&<div className="dor-note">Modo teste: somente produtos fictícios. As vendas são excluídas dos indicadores reais.</div>}
  <div className="dor-pos-grid">
    <section className="dor-card"><div className="dor-card-head"><h2>Produtos</h2><span>{data?.items.length||0} itens</span></div>
     <div className="dor-search"><input aria-label="Buscar produto ou SKU" placeholder="Buscar produto ou SKU" value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")setSearch(q)}}/><button className="dor-secondary" onClick={()=>setSearch(q)}>Buscar</button></div>
     <div className="dor-products">{data?.items.map(i=><button className="dor-product" key={i.variant_id} disabled={loading||saving||i.available<1} onClick={()=>add(i)} aria-label={"Adicionar "+i.sku+" "+i.product_name}><div className="dor-product-image">{i.thumbnail?<img src={i.thumbnail} alt="" loading="lazy"/>:<Icon name="stock" width={34} height={34}/>}</div><div className="dor-product-desc"><strong>{i.product_name}</strong><small>{i.sku} {i.variant_name!=="Variante padrão"?i.variant_name:""}</small><b>{brl(i.unit_cents)}</b><span className={i.available?"dor-stock-good":"dor-stock-zero"}>{i.available} disponíveis</span></div><Icon name="plus"/></button>)}</div>
     {!data?.items.length&&<p className="dor-empty">{loading?"Carregando catálogo...":"Nenhum produto elegível. Cadastre produto publicado, preço BRL e estoque gerenciado na localização."}</p>}
    </section>
    <section className="dor-card"><div className="dor-card-head"><h2><Icon name="cart"/> Carrinho</h2><button className="dor-secondary" onClick={clear} disabled={!cart.length||saving}>Limpar</button></div>
      {!cart.length&&<p className="dor-empty">Adicione produtos para iniciar a venda.</p>}
      {cart.map(l=><div className="dor-cart-line" key={l.variant_id}><div><strong>{l.product_name}</strong><small>{l.sku} · {brl(l.unit_cents)}</small></div><div className="dor-stepper"><button aria-label={"Diminuir "+l.sku} disabled={saving} onClick={()=>quantity(l.variant_id,l.quantity-1)}>−</button><span>{l.quantity}</span><button aria-label={"Aumentar "+l.sku} disabled={saving||l.quantity>=l.available} onClick={()=>quantity(l.variant_id,l.quantity+1)}>+</button></div><b>{brl(l.quantity*l.unit_cents)}</b></div>)}
      <div className="dor-form"><label className="dor-field">Cliente (opcional)<input value={customer} onChange={e=>setCustomer(e.target.value)} disabled={saving} placeholder="Nome do cliente"/></label><label className="dor-field">Desconto (R$)<input value={discount} disabled={saving} onChange={e=>{setDiscount(e.target.value);setConfirmed(false)}} inputMode="decimal"/></label>
      <label className="dor-field">Forma de pagamento<select value={method} disabled={saving} onChange={e=>{setMethod(e.target.value);setConfirmed(false)}}>{["Pix","Dinheiro","Débito","Crédito"].map(m=><option key={m}>{m}</option>)}</select></label>
      {card&&<label className="dor-field">Previsão de recebimento<input type="date" value={due} disabled={saving} onChange={e=>setDue(e.target.value)}/></label>}</div>
      <div className="dor-total"><p>Subtotal <b>{brl(subtotal)}</b></p><p>Desconto <b>{brl(Number.isFinite(disc)?disc:0)}</b></p><p className="dor-total-final">Total <b>{brl(invalid?0:total)}</b></p></div>
      <p className="dor-help">{card?"Cartão: transação autorizada na maquininha; ficará a receber até a baixa manual.":"Confirme que recebeu o valor antes de encerrar a venda. Nenhum pagamento é enviado pelo painel."}</p>
      <label className="dor-check"><input type="checkbox" checked={confirmed} disabled={saving||!cart.length||invalid} onChange={e=>setConfirmed(e.target.checked)}/> {card?"Pagamento autorizado na maquininha":"Pagamento recebido"}</label>
      {error&&<p role="alert" className="dor-error">{error}</p>}
      <button className="dor-primary dor-full" disabled={saving||loading||invalid||!confirmed||!cart.length||(card&&!due)} onClick={finish}>{saving?"Concluindo...":"Concluir venda"}</button>
      {receipt&&<div className="dor-note" role="status"><Icon name="check"/> Venda #{String(receipt.number).padStart(6,"0")} concluída · {brl(receipt.total_cents)}. Estoque e financeiro atualizados.</div>}
    </section>
  </div>
  <section className="dor-card"><div className="dor-card-head"><h2><Icon name="receipt"/> Histórico de vendas {test?"de teste":""}</h2></div><div className="dor-table"><table><thead><tr>{["Venda","Data","Cliente","Produtos","Pagamento","Total"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{data?.sales.map(s=><tr key={s.id}><td>#{String(s.number).padStart(6,"0")}</td><td>{datetime(s.completed_at)}</td><td>{s.customer_name||"Balcão"}</td><td>{s.lines?.map((l:any)=><p key={l.id||l.variant_id}>{l.product_name} × {l.quantity}</p>)}</td><td>{s.payment_method}</td><td><b>{brl(s.total_cents)}</b></td></tr>)}</tbody></table></div>{!data?.sales.length&&<p className="dor-empty">Nenhuma venda registrada.</p>}</section>
 </div>
}

export default Pos
