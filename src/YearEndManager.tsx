import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, CheckCircle2, LockKeyhole, RefreshCw } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { supabase } from "./lib/supabase";

type Closing={id:string;fiscal_year:string;start_date:string;end_date:string;closed_at:string;journal_entry_id:string};
type Account={id:string;account_type:"ASSET"|"LIABILITY"|"EQUITY"|"INCOME"|"EXPENSE"};
type Entry={id:string;entry_date:string;source_type:string};
type Line={account_id:string;debit_paise:number;credit_paise:number};
const money=(n:number)=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(n/100);
const localDate=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
const endDate=(start:string)=>{const d=new Date(start+"T12:00:00");d.setFullYear(d.getFullYear()+1);d.setDate(d.getDate()-1);return localDate(d);};

export default function YearEndManager(){
  const company=useActiveCompany();
  const [startMonth,setStartMonth]=useState(4);
  const [closings,setClosings]=useState<Closing[]>([]);
  const [selectedStart,setSelectedStart]=useState("");
  const [income,setIncome]=useState(0);
  const [expenses,setExpenses]=useState(0);
  const [loading,setLoading]=useState(true);
  const [closing,setClosing]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const options=useMemo(()=>{
    const now=new Date();
    const currentStartYear=now.getMonth()+1>=startMonth?now.getFullYear():now.getFullYear()-1;
    return Array.from({length:6},(_,i)=>{
      const year=currentStartYear-i-1;
      const start=String(year)+"-"+String(startMonth).padStart(2,"0")+"-01";
      const end=endDate(start);
      return {start,end,label:year+"-"+(year+1)};
    });
  },[startMonth]);
  const selected=options.find(x=>x.start===selectedStart)??options[0];
  const closed=closings.some(x=>x.start_date===selected?.start||x.fiscal_year===selected?.label);

  const refresh=useCallback(async()=>{
    if(!company?.companyId||!supabase)return;
    setLoading(true);setError("");
    try{
      const [co,history]=await Promise.all([
        supabase.from("companies").select("financial_year_start_month").eq("id",company.companyId).single(),
        supabase.from("year_closings").select("id,fiscal_year,start_date,end_date,closed_at,journal_entry_id").eq("company_id",company.companyId).order("start_date",{ascending:false})
      ]);
      if(co.error)throw co.error;if(history.error)throw history.error;
      setStartMonth(Number(co.data.financial_year_start_month)||4);
      setClosings((history.data??[]) as Closing[]);
    }catch(e){setError(e instanceof Error?e.message:"Could not load financial year history.");}
    finally{setLoading(false);}
  },[company?.companyId]);
  useEffect(()=>{void refresh();},[refresh]);
  useEffect(()=>{if(options[0]&&!options.some(x=>x.start===selectedStart))setSelectedStart(options[0].start);},[options,selectedStart]);

  const loadPreview=useCallback(async()=>{
    if(!company?.companyId||!supabase||!selected)return;
    try{
      const a=await supabase.from("accounts").select("id,account_type").eq("company_id",company.companyId).in("account_type",["INCOME","EXPENSE"]);
      if(a.error)throw a.error;
      const accountTypes=new Map((a.data??[] as Account[]).map(x=>[x.id,x.account_type]));
      const entries:Entry[]=[];
      for(let offset=0;;offset+=1000){
        const e=await supabase.from("journal_entries").select("id,entry_date,source_type").eq("company_id",company.companyId).eq("status","POSTED").gte("entry_date",selected.start).lte("entry_date",selected.end).range(offset,offset+999);
        if(e.error)throw e.error;
        entries.push(...(e.data??[]) as Entry[]);
        if((e.data??[]).length<1000)break;
      }
      const ids=entries.map(x=>x.id);
      const balances=new Map<string,{debit:number;credit:number}>();
      for(let i=0;i<ids.length;i+=100){
        const batch=ids.slice(i,i+100);
        for(let offset=0;;offset+=1000){
          const q=await supabase.from("journal_lines").select("account_id,debit_paise,credit_paise").eq("company_id",company.companyId).in("journal_entry_id",batch).range(offset,offset+999);
          if(q.error)throw q.error;
          for(const line of (q.data??[]) as Line[]){
            const current=balances.get(line.account_id)??{debit:0,credit:0};
            current.debit+=Number(line.debit_paise);current.credit+=Number(line.credit_paise);balances.set(line.account_id,current);
          }
          if((q.data??[]).length<1000)break;
        }
      }
      let inc=0,exp=0;
      for(const [id,b] of balances){
        const type=accountTypes.get(id);
        if(type==="INCOME")inc+=b.credit-b.debit;
        if(type==="EXPENSE")exp+=b.debit-b.credit;
      }
      setIncome(inc);setExpenses(exp);
    }catch(e){setError(e instanceof Error?e.message:"Could not calculate closing preview.");}
  },[company?.companyId,selected?.start,selected?.end]);
  useEffect(()=>{if(selected&&!closed)void loadPreview();},[selected?.start,selected?.end,closed,loadPreview]);

  async function closeYear(){
    if(!company?.companyId||!supabase||!selected||closed)return;
    const ok=window.confirm("Close financial year "+selected.label+"? This posts an immutable closing journal and blocks future backdated postings in this year.");
    if(!ok)return;
    setClosing(true);setError("");setNotice("");
    try{
      const {data,error:rpcError}=await supabase.rpc("close_financial_year",{
        p_company_id:company.companyId,p_start_date:selected.start,p_end_date:selected.end
      });
      if(rpcError)throw rpcError;
      setNotice("Financial year "+selected.label+" closed. Closing voucher: "+(data?.journal_number??"posted")+".");
      await refresh();
    }catch(e){setError(e instanceof Error?e.message:"Financial year could not be closed.");}
    finally{setClosing(false);}
  }

  if(!supabase)return <div className="ledger-page"><div className="party-feedback party-error">Supabase connection is not configured.</div></div>;
  return <div className="ledger-page">
    <div className="ledger-heading"><div><div className="eyebrow">ACCOUNTING CONTROLS</div><h2>Financial Year Closing</h2><p>Transfer annual income and expenses to retained earnings.</p></div><div className="payment-online"><CalendarClock size={15}/> Year end</div></div>
    {error&&<div className="party-feedback party-error">{error}</div>}
    {notice&&<div className="party-feedback party-success"><CheckCircle2 size={15}/>{notice}</div>}
    <section className="panel year-close-panel">
      <div className="ledger-report-title"><div><h3>Select financial year</h3><p>Configured financial year starts in month {startMonth}.</p></div><LockKeyhole size={18}/></div>
      <label className="year-close-select">Financial year<select value={selected?.start??""} onChange={e=>setSelectedStart(e.target.value)}>{options.map(x=><option key={x.start} value={x.start}>{x.label} ({x.start} to {x.end}){closings.some(c=>c.start_date===x.start)?" · CLOSED":""}</option>)}</select></label>
      {selected&&<div className="year-close-preview">
        <div><span>Income balance</span><strong>{money(income)}</strong></div>
        <div><span>Expense balance</span><strong>{money(expenses)}</strong></div>
        <div><span>Net result</span><strong>{money(income-expenses)}</strong></div>
      </div>}
      {closed?<div className="ledger-balanced"><CheckCircle2 size={15}/> This financial year is already closed.</div>:<div className="year-close-warning">Closing posts an immutable journal entry. Draft vouchers must be resolved first. Once closed, backdated postings in this financial year are blocked.</div>}
      <button className="primary-button" onClick={()=>void closeYear()} disabled={loading||closing||closed||!selected||selected.end>=localDate(new Date())}>
        {closing?<RefreshCw className="spin" size={15}/>:<LockKeyhole size={15}/>} {closing?"Closing financial year…":closed?"Already closed":"Close financial year"}
      </button>
    </section>
    <section className="panel ledger-report"><div className="ledger-report-title"><div><h3>Closing history</h3><p>Immutable year-end closing vouchers</p></div><button className="secondary-button" onClick={()=>void refresh()} disabled={loading}><RefreshCw size={14}/> Refresh</button></div>
      {loading?<div className="party-empty"><RefreshCw className="spin"/>Loading closing history…</div>:closings.length===0?<div className="party-empty">No financial years have been closed yet.</div>:<div className="party-table-scroll"><table className="party-table"><thead><tr><th>Financial year</th><th>Period</th><th>Closing voucher</th><th>Closed at</th></tr></thead><tbody>{closings.map(x=><tr key={x.id}><td><strong>{x.fiscal_year}</strong></td><td>{x.start_date} to {x.end_date}</td><td>{"CLOSE-"+x.fiscal_year}</td><td>{new Date(x.closed_at).toLocaleString("en-IN")}</td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}
