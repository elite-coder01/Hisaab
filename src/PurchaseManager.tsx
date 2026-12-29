import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2, Cloud, CloudOff, FileText, Plus, Printer, RefreshCw, Save, Send, Trash2 } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { supabase } from "./lib/supabase";
import { getLocalDatabase } from "./lib/localDb";
import { deleteLocalDocumentDraft, listLocalDocumentDrafts, saveLocalDocumentDraft, type LocalDocumentDraft } from "./lib/localDrafts";

type Supplier={id:string;name:string;phone:string;address:string};
type Product={id:string;name:string;sku:string;unit_name:string;purchase_price_paise:number;track_inventory:boolean};
type CompanyInfo={legal_name:string;phone:string;email:string;address:string;gstin:string};
type Purchase={
  id:string;bill_number:string;supplier_id:string|null;bill_date:string;due_date:string|null;
  status:string;subtotal_paise:number;discount_paise:number;tax_paise:number;total_paise:number;
  notes:string;supplier_invoice_number:string;tax_mode:string;supply_type:string;
  place_of_supply_state_code:string;payment_mode:string;payment_method:string;paid_paise:number;
};
type PurchaseItem={id:string;product_id:string|null;description:string;quantity:number;unit_cost_paise:number;discount_paise:number;tax_paise:number;line_total_paise:number;tax_rate_bps:number;tax_type:string;hsn_code:string};
type Line={key:string;product_id:string;description:string;quantity:string;unit_cost:string;discount:string;tax_rate:string;hsn_code:string};
type Props=Record<string,never>;
const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2,maximumFractionDigits:2});
const rates=[{label:"0%",value:"0"},{label:"5%",value:"500"},{label:"12%",value:"1200"},{label:"18%",value:"1800"},{label:"28%",value:"2800"}];
const today=()=>new Date().toISOString().slice(0,10);
const newLine=():Line=>({key:crypto.randomUUID(),product_id:"",description:"",quantity:"1",unit_cost:"0.00",discount:"0.00",tax_rate:"0",hsn_code:""});
const rupees=(paise:number)=>money.format((Number(paise)||0)/100);
function totals(lines:Line[],taxMode:string){
  return lines.reduce((a,l)=>{
    const qty=Number(l.quantity)||0,cost=Math.round((Number(l.unit_cost)||0)*100),discount=Math.round((Number(l.discount)||0)*100);
    const base=Math.max(0,Math.round(qty*cost)),disc=Math.min(base,Math.max(0,discount));
    const tax=taxMode==="GST"?Math.round((base-disc)*(Number(l.tax_rate)||0)/10000):0;
    a.subtotal+=base;a.discount+=disc;a.tax+=tax;a.total+=base-disc+tax;return a;
  },{subtotal:0,discount:0,tax:0,total:0});
}

