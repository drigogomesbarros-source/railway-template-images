import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Button, Container, Heading, Input } from "@medusajs/ui"
import { useEffect, useState } from "react"
import { StockIcon } from "../../lib/doravelli-brand"

type Supplier={id:string;name:string;active:boolean;is_test:boolean}
type Photo={file:File;preview:string}
const field="w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 py-2 text-sm text-ui-fg-base"
async function request(path:string,method="GET",body?:object|FormData){
 const res=await fetch(path,{credentials:"include",cache:"no-store",method,headers:body&&!(body instanceof FormData)?{"Content-Type":"application/json"}:undefined,body:body instanceof FormData?body:body?JSON.stringify(body):undefined})
 const data=await res.json().catch(()=>({}))
 if(!res.ok)throw new Error(data.message||"Não foi possível concluir. Verifique sua sessão e tente novamente.")
 return data
}
export const config=defineRouteConfig({label:"Cadastrar estoque",icon:StockIcon})
export default function Page(){
 const [title,setTitle]=useState(""),[subtitle,setSubtitle]=useState(""),[description,setDescription]=useState(""),[supplier,setSupplier]=useState(""),[color,setColor]=useState(""),[extra,setExtra]=useState("")
 const [suppliers,setSuppliers]=useState<Supplier[]>([]),[loading,setLoading]=useState(true),[supplierError,setSupplierError]=useState(""),[newSupplier,setNewSupplier]=useState(""),[adding,setAdding]=useState(false)
 const [photos,setPhotos]=useState<Photo[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[created,setCreated]=useState<{id:string;sku?:string}|null>(null)
 const [uploaded,setUploaded]=useState<string[]|null>(null)
 // A unique handle lets us check an ambiguous network response without creating duplicates.
 const [handle]=useState(()=> "dor-"+crypto.randomUUID())
 async function loadSuppliers(){setLoading(true);setSupplierError("");try{const d=await request("/admin/doravelli/product-settings/new");setSuppliers(d.suppliers||[])}catch(e){setSupplierError(e instanceof Error?e.message:"Erro ao carregar fornecedores.")}finally{setLoading(false)}}
 useEffect(()=>{loadSuppliers()},[])
 async function addSupplier(){if(!newSupplier.trim()||adding||busy)return;setAdding(true);setSupplierError("");try{
 const name=newSupplier.trim();const existing=suppliers.find(s=>s.name.toLocaleLowerCase("pt-BR")===name.toLocaleLowerCase("pt-BR"))
 if(existing){setSupplier(existing.id);setNewSupplier("");return}
 await request("/admin/doravelli/business","POST",{action:"supplier_save",name,is_test:false})
 const d=await request("/admin/doravelli/product-settings/new");const list:Supplier[]=d.suppliers||[];setSuppliers(list);const found=list.find(s=>s.name===name);if(found)setSupplier(found.id);setNewSupplier("")
 }catch(e){setSupplierError(e instanceof Error?e.message:"Erro ao cadastrar fornecedor.")}finally{setAdding(false)}}
 function addFiles(files:FileList|null){if(!files)return;setError("");const list=Array.from(files);if(list.some(f=>!["image/jpeg","image/png","image/webp","image/gif"].includes(f.type)||f.size>10*1024*1024)){setError("Use imagens JPG, PNG, WEBP ou GIF de até 10 MB.");return}if(photos.length+list.length>8){setError("Selecione até 8 imagens.");return}setUploaded(null);setPhotos(p=>[...p,...list.map(file=>({file,preview:URL.createObjectURL(file)}))])}
 function removePhoto(i:number){setUploaded(null);setPhotos(p=>{URL.revokeObjectURL(p[i].preview);return p.filter((_,j)=>i!==j)})}
 async function save(){if(busy||created)return;if(!title.trim()){setError("Informe o nome do produto.");return}
 setBusy(true);setError("")
 try{
 // The native product endpoint creates variants, inventory items and automatic SKU.
 const previous=await request("/admin/products?handle="+encodeURIComponent(handle)+"&fields=id,handle,variants.sku")
 const already=(previous.products||[]).find((p:any)=>p.handle===handle)
 if(already){setCreated({id:already.id,sku:already.variants?.[0]?.sku});return}
 let urls=uploaded
 if(!urls){urls=[];if(photos.length){const form=new FormData();photos.forEach(p=>form.append("files",p.file,p.file.name));const up=await request("/admin/uploads","POST",form);urls=(up.files||[]).map((f:any)=>f.url);if(urls!.length!==photos.length||urls!.some(u=>typeof u!=="string"||!u))throw new Error("Não foi possível enviar todas as fotos.")}setUploaded(urls)}
 const payload={title:title.trim(),subtitle:subtitle.trim()||undefined,description:description.trim()||undefined,handle,status:"draft",discountable:true,thumbnail:urls?.[0],images:(urls||[]).map(url=>({url})),options:[{title:"Modelo",values:["Padrão"]}],variants:[{title:"Padrão",options:{Modelo:"Padrão"},manage_inventory:true,allow_backorder:false,prices:[]}],metadata:{doravelli_stock_registration:{supplier_id:supplier||null,color:color.trim(),extra:extra.trim()}}}
 const d=await request("/admin/products","POST",payload)
 if(!d.product?.id)throw new Error("Não foi possível confirmar o cadastro. Tente novamente para verificar.")
 setCreated({id:d.product.id,sku:d.product.variants?.[0]?.sku});photos.forEach(p=>URL.revokeObjectURL(p.preview))
 }catch(e){setError(e instanceof Error?e.message:"Erro ao salvar.")}finally{setBusy(false)}}
 return <Container className="p-0 overflow-hidden"><div className="px-6 py-5 border-b border-ui-border-base"><Heading level="h1">Cadastro de produto para estoque</Heading><p className="txt-small text-ui-fg-subtle mt-1">Cadastro interno. O produto não será publicado na loja nem liberado para vendas.</p></div>
 {created?<div className="p-6 flex flex-col gap-4"><Heading level="h2">Produto cadastrado com sucesso!</Heading><p>SKU: {created.sku||"Gerado automaticamente"}. O produto está em rascunho, com controle de estoque ativo.</p><div className="flex flex-wrap gap-2"><Button onClick={()=>location.assign("/app/products/"+created.id)}>Ver produto e estoque</Button><Button variant="secondary" onClick={()=>location.reload()}>Cadastrar outro produto</Button><Button variant="secondary" onClick={()=>location.assign("/app/products")}>Voltar aos produtos</Button></div></div>:<form className="mx-auto max-w-[780px] p-6 flex flex-col gap-5" onSubmit={e=>{e.preventDefault();save()}}>
 <fieldset disabled={busy} className="flex flex-col gap-5"><div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
 <label className="flex flex-col gap-2 txt-small-plus">Nome do produto *<Input value={title} maxLength={150} required onChange={e=>setTitle(e.target.value)} placeholder="Ex.: Bolsa média"/></label>
 <label className="flex flex-col gap-2 txt-small-plus">Modelo / subtítulo<Input value={subtitle} maxLength={150} onChange={e=>setSubtitle(e.target.value)} placeholder="Ex.: Estruturada"/></label>
 <label className="flex flex-col gap-2 txt-small-plus">Fornecedor<select className={field} value={supplier} onChange={e=>setSupplier(e.target.value)} disabled={loading||adding}><option value="">Sem fornecedor definido</option>{suppliers.filter(s=>s.active&&!s.is_test).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <label className="flex flex-col gap-2 txt-small-plus">Cor<Input value={color} maxLength={80} onChange={e=>setColor(e.target.value)} placeholder="Ex.: Preto, vinho, caramelo"/></label>
 </div>
 <div className="rounded-lg border border-ui-border-base p-3 flex flex-wrap items-end gap-2"><label className="flex flex-1 min-w-[180px] flex-col gap-1 txt-small">Novo fornecedor<Input value={newSupplier} maxLength={150} onChange={e=>setNewSupplier(e.target.value)} placeholder="Digite o nome"/></label><Button type="button" variant="secondary" onClick={addSupplier} disabled={!newSupplier.trim()||adding||loading} isLoading={adding}>Cadastrar fornecedor</Button>{supplierError&&<p role="alert" className="w-full text-ui-fg-error txt-small">{supplierError} <button type="button" onClick={loadSuppliers} className="underline">Tentar novamente</button></p>}</div>
 <label className="flex flex-col gap-2 txt-small-plus">Extra / observações internas<textarea className={field} rows={3} maxLength={500} value={extra} onChange={e=>setExtra(e.target.value)} placeholder="Ex.: acabamento, material, referência de compra ou detalhes adicionais"/></label>
 <label className="flex flex-col gap-2 txt-small-plus">Descrição (opcional)<textarea className={field} rows={3} maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Descrição geral do produto"/></label>
 <div className="flex flex-col gap-2"><Heading level="h2">Fotos do produto</Heading><label className="block border border-dashed border-ui-border-base rounded-lg p-4 cursor-pointer text-center"><span>Selecionar imagens</span><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="block w-full mt-2 txt-small" onChange={e=>{addFiles(e.target.files);e.target.value=""}}/></label>{photos.length>0&&<div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{photos.map((p,i)=><div key={p.preview} className="rounded border border-ui-border-base p-2"><img src={p.preview} alt={"Foto "+(i+1)} className="w-full h-24 object-contain"/><p className="txt-small text-ui-fg-subtle">{i===0?"Foto principal":"Foto "+(i+1)}</p><button type="button" className="txt-small underline" onClick={()=>removePhoto(i)}>Remover</button></div>)}</div>}</div>
 </fieldset><div className="rounded-lg bg-ui-bg-subtle border border-ui-border-base p-3 txt-small">SKU automático · Estoque controlado · Sem preço de venda · Entrada de mercadoria pelo inventário ou compras.</div>
 {error&&<p role="alert" className="text-ui-fg-error txt-small">{error}</p>}
 <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={()=>location.assign("/app/products")}>Cancelar</Button><Button type="submit" isLoading={busy} disabled={busy||adding||!title.trim()}>Salvar no estoque</Button></div>
 </form>}</Container>
}
