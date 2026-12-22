
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { useEffect,useState } from "react"
import { BrandHeader,DashboardIcon,Icon,brl,date,datetime } from "../../lib/doravelli-brand"
type Row=Record<string,any>
type Data={sales:Row;history:Row[];finance:Row[];counts:Row;low:Row[];recent:Row[];top:Row[];days:number}
export const config=defineRouteConfig({label:"Dashboard",icon:DashboardIcon})
const menu=[["cart","PDV","/app/pdv"],["stock","Produtos","/app/products"],["movement","Movimentações","/app/movimentacoes"],["purchase","Compras","/app/compras"],["supplier","Fornecedores","/app/fornecedores"],["wallet","Financeiro","/app/financeiro"]]
const Dashboard=()=>{
 const [data,setData]=useState<Data|null>(null),[days,setDays]=useState(30),[refresh,setRefresh]=useState(0),[error,setError]=useState(""),[loading,setLoading]=useState(true)
 useEffect(()=>{let active=true;setLoading(true);setError("");fetch("/admin/doravelli/pos?view=dashboard&days="+days,{credentials:"include",cache:"no-store"}).then(async r=>{if(!r.ok)throw Error("Não foi possível carregar o dashboard.");return r.json()}).then(d=>{if(active)setData(d)}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[days,refresh])
 const total=(kind:string,status:string)=>Number(data?.finance.find(f=>f.kind===kind&&f.status===status)?.total||0)
 const income=total("receivable","settled"),expense=total("payable","settled")
 const max=Math.max(10000,...(data?.history||[]).map(d=>Number(d.revenue)||0))
 const count=Number(data?.sales.count||0),sales=Number(data?.sales.revenue||0)
 const metrics=[["trend","Vendas presenciais",brl(sales),count+" vendas no período"],["receipt","Ticket médio",brl(count?sales/count:0),"Por venda PDV"],["wallet","A receber",brl(total("receivable","open")),"Todas as contas abertas"],["purchase","A pagar",brl(total("payable","open")),"Todas as contas abertas"]]
 return <div className="dor-page">
  <BrandHeader title="Visão geral" subtitle="Acompanhe a operação da Doravelli"/>
  <div className="dor-toolbar dor-dash-toolbar"><div className="dor-segments">{[7,30,90].map(n=><button key={n} className={days===n?"dor-segment-active":""} onClick={()=>setDays(n)}>{n} dias</button>)}</div><button className="dor-secondary" disabled={loading} onClick={()=>setRefresh(v=>v+1)}>Atualizar</button></div>
  {error&&<div role="alert" className="dor-error">{error}</div>}
  <div className="dor-metrics">{metrics.map(([icon,label,val,sub])=><div className="dor-card dor-metric" key={label}><div className="dor-metric-title"><span>{label}</span><span className="dor-icon-tile"><Icon name={icon}/></span></div><strong>{loading&&!data?"—":val}</strong><small>{sub}</small></div>)}</div>
  <div className="dor-dash-grid">
   <section className="dor-card"><div className="dor-card-head"><h2><Icon name="trend"/> Vendas presenciais por dia</h2><span>R$ · últimos {days} dias</span></div>
    <div className="dor-chart-wrap"><div className="dor-axis"><span>{brl(max)}</span><span>{brl(max/2)}</span><span>{brl(0)}</span></div><div className="dor-chart">{data?.history.map((d,i)=><div key={i} className="dor-bar-cell" title={date(d.day)+" · "+brl(d.revenue)}><div className="dor-bar" style={{height:Math.max(Number(d.revenue)>0?3:0,Number(d.revenue)/max*100)+"%"}}/></div>)}</div></div><div className="dor-chart-labels"><span>{date(data?.history[0]?.day)}</span><span>{date(data?.history[data.history.length-1]?.day)}</span></div>{!sales&&<p className="dor-help">Sem vendas reais neste período.</p>}
   </section>
   <section className="dor-card"><div className="dor-card-head"><h2><Icon name="wallet"/> Fluxo financeiro</h2><span>No período</span></div><div className="dor-flow-line"><span>Recebimentos</span><b className="dor-stock-good">{brl(income)}</b></div><div className="dor-flow-line"><span>Pagamentos</span><b>{brl(expense)}</b></div><div className="dor-flow-net"><span>Fluxo líquido registrado</span><strong>{brl(income-expense)}</strong></div><small className="dor-help">Baixas financeiras registradas, não saldo bancário.</small><a className="dor-link" href="/app/financeiro">Ver financeiro →</a></section>
  </div>
  <div className="dor-metrics">{[["stock","Produtos",data?.counts.products,"/app/products"],["supplier","Fornecedores ativos",data?.counts.suppliers,"/app/fornecedores"],["purchase","Compras em aberto",data?.counts.purchases,"/app/compras"],["alert","Contas vencidas",data?.counts.overdue,"/app/financeiro"]].map(([icon,label,value,href])=><a className="dor-card dor-mini" key={String(label)} href={String(href)}><span className="dor-icon-tile"><Icon name={String(icon)}/></span><div><small>{label}</small><strong>{value??"—"}</strong></div></a>)}</div>
  <div className="dor-dash-grid">
   <section className="dor-card"><div className="dor-card-head"><h2><Icon name="alert"/> Estoque baixo</h2><a className="dor-link" href="/app/inventory">Ver estoque</a></div><div className="dor-table"><table><thead><tr><th>Produto</th><th>Disponível</th><th>Mínimo</th></tr></thead><tbody>{data?.low.map(l=><tr key={l.id}><td><strong>{l.title}</strong><small>{l.sku}</small></td><td><span className="dor-stock-zero">{Number(l.available)}</span></td><td>{Number(l.minimum_stock)}</td></tr>)}</tbody></table></div>{!data?.low.length&&<p className="dor-empty">Nenhum alerta de estoque mínimo.</p>}</section>
   <section className="dor-card"><div className="dor-card-head"><h2><Icon name="stock"/> Produtos mais vendidos</h2><span>No período</span></div>{data?.top.map((t,i)=><div key={i} className="dor-flow-line"><span>{t.product_name}</span><b>{t.units} un.</b></div>)}{!data?.top.length&&<p className="dor-empty">Nenhuma venda real registrada.</p>}</section>
  </div>
  <section className="dor-card"><div className="dor-card-head"><h2>Acessos rápidos</h2></div><div className="dor-shortcuts">{menu.map(([i,label,url])=><a key={label} href={url}><Icon name={i}/><span>{label}</span></a>)}</div></section>
  <section className="dor-card"><div className="dor-card-head"><h2>Últimas vendas presenciais</h2><a className="dor-link" href="/app/pdv">Ver PDV</a></div><div className="dor-table"><table><thead><tr><th>Venda</th><th>Data</th><th>Pagamento</th><th>Total</th></tr></thead><tbody>{data?.recent.map(s=><tr key={s.number}><td>#{String(s.number).padStart(6,"0")}</td><td>{datetime(s.completed_at)}</td><td>{s.payment_method}</td><td>{brl(s.total_cents)}</td></tr>)}</tbody></table></div>{!data?.recent.length&&<p className="dor-empty">Nenhuma venda real registrada.</p>}</section>
 </div>
}

export default Dashboard
