import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Banknote, Cloud, CloudOff, RefreshCw, Send, Wallet } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { supabase } from "./lib/supabase";
import { deleteLocalDocumentDraft, listLocalDocumentDrafts, saveLocalDocumentDraft, type LocalDocumentDraft } from "./lib/localDrafts";

type Party={id:string;name:string;phone:string};
type Invoice={id:string;number:string;party_id:string;date:string;total:number;allocated:number;kind:"RECEIPT"|"PAYMENT"};
type Payment={id:string;document_number:string;transaction_type:"RECEIPT"|"PAYMENT";customer_id:string|null;supplier_id:string|null;transaction_date:string;amount_paise:number;method:string;reference:string;notes:string;status:string};
const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2,maximumFractionDigits:2});
const fmt=(n:number)=>money.format((Number(n)||0)/100);
const today=()=>new Date().toISOString().slice(0,10);

export default function PaymentManager(){
  const company=useActiveCompany();
  const [type,setType]=useState<"RECEIPT"|"PAYMENT">("RECEIPT");
  const [customers,setCustomers]=useState<Party[]>([]);
  const [suppliers,setSuppliers]=useState<Party[]>([]);
  const [invoices,setInvoices]=useState<Invoice[]>([]);
  const [payments,setPayments]=useState<Payment[]>([]);
  const [localDrafts,setLocalDrafts]=useState<LocalDocumentDraft[]>([]);
  const [activeLocalDraftId,setActiveLocalDraftId]=useState<string|null>(null);
  const [partyId,setPartyId]=useState("");
  const [invoiceId,setInvoiceId]=useState("");
  const [amount,setAmount]=useState("");
  const [method,setMethod]=useState("CASH");
  const [date,setDate]=useState(today());
  const [reference,setReference]=useState("");
  const [notes,setNotes]=useState("");
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [online,setOnline]=useState(typeof navigator==="undefined"?true:navigator.onLine);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const parties=type==="RECEIPT"?customers:suppliers;
  const filteredInvoices=useMemo(()=>invoices.filter(i=>i.kind===type&&i.party_id===partyId&&i.total-i.allocated>0),[invoices,type,partyId]);
  const selectedInvoice=filteredInvoices.find(i=>i.id===invoiceId);
  const outstanding=selectedInvoice?selectedInvoice.total-selectedInvoice.allocated:0;
  const totalReceipt=payments.filter(p=>p.transaction_type==="RECEIPT"&&p.status==="POSTED").reduce((a,p)=>a+p.amount_paise,0);
  const totalPayment=payments.filter(p=>p.transaction_type==="PAYMENT"&&p.status==="POSTED").reduce((a,p)=>a+p.amount_paise,0);

  const load=useCallback(async()=>{
    if(!company?.companyId)return;
    try{
      if("__TAURI_INTERNALS__" in window){
        const local=await listLocalDocumentDrafts(company.companyId,"PAYMENT");
        setLocalDrafts(local);
      }else setLocalDrafts([]);
    }catch{setLocalDrafts([]);}
    if(!navigator.onLine||!supabase)return;
    const [c,s,sales,purchases,pay,alloc]=await Promise.all([
      supabase.from("customers").select("id,name,phone").eq("company_id",company.companyId).is("deleted_at",null).order("name"),
      supabase.from("suppliers").select("id,name,phone").eq("company_id",company.companyId).is("deleted_at",null).order("name"),
      supabase.from("sales").select("id,invoice_number,customer_id,invoice_date,total_paise,status").eq("company_id",company.companyId).eq("status","POSTED").order("invoice_date",{ascending:false}),
      supabase.from("purchases").select("id,bill_number,supplier_id,bill_date,total_paise,status").eq("company_id",company.companyId).eq("status","POSTED").order("bill_date",{ascending:false}),
      supabase.from("payments").select("id,document_number,transaction_type,customer_id,supplier_id,transaction_date,amount_paise,method,reference,notes,status").eq("company_id",company.companyId).order("transaction_date",{ascending:false}).limit(100),
      supabase.from("payment_allocations").select("sale_id,purchase_id,amount_paise").eq("company_id",company.companyId),
    ]);
    for(const r of [c,s,sales,purchases,pay,alloc])if(r.error)throw r.error;
    setCustomers(c.data??[]);setSuppliers(s.data??[]);
    const sums=new Map<string,number>();
    for(const a of alloc.data??[]){const id=a.sale_id??a.purchase_id;if(id)sums.set(id,(sums.get(id)??0)+a.amount_paise);}
    setInvoices([
      ...(sales.data??[]).map(x=>({id:x.id,number:x.invoice_number,party_id:x.customer_id??"",date:x.invoice_date,total:x.total_paise,allocated:sums.get(x.id)??0,kind:"RECEIPT" as const})),
      ...(purchases.data??[]).map(x=>({id:x.id,number:x.bill_number,party_id:x.supplier_id??"",date:x.bill_date,total:x.total_paise,allocated:sums.get(x.id)??0,kind:"PAYMENT" as const})),
    ]);
    setPayments((pay.data??[]) as Payment[]);
  },[company?.companyId]);

  useEffect(()=>{let alive=true;setLoading(true);load().catch(e=>alive&&setError(e.message||"Could not load payments.")).finally(()=>alive&&setLoading(false));return()=>{alive=false;};},[load]);
  useEffect(()=>{const on=()=>{setOnline(true);void load();},off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off);};},[load]);

  async function saveDeviceDraft(){
    if(!company?.companyId){setError("Select a business first.");return;}
    const paise=Math.round((Number(amount)||0)*100);
    if(!partyId||!invoiceId||paise<=0){setError("Select a party, invoice and valid amount before saving.");return;}
    try{
      await saveLocalDocumentDraft(company.companyId,"PAYMENT",crypto.randomUUID(),{type,partyId,invoiceId,amountPaise:paise,method,date,reference,notes});
      setNotice("Payment draft saved on this device. It is not posted to the ledger.");setError("");await load();
    }catch(e){setError(e instanceof Error?e.message:"Could not save the local payment draft.");}
  }
  function useDeviceDraft(draft:LocalDocumentDraft){
    const p=JSON.parse(draft.payload_json) as {type:"RECEIPT"|"PAYMENT";partyId:string;invoiceId:string;amountPaise:number;method:string;date:string;reference:string;notes:string};
    setType(p.type);setPartyId(p.partyId);setInvoiceId(p.invoiceId);setAmount((p.amountPaise/100).toFixed(2));setMethod(p.method);setDate(p.date);setReference(p.reference);setNotes(p.notes);setActiveLocalDraftId(draft.id);setNotice("Local draft loaded. Review the invoice balance before posting.");setError("");
  }
  function changeType(v:"RECEIPT"|"PAYMENT"){setType(v);setPartyId("");setInvoiceId("");setAmount("");setError("");setNotice("");}
  function changeParty(v:string){setPartyId(v);setInvoiceId("");setAmount("");}
  function changeInvoice(v:string){setInvoiceId(v);const inv=filteredInvoices.find(i=>i.id===v);setAmount(inv?((inv.total-inv.allocated)/100).toFixed(2):"");}
  async function submit(){
    if(!company?.companyId||!supabase)return;
    if(!navigator.onLine){setError("Payment posting requires internet. Offline payment queue is not enabled yet.");return;}
    const paise=Math.round((Number(amount)||0)*100);
    if(!partyId||!invoiceId){setError("Select a party and its outstanding invoice.");return;}
    if(paise<=0||paise>outstanding){setError("Amount must be positive and cannot exceed the invoice outstanding.");return;}
    setSaving(true);setError("");setNotice("");
    try{
      const r=await supabase.rpc("post_payment_transaction",{
        p_company_id:company.companyId,p_transaction_type:type,p_party_id:partyId,
        p_document_id:invoiceId,p_amount_paise:paise,p_method:method,
        p_transaction_date:date,p_reference:reference,p_notes:notes,
      });
      if(r.error)throw r.error;
      setNotice((type==="RECEIPT"?"Receipt ":"Payment ")+r.data.document_number+" posted successfully.");
      if(activeLocalDraftId&&company?.companyId){
        await deleteLocalDocumentDraft(company.companyId,"PAYMENT",activeLocalDraftId);
        setActiveLocalDraftId(null);
      }
      setPartyId("");setInvoiceId("");setAmount("");setReference("");setNotes("");setDate(today());await load();
    }catch(e:any){setError(e.message||"Payment could not be posted.");}
    finally{setSaving(false);}
  }
  if(!supabase&&!company?.companyId)return <div className="payment-page"><div className="party-feedback party-error">Select a business before recording payments.</div></div>;

  return <div className="payment-page">
    <div className="payment-heading"><div><div className="eyebrow">CASH FLOW & SETTLEMENTS</div><h2>Payments</h2><p>Record customer receipts and supplier payments against posted invoices.</p></div>
      <div className={online?"payment-online":"payment-offline"}>{online?<Cloud size={15}/>:<CloudOff size={15}/>} {online?"Cloud connected":"Offline"}</div>
    </div>
    <div className="payment-kpis">
      <div className="panel payment-kpi"><span>Total receipts (recent 100)</span><strong>{fmt(totalReceipt)}</strong></div>
      <div className="panel payment-kpi"><span>Total supplier payments (recent 100)</span><strong>{fmt(totalPayment)}</strong></div>
      <div className="panel payment-kpi"><span>Open sales invoices</span><strong>{invoices.filter(i=>i.kind==="RECEIPT"&&i.total>i.allocated).length}</strong></div>
      <div className="panel payment-kpi"><span>Open purchase bills</span><strong>{invoices.filter(i=>i.kind==="PAYMENT"&&i.total>i.allocated).length}</strong></div>
    </div>
    {(error||notice)&&<div className={`party-feedback ${error?"party-error":"party-notice"}`}>{error||notice}</div>}
    <div className="payment-layout">
      <section className="panel payment-form">
        <div className="payment-form-title"><div><div className="eyebrow">NEW TRANSACTION</div><h3>Record payment</h3></div><Wallet size={21}/></div>
        <div className="payment-type-switch">
          <button className={type==="RECEIPT"?"active receipt":"receipt"} onClick={()=>changeType("RECEIPT")}><ArrowDownLeft size={16}/> Customer receipt</button>
          <button className={type==="PAYMENT"?"active supplier":"supplier"} onClick={()=>changeType("PAYMENT")}><ArrowUpRight size={16}/> Supplier payment</button>
        </div>
        <label>{type==="RECEIPT"?"Customer":"Supplier"} *
          <select value={partyId} onChange={e=>changeParty(e.target.value)}><option value="">Select {type==="RECEIPT"?"customer":"supplier"}</option>{parties.map(p=><option key={p.id} value={p.id}>{p.name}{p.phone?" · "+p.phone:""}</option>)}</select>
        </label>
        <label>{type==="RECEIPT"?"Sales invoice":"Purchase bill"} *
          <select value={invoiceId} onChange={e=>changeInvoice(e.target.value)} disabled={!partyId}><option value="">Select outstanding invoice</option>{filteredInvoices.map(i=><option key={i.id} value={i.id}>{i.number} · {i.date} · Due {fmt(i.total-i.allocated)}</option>)}</select>
        </label>
        {selectedInvoice&&<div className="payment-outstanding"><span>Invoice outstanding</span><strong>{fmt(outstanding)}</strong></div>}
        <div className="payment-fields">
          <label>Amount (₹) *<input type="number" min="0.01" step="0.01" max={outstanding/100} value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0.00"/></label>
          <label>Payment date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
          <label>Method<select value={method} onChange={e=>setMethod(e.target.value)}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank transfer</option><option value="CHEQUE">Cheque</option><option value="OTHER">Other</option></select></label>
          <label>Reference<input value={reference} onChange={e=>setReference(e.target.value)} placeholder="UPI / cheque reference"/></label>
        </div>
        <label>Notes<textarea rows={2} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Optional notes"/></label>
        <div className="payment-submit-actions"><button className="primary-button payment-submit" disabled={saving||loading||!online||!supabase} onClick={()=>void submit()}><Send size={16}/>{saving?"Posting…":type==="RECEIPT"?"Post receipt":"Post supplier payment"}</button><button className="secondary-button" type="button" onClick={()=>void saveDeviceDraft()} disabled={saving||loading}>Save device draft</button></div>
        <p className="payment-hint">Posting creates an immutable payment record, allocates it to the invoice and creates balanced ledger entries. Posted payments are locked; a dedicated reversal workflow is planned separately.</p>
      </section>
      <section className="panel payment-history">
        {localDrafts.length>0&&<div className="payment-local-drafts"><strong>Device-only drafts ({localDrafts.length})</strong><span>Not posted and not included in balances. Load one to review and post when online.</span>{localDrafts.map(d=>{const p=JSON.parse(d.payload_json) as {type:string;date:string;amountPaise:number;reference:string};return <div className="payment-local-row" key={d.id}><span>{p.type==="RECEIPT"?"Receipt":"Supplier payment"} · {p.date} · {p.reference||"No reference"}</span><strong>{fmt(p.amountPaise)}</strong><button className="secondary-button" type="button" onClick={()=>useDeviceDraft(d)}>Load</button></div>;})}</div>}
        <div className="payment-history-heading"><div><div className="eyebrow">TRANSACTION REGISTER</div><h3>Recent payments</h3></div><button className="secondary-button" onClick={()=>void load()}><RefreshCw size={14}/> Refresh</button></div>
        {loading?<div className="party-empty"><RefreshCw className="spin"/>Loading payments…</div>:payments.length===0?<div className="party-empty"><Banknote size={25}/><strong>No payment records</strong><span>Receipts and supplier payments will appear here.</span></div>:
          <div className="party-table-scroll"><table className="party-table"><thead><tr><th>Number</th><th>Date</th><th>Party</th><th>Type</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead><tbody>
            {payments.map(p=>{const party=p.transaction_type==="RECEIPT"?customers.find(x=>x.id===p.customer_id):suppliers.find(x=>x.id===p.supplier_id);return <tr key={p.id}>
              <td><strong>{p.document_number}</strong></td><td>{p.transaction_date}</td><td>{party?.name??"—"}</td>
              <td><span className={`payment-kind ${p.transaction_type.toLowerCase()}`}>{p.transaction_type==="RECEIPT"?"Receipt":"Payment"}</span></td>
              <td>{p.method}</td><td className="party-money">{fmt(p.amount_paise)}</td><td><span className={`sales-badge ${p.status.toLowerCase()}`}>{p.status}</span></td>
            </tr>;})}
          </tbody></table></div>}
      </section>
    </div>
  </div>;
}