export default function PurchaseManager(_props:Props){
  const company=useActiveCompany();
  const [suppliers,setSuppliers]=useState<Supplier[]>([]);
  const [products,setProducts]=useState<Product[]>([]);
  const [business,setBusiness]=useState<CompanyInfo>({legal_name:"",phone:"",email:"",address:"",gstin:""});
  const [purchases,setPurchases]=useState<Purchase[]>([]);
  const [items,setItems]=useState<PurchaseItem[]>([]);
  const [selected,setSelected]=useState<Purchase|null>(null);
  const [localDrafts,setLocalDrafts]=useState<LocalDocumentDraft[]>([]);
  const [localDraftId,setLocalDraftId]=useState<string|null>(null);
  const [supplierId,setSupplierId]=useState("");
  const [billDate,setBillDate]=useState(today());
  const [dueDate,setDueDate]=useState("");
  const [supplierInvoiceNumber,setSupplierInvoiceNumber]=useState("");
  const [taxMode,setTaxMode]=useState("NON_GST");
  const [supplyType,setSupplyType]=useState("INTRA");
  const [stateCode,setStateCode]=useState("");
  const [paymentMode,setPaymentMode]=useState("CREDIT");
  const [paymentMethod,setPaymentMethod]=useState("CASH");
  const [paidAmount,setPaidAmount]=useState("0");
  const [notes,setNotes]=useState("");
  const [lines,setLines]=useState<Line[]>([newLine()]);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [online,setOnline]=useState(typeof navigator==="undefined"?true:navigator.onLine);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [mode,setMode]=useState<"list"|"editor"|"view">("list");
  const [printMode,setPrintMode]=useState(false);
  const total=useMemo(()=>totals(lines,taxMode),[lines,taxMode]);
  const due=total.total-(paymentMode==="CASH"?total.total:paymentMode==="CREDIT"?0:Math.round((Number(paidAmount)||0)*100));
  const selectedSupplier=suppliers.find(s=>s.id===(selected?.supplier_id||supplierId));

  const load=useCallback(async()=>{
    if(!company?.companyId)return;
    const drafts=await listLocalDocumentDrafts(company.companyId,"PURCHASE");
    setLocalDrafts(drafts);
    if(!supabase||!navigator.onLine) {
      const db=await getLocalDatabase();
      const [partyRows,productRows]=await Promise.all([
        db.select<{payload_json:string}[]>("SELECT payload_json FROM cached_entities WHERE company_id=? AND entity_type='party'",[company.companyId]),
        db.select<{payload_json:string}[]>("SELECT payload_json FROM cached_entities WHERE company_id=? AND entity_type='product'",[company.companyId]),
      ]);
      const parties=partyRows.flatMap(row=>{try{return [JSON.parse(row.payload_json) as Supplier & {_kind?:string}];}catch{return [];}});
      const cachedProducts=productRows.flatMap(row=>{try{return [JSON.parse(row.payload_json) as Product];}catch{return [];}});
      setSuppliers(parties.filter(row=>(row as Supplier & {_kind?:string})._kind==="suppliers"||!("_kind" in row)));
      setProducts(cachedProducts.filter(row=>!(row as Product & {deleted_at?:string|null}).deleted_at));
      return;
    }
    const session=await supabase.auth.getSession();
    if(!session.data.session)return;
    for(const draft of drafts) {
      try {
        const data=JSON.parse(draft.payload_json) as {supplierId:string;billDate:string;dueDate:string;supplierInvoiceNumber:string;taxMode:string;supplyType:string;stateCode:string;paymentMode:string;paymentMethod:string;paidAmount:string;notes:string;lines:Line[]};
        const draftTotal=totals(data.lines,data.taxMode);
        const paid=data.paymentMode==="CASH"?draftTotal.total:data.paymentMode==="CREDIT"?0:Math.round((Number(data.paidAmount)||0)*100);
        const result=await supabase.rpc("save_purchase_draft",{
          p_company_id:company.companyId,p_purchase_id:draft.id,p_supplier_id:data.supplierId,
          p_bill_date:data.billDate,p_due_date:data.dueDate||null,p_supplier_invoice_number:data.supplierInvoiceNumber,
          p_tax_mode:data.taxMode,p_supply_type:data.supplyType,p_place_of_supply_state_code:data.stateCode,
          p_payment_mode:data.paymentMode,p_payment_method:data.paymentMethod,p_paid_paise:paid,p_notes:data.notes,
          p_lines:data.lines.map(line=>({product_id:line.product_id||null,description:line.description.trim(),quantity:Number(line.quantity),
            unit_cost_paise:Math.round(Number(line.unit_cost)*100),discount_paise:Math.round(Number(line.discount)*100),
            tax_rate_bps:data.taxMode==="GST"?Number(line.tax_rate):0,hsn_code:line.hsn_code})),
        });
        if(!result.error)await deleteLocalDocumentDraft(company.companyId,"PURCHASE",draft.id);
      } catch { /* Keep malformed or temporarily unsyncable drafts for user review. */ }
    }
    const remainingDrafts=await listLocalDocumentDrafts(company.companyId,"PURCHASE");
    setLocalDrafts(remainingDrafts);
    const [s,p,b]=await Promise.all([
      supabase.from("suppliers").select("id,name,phone,address").eq("company_id",company.companyId).is("deleted_at",null).order("name"),
      supabase.from("products").select("id,name,sku,unit_name,purchase_price_paise,track_inventory").eq("company_id",company.companyId).is("deleted_at",null).order("name"),
      supabase.from("purchases").select("id,bill_number,supplier_id,bill_date,due_date,status,subtotal_paise,discount_paise,tax_paise,total_paise,notes,supplier_invoice_number,tax_mode,supply_type,place_of_supply_state_code,payment_mode,payment_method,paid_paise").eq("company_id",company.companyId).order("created_at",{ascending:false}).limit(100),
    ]);
    const settings=await supabase.from("company_settings").select("legal_name,phone,email,address,gstin").eq("company_id",company.companyId).maybeSingle();
    if(s.error)throw s.error;if(p.error)throw p.error;if(b.error)throw b.error;if(settings.error)throw settings.error;
    setSuppliers(s.data??[]);setProducts(p.data??[]);setPurchases((b.data??[]) as Purchase[]);
    setBusiness(settings.data??{legal_name:company.companyName,phone:"",email:"",address:"",gstin:""});
  },[company?.companyId]);

  useEffect(()=>{let alive=true;setLoading(true);load().catch(e=>alive&&setError(e.message||"Could not load purchases.")).finally(()=>alive&&setLoading(false));return()=>{alive=false;};},[load]);
  useEffect(()=>{const on=()=>{setOnline(true);void load();},off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off);};},[load]);

  function resetEditor(){
    setSelected(null);setLocalDraftId(null);setItems([]);setSupplierId("");setBillDate(today());setDueDate("");setSupplierInvoiceNumber("");
    setTaxMode("NON_GST");setSupplyType("INTRA");setStateCode("");setPaymentMode("CREDIT");
    setPaymentMethod("CASH");setPaidAmount("0");setNotes("");setLines([newLine()]);
    setError("");setNotice("");setMode("editor");
  }
  async function openLocalDraft(draft:LocalDocumentDraft) {
    try {
      const data=JSON.parse(draft.payload_json) as {supplierId:string;billDate:string;dueDate:string;supplierInvoiceNumber:string;taxMode:string;supplyType:string;stateCode:string;paymentMode:string;paymentMethod:string;paidAmount:string;notes:string;lines:Line[]};
      setSelected(null);setLocalDraftId(draft.id);setItems([]);
      setSupplierId(data.supplierId);setBillDate(data.billDate);setDueDate(data.dueDate);
      setSupplierInvoiceNumber(data.supplierInvoiceNumber);setTaxMode(data.taxMode);setSupplyType(data.supplyType);
      setStateCode(data.stateCode);setPaymentMode(data.paymentMode);setPaymentMethod(data.paymentMethod);
      setPaidAmount(data.paidAmount);setNotes(data.notes);setLines(data.lines);
      setError("");setNotice("Local-only draft. Save it while online to create a cloud draft.");setMode("editor");
    } catch { setError("This local purchase draft is damaged and cannot be opened."); }
  }
  async function openPurchase(p:Purchase){
    setSelected(p);setError("");setNotice("");
    if(!supabase||!company?.companyId)return;
    const r=await supabase.from("purchase_items").select("id,product_id,description,quantity,unit_cost_paise,discount_paise,tax_paise,line_total_paise,tax_rate_bps,tax_type,hsn_code").eq("company_id",company.companyId).eq("purchase_id",p.id);
    if(r.error){setError(r.error.message);return;}
    setItems((r.data??[]) as PurchaseItem[]);
    setMode(p.status==="DRAFT"?"editor":"view");
    setSupplierId(p.supplier_id??"");setBillDate(p.bill_date);setDueDate(p.due_date??"");
    setSupplierInvoiceNumber(p.supplier_invoice_number??"");setTaxMode(p.tax_mode??"NON_GST");
    setSupplyType(p.supply_type??"INTRA");setStateCode(p.place_of_supply_state_code??"");
    setPaymentMode(p.payment_mode??"CREDIT");setPaymentMethod(p.payment_method??"CASH");
    setPaidAmount(((p.paid_paise??0)/100).toFixed(2));setNotes(p.notes??"");
    setLines((r.data??[]).map((it:any)=>({key:it.id,product_id:it.product_id??"",description:it.description,
      quantity:String(it.quantity),unit_cost:(it.unit_cost_paise/100).toFixed(2),
      discount:(it.discount_paise/100).toFixed(2),tax_rate:String(it.tax_rate_bps),hsn_code:it.hsn_code??""})));
  }
  function updateLine(key:string,patch:Partial<Line>){setLines(prev=>prev.map(l=>l.key===key?{...l,...patch}:l));}
  function chooseProduct(key:string,id:string){
    const p=products.find(x=>x.id===id);
    updateLine(key,p?{product_id:id,description:p.name,unit_cost:(p.purchase_price_paise/100).toFixed(2)}:{product_id:"",description:""});
  }

  async function saveDraft(post:boolean){
    if(!company?.companyId||!supabase){setError("Cloud connection is not configured.");return;}
    if(!navigator.onLine){setError("Purchase draft save/post currently requires internet. Offline purchase queue is not enabled yet.");return;}
    if(!supplierId){setError("Select a supplier before saving the purchase.");return;}
    if(lines.length===0||lines.some(l=>!l.description.trim()||Number(l.quantity)<=0||Number(l.unit_cost)<0||Number(l.discount)<0)){
      setError("Check every line: description, positive quantity and valid costs are required.");return;
    }
    if(total.total<=0){setError("Purchase total must be greater than zero.");return;}
    const paid=paymentMode==="CASH"?total.total:paymentMode==="CREDIT"?0:Math.round((Number(paidAmount)||0)*100);
    if(paymentMode==="PARTIAL"&&(paid<=0||paid>=total.total)){setError("Partial payment must be more than zero and less than the bill total.");return;}
    setSaving(true);setError("");setNotice("");
    try{
      const payload=lines.map(l=>({product_id:l.product_id||null,description:l.description.trim(),
        quantity:Number(l.quantity),unit_cost_paise:Math.round(Number(l.unit_cost)*100),
        discount_paise:Math.round(Number(l.discount)*100),tax_rate_bps:taxMode==="GST"?Number(l.tax_rate):0,hsn_code:l.hsn_code}));
      if(!navigator.onLine) {
        if(post) throw new Error("Posting requires an internet connection. Save the purchase as a local draft first.");
        const id=localDraftId??crypto.randomUUID();
        await saveLocalDocumentDraft(company.companyId,"PURCHASE",id,{supplierId,billDate,dueDate,supplierInvoiceNumber,taxMode,supplyType,stateCode,paymentMode,paymentMethod,paidAmount,notes,lines});
        setLocalDraftId(id);
        setNotice("Saved on this device only. It will remain here until you save it to the cloud.");
        await load();
        return;
      }
      const saved=await supabase.rpc("save_purchase_draft",{
        p_company_id:company.companyId,p_purchase_id:selected?.id??localDraftId??null,p_supplier_id:supplierId,
        p_bill_date:billDate,p_due_date:dueDate||null,p_supplier_invoice_number:supplierInvoiceNumber,
        p_tax_mode:taxMode,p_supply_type:supplyType,p_place_of_supply_state_code:stateCode,
        p_payment_mode:paymentMode,p_payment_method:paymentMethod,p_paid_paise:paid,p_notes:notes,p_lines:payload,
      });
      if(saved.error)throw saved.error;
      if(localDraftId){await deleteLocalDocumentDraft(company.companyId,"PURCHASE",localDraftId);setLocalDraftId(null);}
      if(post){
        const posted=await supabase.rpc("post_purchase_bill",{p_company_id:company.companyId,p_purchase_id:saved.data});
        if(posted.error)throw posted.error;
        setNotice("Purchase posted: "+posted.data.bill_number);
      }else setNotice("Purchase draft saved successfully.");
      await load();
      const refreshed=await supabase.from("purchases").select("id,bill_number,supplier_id,bill_date,due_date,status,subtotal_paise,discount_paise,tax_paise,total_paise,notes,supplier_invoice_number,tax_mode,supply_type,place_of_supply_state_code,payment_mode,payment_method,paid_paise").eq("company_id",company.companyId).eq("id",saved.data).single();
      if(!refreshed.error)await openPurchase(refreshed.data as Purchase);
    }catch(e:any){setError(e.message||"Could not save purchase bill.");}
    finally{setSaving(false);}
  }
  function printBill(){setPrintMode(true);window.setTimeout(()=>{window.print();setPrintMode(false);},150);}

  if(!supabase)return <div className="purchase-page"><div className="party-feedback party-error">Supabase connection is not configured.</div></div>;
  return <div className={`purchase-page ${printMode?"printing-purchase":""}`}>
    {mode==="list"?<>
      <div className="purchase-heading"><div><div className="eyebrow">SUPPLIER BILLING & STOCK RECEIVING</div><h2>Purchase Bills</h2><p>Record supplier invoices and receive inventory.</p></div><button className="primary-button" onClick={resetEditor}><Plus size={16}/> New purchase</button></div>
      <div className="purchase-status"><span className={online?"online":"offline"}>{online?<Cloud size={15}/>:<CloudOff size={15}/>} {online?"Cloud connected":"Offline"}</span><span>{purchases.length} recent bills</span><button className="secondary-button" onClick={()=>void load()}><RefreshCw size={14}/> Refresh</button></div>
      {localDrafts.length>0&&<section className="panel local-drafts-panel"><div className="local-drafts-heading"><strong>Saved on this device</strong><span>{localDrafts.length} local draft{localDrafts.length===1?"":"s"}</span></div>{localDrafts.map(d=><button type="button" className="local-draft-row" key={d.id} onClick={()=>void openLocalDraft(d)}><span><strong>Local purchase draft</strong><small>Updated {new Date(d.updated_at).toLocaleString("en-IN")}</small></span><span className="local-only-badge">LOCAL ONLY</span></button>)}</section>}
      {(error||notice)&&<div className={`party-feedback ${error?"party-error":"party-notice"}`}>{error||notice}</div>}
      <section className="panel purchase-list-panel">
        {loading?<div className="party-empty"><RefreshCw className="spin"/>Loading purchases…</div>:purchases.length===0?
          <div className="party-empty"><FileText size={24}/><strong>No purchase bills yet</strong><span>Create the first supplier bill to receive stock.</span><button className="primary-button" onClick={resetEditor}><Plus size={15}/> New purchase</button></div>:
          <div className="party-table-scroll"><table className="party-table"><thead><tr><th>Bill no.</th><th>Date</th><th>Supplier</th><th>Status</th><th>Total</th><th>Due</th></tr></thead><tbody>
            {purchases.map(p=><tr key={p.id} className="purchase-click-row" onClick={()=>void openPurchase(p)}>
              <td><strong>{p.bill_number}</strong></td><td>{p.bill_date}</td>
              <td>{suppliers.find(s=>s.id===p.supplier_id)?.name??"Supplier"}</td>
              <td><span className={`sales-badge ${p.status.toLowerCase()}`}>{p.status}</span></td>
              <td className="party-money">{rupees(p.total_paise)}</td><td className="party-money">{rupees(p.total_paise-p.paid_paise)}</td>
            </tr>)}
          </tbody></table></div>}
      </section>
    </>:<>
      <div className="purchase-heading purchase-editor-heading">
        <button className="secondary-button" onClick={()=>{setMode("list");setSelected(null);void load();}}><ArrowLeft size={15}/> Purchases</button>
        <div><div className="eyebrow">{selected?"PURCHASE DETAILS":"NEW SUPPLIER BILL"}</div><h2>{selected?.bill_number??"New purchase"}</h2></div>
        <span className={`sales-badge ${selected?.status?.toLowerCase()??"draft"}`}>{selected?.status??"DRAFT"}</span>
      </div>
      {(error||notice)&&<div className={`party-feedback ${error?"party-error":"party-notice"}`}>{error||notice}</div>}
      <div className="purchase-editor-grid">
        <section className="panel purchase-form-panel">
          <div className="sales-section-title">Supplier & bill information</div>
          <div className="purchase-form-grid">
            <label>Supplier *<select disabled={selected?.status==="POSTED"} value={supplierId} onChange={e=>setSupplierId(e.target.value)}><option value="">Select supplier</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}{s.phone?" · "+s.phone:""}</option>)}</select></label>
            <label>Supplier invoice number<input disabled={selected?.status==="POSTED"} value={supplierInvoiceNumber} onChange={e=>setSupplierInvoiceNumber(e.target.value)} placeholder="Supplier's bill reference"/></label>
            <label>Bill date<input disabled={selected?.status==="POSTED"} type="date" value={billDate} onChange={e=>setBillDate(e.target.value)}/></label>
            <label>Due date<input disabled={selected?.status==="POSTED"} type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label>
            <label>Purchase type<select disabled={selected?.status==="POSTED"} value={taxMode} onChange={e=>setTaxMode(e.target.value)}><option value="NON_GST">Non-GST</option><option value="GST">GST Purchase</option></select></label>
            {taxMode==="GST"&&<><label>Supply type<select disabled={selected?.status==="POSTED"} value={supplyType} onChange={e=>setSupplyType(e.target.value)}><option value="INTRA">Intra-state (CGST + SGST)</option><option value="INTER">Inter-state (IGST)</option></select></label>
              <label>Place of supply state code<input disabled={selected?.status==="POSTED"} maxLength={2} value={stateCode} onChange={e=>setStateCode(e.target.value.replace(/\D/g,"").slice(0,2))} placeholder="e.g. 24"/></label></>}
          </div>
          <div className="sales-section-title sales-items-title">Purchased items</div>
          <div className="sales-line-list">{lines.map((line,index)=><div className="sales-line-card" key={line.key}>
            <div className="sales-line-top"><strong>Item {index+1}</strong>{selected?.status!=="POSTED"&&<button className="sales-remove-line" onClick={()=>setLines(prev=>prev.filter(l=>l.key!==line.key))} aria-label="Remove item"><Trash2 size={15}/></button>}</div>
            <label>Product<select disabled={selected?.status==="POSTED"} value={line.product_id} onChange={e=>chooseProduct(line.key,e.target.value)}><option value="">Custom / select product</option>{products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
            <label>Description<input disabled={selected?.status==="POSTED"} value={line.description} onChange={e=>updateLine(line.key,{description:e.target.value})} placeholder="Purchased item description"/></label>
            <label>HSN / SAC<input disabled={selected?.status==="POSTED"} maxLength={8} value={line.hsn_code} onChange={e=>updateLine(line.key,{hsn_code:e.target.value.replace(/[^0-9]/g,"").slice(0,8)})} placeholder="Optional code"/></label>
            <div className="sales-line-fields"><label>Qty<input disabled={selected?.status==="POSTED"} type="number" min="0.001" step="0.001" value={line.quantity} onChange={e=>updateLine(line.key,{quantity:e.target.value})}/></label>
              <label>Cost (₹)<input disabled={selected?.status==="POSTED"} type="number" min="0" step="0.01" value={line.unit_cost} onChange={e=>updateLine(line.key,{unit_cost:e.target.value})}/></label>
              <label>Discount (₹)<input disabled={selected?.status==="POSTED"} type="number" min="0" step="0.01" value={line.discount} onChange={e=>updateLine(line.key,{discount:e.target.value})}/></label>
              {taxMode==="GST"&&<label>GST rate<select disabled={selected?.status==="POSTED"} value={line.tax_rate} onChange={e=>updateLine(line.key,{tax_rate:e.target.value})}>{rates.map(r=><option key={r.value} value={r.value}>{r.label}</option>)}</select></label>}
            </div>
            <div className="sales-line-total">Line total <strong>{rupees(totals([line],taxMode).total)}</strong></div>
          </div>)}</div>
          {selected?.status!=="POSTED"&&<button className="secondary-button sales-add-line" onClick={()=>setLines(prev=>[...prev,newLine()])}><Plus size={15}/> Add item</button>}
          <label className="sales-notes-label">Notes<textarea disabled={selected?.status==="POSTED"} rows={3} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Optional purchase notes"/></label>
        </section>
        <aside className="purchase-summary-column">
          <section className="panel sales-summary-panel"><div className="sales-section-title">Payment details</div>
            <label>Payment mode<select disabled={selected?.status==="POSTED"} value={paymentMode} onChange={e=>setPaymentMode(e.target.value)}><option value="CASH">Cash / Paid in full</option><option value="CREDIT">Credit / Unpaid</option><option value="PARTIAL">Partial payment</option></select></label>
            {paymentMode!=="CREDIT"&&<label>Payment method<select disabled={selected?.status==="POSTED"} value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value)}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank transfer</option><option value="CHEQUE">Cheque</option><option value="OTHER">Other</option></select></label>}
            {paymentMode==="PARTIAL"&&<label>Amount paid (₹)<input disabled={selected?.status==="POSTED"} type="number" min="0.01" step="0.01" value={paidAmount} onChange={e=>setPaidAmount(e.target.value)}/></label>}
            <div className="sales-totals"><div><span>Subtotal</span><strong>{rupees(total.subtotal)}</strong></div><div><span>Discount</span><strong>− {rupees(total.discount)}</strong></div><div><span>Input tax</span><strong>{rupees(total.tax)}</strong></div>
              <div className="sales-grand-total"><span>Bill total</span><strong>{rupees(total.total)}</strong></div>
              <div><span>Paid</span><strong>{rupees(paymentMode==="CASH"?total.total:paymentMode==="CREDIT"?0:Math.round((Number(paidAmount)||0)*100))}</strong></div>
              <div><span>Supplier balance</span><strong>{rupees(due)}</strong></div>
            </div>
          </section>
          <section className="panel sales-actions-panel">
            {selected?.status==="POSTED"?<>
              <button className="primary-button" onClick={()=>printBill()}><Printer size={16}/> Print purchase voucher</button>
              <div className="sales-immutable-note"><CheckCircle2 size={16}/> Posted bills are locked. Corrections require a purchase return/reversal.</div>
            </>:<>
              <button className="secondary-button" disabled={saving} onClick={()=>void saveDraft(false)}><Save size={16}/>{saving?"Saving…":"Save draft"}</button>
              <button className="primary-button" disabled={saving||!online||!!localDraftId} onClick={()=>void saveDraft(true)}><Send size={16}/>{saving?"Processing…":"Post purchase"}</button>
              <div className="sales-immutable-note">Posting assigns the bill number, increases stock, records supplier payment and creates balanced accounting entries.</div>
            </>}
          </section>
        </aside>
      </div>
      {mode==="view"&&selected?.status==="POSTED"&&<section className="panel purchase-print-document">
        <div className="sales-print-head"><div><h2>{business.legal_name||company?.companyName||"Business"}</h2><span>{business.address}</span><span>{business.phone}{business.email?" · "+business.email:""}</span>{selected.tax_mode==="GST"&&<span>GSTIN: {business.gstin}</span>}<span>Purchase Voucher · {selected.tax_mode==="GST"?"GST Purchase":"Non-GST Purchase"}</span></div><strong>{selected.bill_number}</strong></div>
        <div className="sales-print-meta"><div><b>Supplier</b><br/>{selectedSupplier?.name??"Supplier"}<br/>{selectedSupplier?.address??""}</div><div><b>Supplier invoice</b><br/>{selected.supplier_invoice_number||"—"}<br/><b>Bill date</b><br/>{selected.bill_date}<br/><b>Due date</b><br/>{selected.due_date??"—"}</div></div>
        <table className="sales-print-table"><thead><tr><th>Item</th><th>HSN</th><th>Qty</th><th>Cost</th><th>Discount</th><th>Tax</th><th>Total</th></tr></thead><tbody>{items.map(it=><tr key={it.id}><td>{it.description}</td><td>{it.hsn_code||"—"}</td><td>{it.quantity}</td><td>{rupees(it.unit_cost_paise)}</td><td>{rupees(it.discount_paise)}</td><td>{rupees(it.tax_paise)}{it.tax_type!=="NONE"?" · "+it.tax_type:""}</td><td>{rupees(it.line_total_paise)}</td></tr>)}</tbody></table>
        <div className="sales-print-total"><div>Subtotal: {rupees(selected.subtotal_paise)}</div><div>Discount: {rupees(selected.discount_paise)}</div><div>Input tax: {rupees(selected.tax_paise)}</div><strong>Total: {rupees(selected.total_paise)}</strong><div>Paid: {rupees(selected.paid_paise)}</div><div>Balance: {rupees(selected.total_paise-selected.paid_paise)}</div></div><p className="sales-print-notes">{selected.notes}</p>
      </section>}
    </>}
  </div>;
}