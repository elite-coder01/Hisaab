import { useCallback, useEffect, useMemo, useState } from "react";
import { Banknote, CalendarDays, CheckCircle2, Cloud, CloudOff, FilePlus2, Filter, Pencil, Plus, ReceiptText, RefreshCw, Save, Search, Send, Wallet } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { supabase } from "./lib/supabase";

type Account={id:string;code:string;name:string;account_type:string};
type Expense={id:string;document_number:string;expense_date:string;expense_account_id:string;paid_from_account_id:string;amount_paise:number;description:string;notes:string;status:"DRAFT"|"POSTED"|"VOID";created_by:string};
const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2,maximumFractionDigits:2});
const fmt=(paise:number)=>money.format((Number(paise)||0)/100);
const today=()=>new Date().toISOString().slice(0,10);

export default function ExpenseManager(){
  const company=useActiveCompany();
  const [expenses,setExpenses]=useState<Expense[]>([]);
  const [expenseAccounts,setExpenseAccounts]=useState<Account[]>([]);
  const [cashAccounts,setCashAccounts]=useState<Account[]>([]);
  const [editingId,setEditingId]=useState<string|null>(null);
  const [date,setDate]=useState(today());
  const [expenseAccount,setExpenseAccount]=useState("");
  const [paidFrom,setPaidFrom]=useState("");
  const [amount,setAmount]=useState("");
  const [description,setDescription]=useState("");
  const [notes,setNotes]=useState("");
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState("ALL");
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [postingId,setPostingId]=useState<string|null>(null);
  const [online,setOnline]=useState(typeof navigator==="undefined"?true:navigator.onLine);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const load=useCallback(async()=>{
    if(!company?.companyId||!supabase)return;
    const [accounts,cash,rows]=await Promise.all([
      supabase.from("accounts").select("id,code,name,account_type").eq("company_id",company.companyId).eq("account_type","EXPENSE").eq("is_active",true).order("code"),
      supabase.from("accounts").select("id,code,name,account_type").eq("company_id",company.companyId).in("code",["1000","1010"]).eq("is_active",true).order("code"),
      supabase.from("expenses").select("id,document_number,expense_date,expense_account_id,paid_from_account_id,amount_paise,description,notes,status,created_by").eq("company_id",company.companyId).order("expense_date",{ascending:false}).limit(200),
    ]);
    for(const r of [accounts,cash,rows])if(r.error)throw r.error;
    setExpenseAccounts(accounts.data??[]);setCashAccounts(cash.data??[]);setExpenses((rows.data??[]) as Expense[]);
    setExpenseAccount(v=>v||accounts.data?.[0]?.id||"");
    setPaidFrom(v=>v||cash.data?.[0]?.id||"");
  },[company?.companyId]);

  useEffect(()=>{let alive=true;setLoading(true);load().catch(e=>alive&&setError(e.message||"Could not load expenses.")).finally(()=>alive&&setLoading(false));return()=>{alive=false;};},[load]);
  useEffect(()=>{const on=()=>setOnline(true),off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off);};},[]);

  const currentMonth= today().slice(0,7);
  const posted=expenses.filter(e=>e.status==="POSTED");
  const monthTotal=posted.filter(e=>e.expense_date.slice(0,7)===currentMonth).reduce((n,e)=>n+e.amount_paise,0);
  const totalPosted=posted.reduce((n,e)=>n+e.amount_paise,0);
  const visible=useMemo(()=>expenses.filter(e=>{
    const q=search.trim().toLowerCase();
    const matches=!q||e.document_number.toLowerCase().includes(q)||e.description.toLowerCase().includes(q);
    return matches&&(filter==="ALL"||e.status===filter);
  }),[expenses,search,filter]);
  const accountName=(id:string)=>expenseAccounts.find(a=>a.id===id)?.name??"Expense account";
  const paidName=(id:string)=>cashAccounts.find(a=>a.id===id)?.name??"Cash / Bank";

  function resetForm(){
    setEditingId(null);setDate(today());setExpenseAccount(expenseAccounts[0]?.id??"");
    setPaidFrom(cashAccounts[0]?.id??"");setAmount("");setDescription("");setNotes("");
  }
  function editExpense(e:Expense){
    setEditingId(e.id);setDate(e.expense_date);setExpenseAccount(e.expense_account_id);
    setPaidFrom(e.paid_from_account_id);setAmount((e.amount_paise/100).toFixed(2));
    setDescription(e.description);setNotes(e.notes);setError("");setNotice("");
  }
  async function saveDraft(){
    if(!company?.companyId||!supabase)return;
    if(!navigator.onLine){setError("Expense draft save needs internet right now.");return;}
    const paise=Math.round((Number(amount)||0)*100);
    if(!expenseAccount||!paidFrom||!description.trim()||paise<=0){setError("Expense category, payment account, description and a valid amount are required.");return;}
    setSaving(true);setError("");setNotice("");
    try{
      const r=await supabase.rpc("save_expense_draft",{
        p_company_id:company.companyId,p_expense_id:editingId,p_expense_date:date,
        p_expense_account_id:expenseAccount,p_paid_from_account_id:paidFrom,
        p_amount_paise:paise,p_description:description.trim(),p_notes:notes,
      });
      if(r.error)throw r.error;
      setNotice("Expense draft saved.");resetForm();await load();
    }catch(e:any){setError(e.message||"Could not save expense draft.");}
    finally{setSaving(false);}
  }
  async function postExpense(id:string){
    if(!company?.companyId||!supabase)return;
    if(!navigator.onLine){setError("Expense posting requires internet.");return;}
    setPostingId(id);setError("");setNotice("");
    try{
      const r=await supabase.rpc("post_expense",{p_company_id:company.companyId,p_expense_id:id});
      if(r.error)throw r.error;
      setNotice("Expense "+r.data.document_number+" posted. Journal entry created.");
      if(editingId===id)resetForm();
      await load();
    }catch(e:any){setError(e.message||"Could not post expense.");}
    finally{setPostingId(null);}
  }

  if(!supabase)return <div className="expense-page"><div className="party-feedback party-error">Supabase connection is not configured.</div></div>;

  return <div className="expense-page">
    <div className="expense-heading">
      <div><div className="eyebrow">COST CONTROL & CASH FLOW</div><h2>Expenses</h2><p>Track business spending and post every expense into your books.</p></div>
      <div className={online?"payment-online":"payment-offline"}>{online?<Cloud size={15}/>:<CloudOff size={15}/>} {online?"Cloud connected":"Offline"}</div>
    </div>
    <div className="expense-kpis">
      <div className="panel expense-kpi"><span>This month</span><strong>{fmt(monthTotal)}</strong><small>Posted expenses</small></div>
      <div className="panel expense-kpi"><span>Total posted (recent 200)</span><strong>{fmt(totalPosted)}</strong><small>Across loaded records</small></div>
      <div className="panel expense-kpi"><span>Drafts</span><strong>{expenses.filter(e=>e.status==="DRAFT").length}</strong><small>Not in the ledger yet</small></div>
      <div className="panel expense-kpi"><span>Expense categories</span><strong>{expenseAccounts.length}</strong><small>Active expense accounts</small></div>
    </div>
    {(error||notice)&&<div className={`party-feedback ${error?"party-error":"party-notice"}`}>{error||notice}</div>}
    <div className="expense-layout">
      <section className="panel expense-form">
        <div className="expense-form-title"><div><div className="eyebrow">{editingId?"EDIT DRAFT":"NEW ENTRY"}</div><h3>{editingId?"Update expense":"Record expense"}</h3></div><Wallet size={21}/></div>
        <label>Expense description *<input maxLength={240} value={description} onChange={e=>setDescription(e.target.value)} placeholder="e.g. Shop electricity bill"/></label>
        <div className="expense-fields">
          <label>Expense date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
          <label>Amount (₹) *<input type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0.00"/></label>
        </div>
        <label>Expense category *
          <select value={expenseAccount} onChange={e=>setExpenseAccount(e.target.value)}><option value="">Select category</option>{expenseAccounts.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
        </label>
        <label>Paid from *
          <select value={paidFrom} onChange={e=>setPaidFrom(e.target.value)}><option value="">Select payment account</option>{cashAccounts.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
        </label>
        <label>Notes<textarea rows={3} maxLength={2000} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Optional bill number or additional details"/></label>
        <div className="expense-form-actions">
          <button className="primary-button" disabled={saving||!online||loading||!expenseAccounts.length||!cashAccounts.length} onClick={()=>void saveDraft()}><Save size={15}/>{saving?"Saving…":"Save draft"}</button>
          {editingId&&<button className="secondary-button" onClick={resetForm}>Cancel</button>}
        </div>
        {(!expenseAccounts.length||!cashAccounts.length)&&!loading&&<p className="expense-hint">No active expense or Cash/Bank accounts are configured for this business. Add the required accounts before recording expenses.</p>}
        <p className="expense-hint">Saving creates a draft. Posting assigns the expense number and creates a balanced debit/credit journal entry. Posted expenses cannot be edited.</p>
      </section>

      <section className="panel expense-register">
        <div className="expense-register-head"><div><div className="eyebrow">BOOKKEEPING REGISTER</div><h3>Expense history</h3></div><button className="secondary-button" onClick={()=>void load()}><RefreshCw size={14}/> Refresh</button></div>
        <div className="expense-toolbar">
          <div className="expense-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search expense or voucher"/></div>
          <div className="expense-filter"><Filter size={14}/><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="ALL">All records</option><option value="DRAFT">Drafts</option><option value="POSTED">Posted</option></select></div>
        </div>
        {loading?<div className="party-empty"><RefreshCw className="spin"/>Loading expenses…</div>:visible.length===0?<div className="party-empty"><ReceiptText size={25}/><strong>No expenses found</strong><span>Save an expense draft to start the register.</span></div>:
          <div className="party-table-scroll"><table className="party-table"><thead><tr><th>Voucher</th><th>Date</th><th>Description</th><th>Category</th><th>Paid from</th><th>Amount</th><th>Status / action</th></tr></thead><tbody>
            {visible.map(e=><tr key={e.id}>
              <td><strong>{e.document_number.startsWith("DRAFT/")?"Draft":e.document_number}</strong></td>
              <td>{e.expense_date}</td><td>{e.description}</td><td>{accountName(e.expense_account_id)}</td><td>{paidName(e.paid_from_account_id)}</td>
              <td className="party-money">{fmt(e.amount_paise)}</td>
              <td><div className="expense-row-actions"><span className={`sales-badge ${e.status.toLowerCase()}`}>{e.status}</span>
                {e.status==="DRAFT"&&<><button className="expense-icon-action" title="Edit draft" onClick={()=>editExpense(e)}><Pencil size={14}/></button><button className="expense-post-button" disabled={!online||postingId===e.id} onClick={()=>void postExpense(e.id)}>{postingId===e.id?"Posting…":<><CheckCircle2 size={13}/> Post</>}</button></>}
              </div></td>
            </tr>)}
          </tbody></table></div>}
      </section>
    </div>
  </div>;
}