import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2, Cloud, CloudOff, FileText, Plus, Printer, RefreshCw, Save, Send, Trash2 } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { supabase } from "./lib/supabase";
import { getLocalDatabase } from "./lib/localDb";
import { deleteLocalDocumentDraft, listLocalDocumentDrafts, saveLocalDocumentDraft, type LocalDocumentDraft } from "./lib/localDrafts";

type Customer = { id:string; name:string; phone:string; address:string; gstin?:string };
type Product = { id:string; name:string; sku:string; unit_name:string; sale_price_paise:number; track_inventory:boolean };
type CompanyInfo = { legal_name:string; phone:string; email:string; address:string; gstin:string };
type Sale = {
  id:string; invoice_number:string; customer_id:string|null; invoice_date:string; due_date:string|null;
  status:string; subtotal_paise:number; discount_paise:number; tax_paise:number; total_paise:number;
  notes:string; tax_mode:string; supply_type:string; place_of_supply_state_code:string; payment_mode:string; payment_method:string; paid_paise:number;
};
type Line = { key:string; product_id:string; description:string; quantity:string; unit_price:string; discount:string; tax_rate:string; hsn_code:string };
type SaleItem = { id:string; product_id:string|null; description:string; quantity:number; unit_price_paise:number; discount_paise:number; tax_paise:number; line_total_paise:number; tax_rate_bps:number; tax_type:string; hsn_code:string };
type Props = Record<string,never>;

const money = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2,maximumFractionDigits:2});
const rates = [{label:"0%",value:"0"},{label:"5%",value:"500"},{label:"12%",value:"1200"},{label:"18%",value:"1800"},{label:"28%",value:"2800"}];
const today = () => new Date().toISOString().slice(0,10);
const newLine = ():Line => ({key:crypto.randomUUID(),product_id:"",description:"",quantity:"1",unit_price:"0.00",discount:"0.00",tax_rate:"0",hsn_code:""});
const rupees = (paise:number) => money.format((Number(paise)||0)/100);

function totals(lines:Line[],taxMode:string) {
  return lines.reduce((acc,line)=>{
    const qty=Number(line.quantity)||0,price=Math.round((Number(line.unit_price)||0)*100),discount=Math.round((Number(line.discount)||0)*100);
    const base=Math.max(0,Math.round(qty*price));
    const disc=Math.min(base,Math.max(0,discount));
    const tax=taxMode==="GST"?Math.round((base-disc)*(Number(line.tax_rate)||0)/10000):0;
    acc.subtotal+=base;acc.discount+=disc;acc.tax+=tax;acc.total+=base-disc+tax;
    return acc;
  },{subtotal:0,discount:0,tax:0,total:0});
}

export default function SalesManager(_props:Props) {
  const company=useActiveCompany();
  const [customers,setCustomers]=useState<Customer[]>([]);
  const [business,setBusiness]=useState<CompanyInfo>({legal_name:"",phone:"",email:"",address:"",gstin:""});
  const [products,setProducts]=useState<Product[]>([]);
  const [sales,setSales]=useState<Sale[]>([]);
  const [items,setItems]=useState<SaleItem[]>([]);
  const [selected,setSelected]=useState<Sale|null>(null);
  const [localDrafts,setLocalDrafts]=useState<LocalDocumentDraft[]>([]);
  const [localDraftId,setLocalDraftId]=useState<string|null>(null);
  const [customerId,setCustomerId]=useState("");
  const [invoiceDate,setInvoiceDate]=useState(today());
  const [dueDate,setDueDate]=useState("");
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
  const selectedCustomer=customers.find(c=>c.id===(selected?.customer_id||customerId));
  const due=total.total-(paymentMode==="CASH"?total.total:paymentMode==="CREDIT"?0:Math.round((Number(paidAmount)||0)*100));

  const load=useCallback(async()=>{
    if(!company?.companyId)return;
    const drafts=await listLocalDocumentDrafts(company.companyId,"SALE");
    setLocalDrafts(drafts);
    if(!supabase||!navigator.onLine) {
      const db=await getLocalDatabase();
      const [partyRows,productRows]=await Promise.all([
        db.select<{payload_json:string}[]>("SELECT payload_json FROM cached_entities WHERE company_id=? AND entity_type='party'",[company.companyId]),
        db.select<{payload_json:string}[]>("SELECT payload_json FROM cached_entities WHERE company_id=? AND entity_type='product'",[company.companyId]),
      ]);
      const parties=partyRows.flatMap(row=>{try{return [JSON.parse(row.payload_json) as Customer & {_kind?:string}];}catch{return [];}});
      const cachedProducts=productRows.flatMap(row=>{try{return [JSON.parse(row.payload_json) as Product];}catch{return [];}});
      setCustomers(parties.filter(row=>(row as Customer & {_kind?:string})._kind==="customers"||!("_kind" in row)));
      setProducts(cachedProducts.filter(row=>!(row as Product & {deleted_at?:string|null}).deleted_at));
      return;
    }
    const session=await supabase.auth.getSession();
    if(!session.data.session)return;
    for(const draft of drafts) {
      try {
        const data=JSON.parse(draft.payload_json) as {customerId:string;invoiceDate:string;dueDate:string;taxMode:string;supplyType:string;stateCode:string;paymentMode:string;paymentMethod:string;paidAmount:string;notes:string;lines:Line[]};
        const draftTotal=totals(data.lines,data.taxMode);
        const paid=data.paymentMode==="CASH"?draftTotal.total:data.paymentMode==="CREDIT"?0:Math.round((Number(data.paidAmount)||0)*100);
        const result=await supabase.rpc("save_sale_draft",{
          p_company_id:company.companyId,p_sale_id:draft.id,p_customer_id:data.customerId,
          p_invoice_date:data.invoiceDate,p_due_date:data.dueDate||null,p_tax_mode:data.taxMode,
          p_supply_type:data.supplyType,p_place_of_supply_state_code:data.stateCode,
          p_payment_mode:data.paymentMode,p_payment_method:data.paymentMethod,p_paid_paise:paid,p_notes:data.notes,
          p_lines:data.lines.map(line=>({product_id:line.product_id||null,description:line.description.trim(),quantity:Number(line.quantity),
            unit_price_paise:Math.round(Number(line.unit_price)*100),discount_paise:Math.round(Number(line.discount)*100),
            tax_rate_bps:data.taxMode==="GST"?Number(line.tax_rate):0,hsn_code:line.hsn_code})),
        });
        if(!result.error)await deleteLocalDocumentDraft(company.companyId,"SALE",draft.id);
      } catch { /* Keep malformed or temporarily unsyncable drafts for user review. */ }
    }
    const remainingDrafts=await listLocalDocumentDrafts(company.companyId,"SALE");
    setLocalDrafts(remainingDrafts);
    const [c,p,s]=await Promise.all([
      supabase.from("customers").select("id,name,phone,address").eq("company_id",company.companyId).is("deleted_at",null).order("name"),
      supabase.from("products").select("id,name,sku,unit_name,sale_price_paise,track_inventory").eq("company_id",company.companyId).is("deleted_at",null).order("name"),
      supabase.from("sales").select("id,invoice_number,customer_id,invoice_date,due_date,status,subtotal_paise,discount_paise,tax_paise,total_paise,notes,tax_mode,supply_type,place_of_supply_state_code,payment_mode,payment_method,paid_paise").eq("company_id",company.companyId).order("created_at",{ascending:false}).limit(100),
    ]);
    const settings=await supabase.from("company_settings").select("legal_name,phone,email,address,gstin").eq("company_id",company.companyId).maybeSingle();
    if(c.error)throw c.error;if(p.error)throw p.error;if(s.error)throw s.error;if(settings.error)throw settings.error;
    setBusiness(settings.data??{legal_name:company.companyName,phone:"",email:"",address:"",gstin:""});
    setCustomers(c.data??[]);setProducts(p.data??[]);setSales((s.data??[]) as Sale[]);
  },[company?.companyId]);

  useEffect(()=>{let alive=true;setLoading(true);load().catch(e=>alive&&setError(e.message||"Could not load sales.")).finally(()=>alive&&setLoading(false));return()=>{alive=false;};},[load]);
  useEffect(()=>{const on=()=>{setOnline(true);void load();},off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off);};},[load]);

  function resetEditor() {
    setSelected(null);setLocalDraftId(null);setItems([]);setCustomerId("");setInvoiceDate(today());setDueDate("");
    setTaxMode("NON_GST");setSupplyType("INTRA");setStateCode("");setPaymentMode("CREDIT");
    setPaymentMethod("CASH");setPaidAmount("0");setNotes("");setLines([newLine()]);
    setError("");setNotice("");setMode("editor");
  }
  async function openLocalDraft(draft:LocalDocumentDraft) {
    try {
      const data=JSON.parse(draft.payload_json) as {customerId:string;invoiceDate:string;dueDate:string;taxMode:string;supplyType:string;stateCode:string;paymentMode:string;paymentMethod:string;paidAmount:string;notes:string;lines:Line[]};
      setSelected(null);setLocalDraftId(draft.id);setItems([]);
      setCustomerId(data.customerId);setInvoiceDate(data.invoiceDate);setDueDate(data.dueDate);
      setTaxMode(data.taxMode);setSupplyType(data.supplyType);setStateCode(data.stateCode);
      setPaymentMode(data.paymentMode);setPaymentMethod(data.paymentMethod);setPaidAmount(data.paidAmount);
      setNotes(data.notes);setLines(data.lines);setError("");setNotice("Local-only draft. Save it while online to create a cloud draft.");
      setMode("editor");
    } catch { setError("This local draft is damaged and cannot be opened."); }
  }
  async function openSale(sale:Sale) {
    setSelected(sale);setError("");setNotice("");
    if(!supabase||!company?.companyId)return;
    const r=await supabase.from("sale_items").select("id,product_id,description,quantity,unit_price_paise,discount_paise,tax_paise,line_total_paise,tax_rate_bps,tax_type,hsn_code").eq("company_id",company.companyId).eq("sale_id",sale.id);
    if(r.error){setError(r.error.message);return;}
    setItems((r.data??[]) as SaleItem[]);
    setMode(sale.status==="DRAFT"?"editor":"view");
    setCustomerId(sale.customer_id??"");setInvoiceDate(sale.invoice_date);setDueDate(sale.due_date??"");
    setTaxMode(sale.tax_mode??"NON_GST");setSupplyType(sale.supply_type??"INTRA");
    setStateCode(sale.place_of_supply_state_code??"");setPaymentMode(sale.payment_mode??"CREDIT");setPaymentMethod(sale.payment_method??"CASH");
    setPaidAmount(((sale.paid_paise??0)/100).toFixed(2));setNotes(sale.notes??"");
    setLines((r.data??[]).map((it:any)=>({key:it.id,product_id:it.product_id??"",description:it.description,quantity:String(it.quantity),unit_price:(it.unit_price_paise/100).toFixed(2),discount:(it.discount_paise/100).toFixed(2),tax_rate:String(it.tax_rate_bps),hsn_code:""})));
  }
  function updateLine(key:string,patch:Partial<Line>) {
    setLines(prev=>prev.map(l=>l.key===key?{...l,...patch}:l));
  }
  function chooseProduct(key:string,id:string) {
    const p=products.find(x=>x.id===id);
    updateLine(key,p?{product_id:id,description:p.name,unit_price:(p.sale_price_paise/100).toFixed(2)}:{product_id:"",description:""});
  }

  async function saveDraft(post:boolean) {
    if(!company?.companyId||!supabase){setError("Cloud connection is not configured.");return;}
    if(!navigator.onLine){setError("Sales draft save/post needs an internet connection in this release. Offline draft queue is not yet enabled.");return;}
    if(!customerId){setError("Select a customer before saving the invoice.");return;}
    if(lines.length===0||lines.some(l=>!l.description.trim()||Number(l.quantity)<=0||Number(l.unit_price)<0||Number(l.discount)<0)){setError("Check every invoice line: description, positive quantity and valid prices are required.");return;}
    const paid=paymentMode==="CASH"?total.total:paymentMode==="CREDIT"?0:Math.round((Number(paidAmount)||0)*100);
    if(paymentMode==="PARTIAL"&&(paid<=0||paid>=total.total)){setError("Partial payment must be more than zero and less than the invoice total.");return;}
    if(paymentMode==="CASH"&&total.total<=0){setError("Invoice total must be greater than zero.");return;}
    setSaving(true);setError("");setNotice("");
    try {
      const payload=lines.map(l=>({
        product_id:l.product_id||null,description:l.description.trim(),quantity:Number(l.quantity),
        unit_price_paise:Math.round(Number(l.unit_price)*100),discount_paise:Math.round(Number(l.discount)*100),
        tax_rate_bps:taxMode==="GST"?Number(l.tax_rate):0,hsn_code:l.hsn_code,
      }));
      if(!navigator.onLine) {
        if(post) throw new Error("Posting requires an internet connection. Save the invoice as a local draft first.");
        const id=localDraftId??crypto.randomUUID();
        await saveLocalDocumentDraft(company.companyId,"SALE",id,{customerId,invoiceDate,dueDate,taxMode,supplyType,stateCode,paymentMode,paymentMethod,paidAmount,notes,lines});
        setLocalDraftId(id);
        setNotice("Saved on this device only. It will remain here until you save it to the cloud.");
        await load();
        return;
      }
      const saved=await supabase.rpc("save_sale_draft",{
        p_company_id:company.companyId,p_sale_id:selected?.id??localDraftId??null,p_customer_id:customerId,
        p_invoice_date:invoiceDate,p_due_date:dueDate||null,p_tax_mode:taxMode,p_supply_type:supplyType,
        p_place_of_supply_state_code:stateCode,p_payment_mode:paymentMode,p_payment_method:paymentMethod,
        p_paid_paise:paid,p_notes:notes,p_lines:payload,
      });
      if(saved.error)throw saved.error;
      if(localDraftId){await deleteLocalDocumentDraft(company.companyId,"SALE",localDraftId);setLocalDraftId(null);}
      if(post) {
        const posted=await supabase.rpc("post_sale_invoice",{p_company_id:company.companyId,p_sale_id:saved.data});
        if(posted.error)throw posted.error;
        setNotice("Invoice posted: "+posted.data.invoice_number);
        await load();
        const refreshed=await supabase.from("sales").select("id,invoice_number,customer_id,invoice_date,due_date,status,subtotal_paise,discount_paise,tax_paise,total_paise,notes,tax_mode,supply_type,place_of_supply_state_code,payment_mode,payment_method,paid_paise").eq("company_id",company.companyId).eq("id",saved.data).single();
        if(!refreshed.error)await openSale(refreshed.data as Sale);
      } else {
        setNotice("Draft saved successfully.");
        await load();
        const refreshed=await supabase.from("sales").select("id,invoice_number,customer_id,invoice_date,due_date,status,subtotal_paise,discount_paise,tax_paise,total_paise,notes,tax_mode,supply_type,payment_mode,payment_method,paid_paise").eq("company_id",company.companyId).eq("id",saved.data).single();
        if(!refreshed.error)await openSale(refreshed.data as Sale);
      }
    } catch(e:any) {setError(e.message||"Could not save sales invoice.");}
    finally {setSaving(false);}
  }

  async function printInvoice() {
    setPrintMode(true);
    window.setTimeout(()=>{window.print();setPrintMode(false);},150);
  }

  if(!supabase)return <div className="sales-page"><div className="party-feedback party-error">Supabase connection is not configured.</div></div>;

  return <div className={`sales-page ${printMode?"printing-invoice":""}`}>
    {mode==="list"?<>
      <div className="sales-heading"><div><div className="eyebrow">REVENUE & CUSTOMER BILLING</div><h2>Sales Invoices</h2><p>Create, manage and post customer invoices.</p></div><button className="primary-button" onClick={resetEditor}><Plus size={16}/> New invoice</button></div>
      <div className="sales-status"><span className={online?"online":"offline"}>{online?<Cloud size={15}/>:<CloudOff size={15}/>} {online?"Cloud connected":"Offline"}</span><span>{sales.length} recent invoices</span><button className="secondary-button" onClick={()=>void load()}><RefreshCw size={14}/> Refresh</button></div>
      {localDrafts.length>0&&<section className="panel local-drafts-panel"><div className="local-drafts-heading"><strong>Saved on this device</strong><span>{localDrafts.length} local draft{localDrafts.length===1?"":"s"}</span></div>{localDrafts.map(d=><button type="button" className="local-draft-row" key={d.id} onClick={()=>void openLocalDraft(d)}><span><strong>Local invoice draft</strong><small>Updated {new Date(d.updated_at).toLocaleString("en-IN")}</small></span><span className="local-only-badge">LOCAL ONLY</span></button>)}</section>}
      {(error||notice)&&<div className={`party-feedback ${error?"party-error":"party-notice"}`}>{error||notice}</div>}
      <section className="panel sales-list-panel">{loading?<div className="party-empty"><RefreshCw className="spin"/>Loading invoices…</div>:sales.length===0?<div className="party-empty"><FileText size={24}/><strong>No sales invoices yet</strong><span>Create the first invoice to start recording sales.</span><button className="primary-button" onClick={resetEditor}><Plus size={15}/> New invoice</button></div>:
        <div className="party-table-scroll"><table className="party-table"><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Status</th><th>Total</th><th>Due</th></tr></thead><tbody>{sales.map(s=><tr key={s.id} className="sales-click-row" onClick={()=>void openSale(s)}><td><strong>{s.invoice_number}</strong></td><td>{s.invoice_date}</td><td>{customers.find(c=>c.id===s.customer_id)?.name??"Customer"}</td><td><span className={`sales-badge ${s.status.toLowerCase()}`}>{s.status}</span></td><td className="party-money">{rupees(s.total_paise)}</td><td className="party-money">{rupees(s.total_paise-s.paid_paise)}</td></tr>)}</tbody></table></div>}
      </section>
    </>:<>
      <div className="sales-heading sales-editor-heading"><button className="secondary-button" onClick={()=>{setMode("list");setSelected(null);void load();}}><ArrowLeft size={15}/> Invoices</button><div><div className="eyebrow">{selected?"INVOICE DETAILS":"NEW CUSTOMER INVOICE"}</div><h2>{selected?.invoice_number??"New invoice"}</h2></div><span className={`sales-badge ${selected?.status?.toLowerCase()??"draft"}`}>{selected?.status??"DRAFT"}</span></div>
      {(error||notice)&&<div className={`party-feedback ${error?"party-error":"party-notice"}`}>{error||notice}</div>}
      <div className="sales-editor-grid">
        <section className="panel sales-form-panel">
          <div className="sales-section-title">Invoice information</div>
          <div className="sales-form-grid">
            <label>Customer *<select disabled={selected?.status==="POSTED"} value={customerId} onChange={e=>setCustomerId(e.target.value)}><option value="">Select customer</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.phone?" · "+c.phone:""}</option>)}</select></label>
            <label>Invoice date<input disabled={selected?.status==="POSTED"} type="date" value={invoiceDate} onChange={e=>setInvoiceDate(e.target.value)}/></label>
            <label>Due date<input disabled={selected?.status==="POSTED"} type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label>
            <label>Invoice type<select disabled={selected?.status==="POSTED"} value={taxMode} onChange={e=>setTaxMode(e.target.value)}><option value="NON_GST">Non-GST</option><option value="GST">GST Tax Invoice</option></select></label>
            {taxMode==="GST"&&<><label>Supply type<select disabled={selected?.status==="POSTED"} value={supplyType} onChange={e=>setSupplyType(e.target.value)}><option value="INTRA">Intra-state (CGST + SGST)</option><option value="INTER">Inter-state (IGST)</option></select></label><label>Place of supply state code<input disabled={selected?.status==="POSTED"} maxLength={2} value={stateCode} onChange={e=>setStateCode(e.target.value.replace(/\D/g,"").slice(0,2))} placeholder="e.g. 24"/></label></>}
          </div>
          <div className="sales-section-title sales-items-title">Items & pricing</div>
          <div className="sales-line-list">{lines.map((line,index)=><div className="sales-line-card" key={line.key}>
            <div className="sales-line-top"><strong>Item {index+1}</strong>{selected?.status!=="POSTED"&&<button className="sales-remove-line" onClick={()=>setLines(prev=>prev.filter(l=>l.key!==line.key))} aria-label="Remove item"><Trash2 size={15}/></button>}</div>
            <label>Product<select disabled={selected?.status==="POSTED"} value={line.product_id} onChange={e=>chooseProduct(line.key,e.target.value)}><option value="">Custom line / select product</option>{products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
            <label>Description<input disabled={selected?.status==="POSTED"} value={line.description} onChange={e=>updateLine(line.key,{description:e.target.value})} placeholder="Item description"/></label>
            <label>HSN / SAC<input disabled={selected?.status==="POSTED"} maxLength={8} value={line.hsn_code} onChange={e=>updateLine(line.key,{hsn_code:e.target.value.replace(/[^0-9]/g,"").slice(0,8)})} placeholder="Optional code"/></label>
            <div className="sales-line-fields">
              <label>Qty<input disabled={selected?.status==="POSTED"} type="number" min="0.001" step="0.001" value={line.quantity} onChange={e=>updateLine(line.key,{quantity:e.target.value})}/></label>
              <label>Rate (₹)<input disabled={selected?.status==="POSTED"} type="number" min="0" step="0.01" value={line.unit_price} onChange={e=>updateLine(line.key,{unit_price:e.target.value})}/></label>
              <label>Discount (₹)<input disabled={selected?.status==="POSTED"} type="number" min="0" step="0.01" value={line.discount} onChange={e=>updateLine(line.key,{discount:e.target.value})}/></label>
              {taxMode==="GST"&&<label>GST rate<select disabled={selected?.status==="POSTED"} value={line.tax_rate} onChange={e=>updateLine(line.key,{tax_rate:e.target.value})}>{rates.map(r=><option key={r.value} value={r.value}>{r.label}</option>)}</select></label>}
            </div>
            <div className="sales-line-total">Line total <strong>{rupees(totals([line],taxMode).total)}</strong></div>
          </div>)}</div>
          {selected?.status!=="POSTED"&&<button className="secondary-button sales-add-line" onClick={()=>setLines(prev=>[...prev,newLine()])}><Plus size={15}/> Add item</button>}
          <label className="sales-notes-label">Notes<textarea disabled={selected?.status==="POSTED"} rows={3} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Optional invoice notes"/></label>
        </section>
        <aside className="sales-summary-column">
          <section className="panel sales-summary-panel"><div className="sales-section-title">Payment details</div>
            <label>Payment mode<select disabled={selected?.status==="POSTED"} value={paymentMode} onChange={e=>setPaymentMode(e.target.value)}><option value="CASH">Cash / Paid in full</option><option value="CREDIT">Credit / Unpaid</option><option value="PARTIAL">Partial payment</option></select></label>
            {paymentMode!=="CREDIT"&&<label>Payment method<select disabled={selected?.status==="POSTED"} value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value)}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank transfer</option><option value="CHEQUE">Cheque</option><option value="OTHER">Other</option></select></label>}
            {paymentMode==="PARTIAL"&&<label>Amount received (₹)<input disabled={selected?.status==="POSTED"} type="number" min="0.01" step="0.01" value={paidAmount} onChange={e=>setPaidAmount(e.target.value)}/></label>}
            <div className="sales-totals"><div><span>Subtotal</span><strong>{rupees(total.subtotal)}</strong></div><div><span>Discount</span><strong>− {rupees(total.discount)}</strong></div><div><span>Tax</span><strong>{rupees(total.tax)}</strong></div><div className="sales-grand-total"><span>Grand total</span><strong>{rupees(total.total)}</strong></div><div><span>Paid</span><strong>{rupees(paymentMode==="CASH"?total.total:paymentMode==="CREDIT"?0:Math.round((Number(paidAmount)||0)*100))}</strong></div><div><span>Balance due</span><strong>{rupees(due)}</strong></div></div>
          </section>
          <section className="panel sales-actions-panel">
            {selected?.status==="POSTED"?<>
              <button className="primary-button" onClick={()=>void printInvoice()}><Printer size={16}/> Print invoice</button>
              <div className="sales-immutable-note"><CheckCircle2 size={16}/> Posted invoices are locked. Corrections require a reversal.</div>
            </>:<>
              <button className="secondary-button" disabled={saving} onClick={()=>void saveDraft(false)}><Save size={16}/> {saving?"Saving…":"Save draft"}</button>
              <button className="primary-button" disabled={saving||!online||!!localDraftId} onClick={()=>void saveDraft(true)}><Send size={16}/> {saving?"Processing…":"Post invoice"}</button>
              <div className="sales-immutable-note">Posting assigns the final invoice number, validates stock, records payment and creates balanced journal entries.</div>
            </>}
          </section>
        </aside>
      </div>
      {mode==="view"&&selected?.status==="POSTED"&&<section className="panel sales-print-document">
        <div className="sales-print-head"><div><h2>{business.legal_name||company?.companyName||"Business"}</h2><span>{business.address}</span><span>{business.phone}{business.email?" · "+business.email:""}</span>{selected.tax_mode==="GST"&&<span>GSTIN: {business.gstin}</span>}<span>Sales Invoice · {selected.tax_mode==="GST"?"Tax Invoice":"Non-GST Invoice"}</span></div><strong>{selected.invoice_number}</strong></div>
        <div className="sales-print-meta"><div><b>Bill to</b><br/>{selectedCustomer?.name??"Customer"}<br/>{selectedCustomer?.address??""}</div><div><b>Invoice date</b><br/>{selected.invoice_date}<br/><b>Due date</b><br/>{selected.due_date??"—"}{selected.tax_mode==="GST"&&<><br/><b>Place of supply</b><br/>{selected.place_of_supply_state_code} · {selected.supply_type==="INTER"?"IGST":"CGST + SGST"}</>}</div></div>
        <table className="sales-print-table"><thead><tr><th>Item</th><th>HSN</th><th>Qty</th><th>Rate</th><th>Discount</th><th>Tax</th><th>Total</th></tr></thead><tbody>{items.map(it=><tr key={it.id}><td>{it.description}</td><td>{it.hsn_code||"—"}</td><td>{it.quantity}</td><td>{rupees(it.unit_price_paise)}</td><td>{rupees(it.discount_paise)}</td><td>{rupees(it.tax_paise)}{it.tax_type!=="NONE"?" · "+it.tax_type:""}</td><td>{rupees(it.line_total_paise)}</td></tr>)}</tbody></table>
        <div className="sales-print-total"><div>Subtotal: {rupees(selected.subtotal_paise)}</div><div>Discount: {rupees(selected.discount_paise)}</div><div>Tax: {rupees(selected.tax_paise)}</div><strong>Total: {rupees(selected.total_paise)}</strong><div>Paid: {rupees(selected.paid_paise)}</div><div>Balance: {rupees(selected.total_paise-selected.paid_paise)}</div></div>
        <p className="sales-print-notes">{selected.notes}</p>
      </section>}
    </>}
  </div>;
}
