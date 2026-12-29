import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Banknote, BookOpen, Cloud, CloudOff, Download, RefreshCw, Search, Scale, Users, Wallet } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { supabase } from "./lib/supabase";

type Account={id:string;code:string;name:string;account_type:"ASSET"|"LIABILITY"|"EQUITY"|"INCOME"|"EXPENSE";is_active:boolean};
type JournalLine={id:string;account_id:string;description:string;debit_paise:number;credit_paise:number;journal_entry_id:string};
type JournalEntry={id:string;entry_number:string;entry_date:string;memo:string;source_type:string;status:string};
type LedgerRow={id:string;date:string;voucher:string;description:string;debit:number;credit:number;source:string};
type Party={id:string;name:string;opening_balance_paise:number};
type PartyDoc={id:string;number:string;date:string;amount:number;kind:"SALE"|"PURCHASE"|"RECEIPT"|"PAYMENT"|"OPENING"};
const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2,maximumFractionDigits:2});
const fmt=(n:number)=>money.format((Number(n)||0)/100);
const isoToday=()=>new Date().toISOString().slice(0,10);
const firstDay=()=>new Date(new Date().getFullYear(),0,1).toISOString().slice(0,10);
const csvCell=(v:unknown)=>'"'+String(v??"").replace(/"/g,'""')+'"';

// Accounting views read posted journals only; draft documents never affect balances.
export default function LedgerManager({initialTab="LEDGER"}:{initialTab?:"LEDGER"|"CASH"|"BANK"|"TRIAL"|"PARTY"}){
  const company=useActiveCompany();
  const [tab,setTab]=useState<"LEDGER"|"CASH"|"BANK"|"TRIAL"|"PARTY"|"PL"|"BALANCE">(initialTab);
  const [accounts,setAccounts]=useState<Account[]>([]);
  const [lines,setLines]=useState<JournalLine[]>([]);
  const [entries,setEntries]=useState<JournalEntry[]>([]);
  const [from,setFrom]=useState(firstDay());
  const [to,setTo]=useState(isoToday());
  const [accountId,setAccountId]=useState("");
  const [search,setSearch]=useState("");
  const [loading,setLoading]=useState(true);
  const [online,setOnline]=useState(typeof navigator==="undefined"?true:navigator.onLine);
  const [error,setError]=useState("");
  const [partyType,setPartyType]=useState<"CUSTOMER"|"SUPPLIER">("CUSTOMER");
  const [parties,setParties]=useState<Party[]>([]);
  const [partyId,setPartyId]=useState("");
  const [partyRows,setPartyRows]=useState<LedgerRow[]>([]);
  const [partyOpening,setPartyOpening]=useState(0);

  const load=useCallback(async()=>{
    if(!company?.companyId||!supabase)return;
    const a=await supabase.from("accounts").select("id,code,name,account_type,is_active").eq("company_id",company.companyId).order("code");
    if(a.error)throw a.error;
    const journalLines:JournalLine[]=[];
    for(let offset=0;;offset+=1000){
      const page=await supabase.from("journal_lines").select("id,account_id,description,debit_paise,credit_paise,journal_entry_id").eq("company_id",company.companyId).range(offset,offset+999);
      if(page.error)throw page.error;
      const batch=(page.data??[]) as JournalLine[];
      journalLines.push(...batch);
      if(batch.length<1000)break;
    }
    const ids=[...new Set(journalLines.map(x=>x.journal_entry_id))];
    let journalEntries:JournalEntry[]=[];
    for(let i=0;i<ids.length;i+=150){
      const batch=ids.slice(i,i+150);
      if(!batch.length)continue;
      const e=await supabase.from("journal_entries").select("id,entry_number,entry_date,memo,source_type,status").eq("company_id",company.companyId).in("id",batch).eq("status","POSTED");
      if(e.error)throw e.error;
      journalEntries=journalEntries.concat((e.data??[]) as JournalEntry[]);
    }
    const postedIds=new Set(journalEntries.map(e=>e.id));
    setAccounts((a.data??[]) as Account[]);
    setLines(journalLines.filter(x=>postedIds.has(x.journal_entry_id)));
    setEntries(journalEntries);
    setAccountId(v=>v||a.data?.find(x=>x.code==="1000")?.id||a.data?.[0]?.id||"");
  },[company?.companyId]);

  useEffect(()=>{let alive=true;setLoading(true);load().catch(e=>alive&&setError(e.message||"Could not load ledger.")).finally(()=>alive&&setLoading(false));return()=>{alive=false;};},[load]);
  useEffect(()=>{const on=()=>setOnline(true),off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off);};},[]);

  const entryMap=useMemo(()=>new Map(entries.map(e=>[e.id,e])),[entries]);
  const journalRows=useMemo(()=>{
    const rows:LedgerRow[]=lines.flatMap(line=>{
      const e=entryMap.get(line.journal_entry_id);
      if(!e||e.entry_date>to)return [];
      return [{id:line.id,date:e.entry_date,voucher:e.entry_number,description:line.description||e.memo,debit:Number(line.debit_paise),credit:Number(line.credit_paise),source:e.source_type}];
    });
    return rows.sort((a,b)=>a.date.localeCompare(b.date)||a.voucher.localeCompare(b.voucher));
  },[lines,entryMap,from,to]);
  const activeAccount=accounts.find(a=>a.id===accountId);
  const periodRows=journalRows.filter(r=>r.date>=from);
  const accountRows=periodRows.filter(r=>lines.some(l=>l.id===r.id&&l.account_id===accountId));
  const cashRows=periodRows.filter(r=>lines.some(l=>l.id===r.id&&accounts.find(a=>a.id===l.account_id)?.code==="1000"));
  const bankRows=periodRows.filter(r=>lines.some(l=>l.id===r.id&&accounts.find(a=>a.id===l.account_id)?.code==="1010"));
  const visibleRows=(tab==="CASH"?cashRows:tab==="BANK"?bankRows:accountRows).filter(r=>!search||[r.voucher,r.description,r.source].join(" ").toLowerCase().includes(search.toLowerCase()));
  const normal=activeAccount&&(activeAccount.account_type==="ASSET"||activeAccount.account_type==="EXPENSE")?"DEBIT":"CREDIT";
  const trial=useMemo(()=>accounts.filter(a=>a.is_active).map(a=>{
    const rows=journalRows.filter(r=>lines.some(l=>l.id===r.id&&l.account_id===a.id));
    return {account:a,debit:rows.reduce((n,r)=>n+r.debit,0),credit:rows.reduce((n,r)=>n+r.credit,0)};
  }).filter(x=>x.debit||x.credit).sort((a,b)=>a.account.code.localeCompare(b.account.code)),[accounts,journalRows,lines]);
  const trialDebit=trial.reduce((n,r)=>n+r.debit,0),trialCredit=trial.reduce((n,r)=>n+r.credit,0);
  const reportRows=useMemo(()=>{
    return accounts.filter(a=>a.is_active).map(account=>{
      const accountLines=lines.filter(line=>line.account_id===account.id);
      const selected=account.account_type==="INCOME"||account.account_type==="EXPENSE"
        ?accountLines.filter(line=>{const e=entryMap.get(line.journal_entry_id);return !!e&&e.entry_date>=from&&e.entry_date<=to;})
        :accountLines.filter(line=>{const e=entryMap.get(line.journal_entry_id);return !!e&&e.entry_date<=to;});
      const debit=selected.reduce((sum,line)=>sum+Number(line.debit_paise),0);
      const credit=selected.reduce((sum,line)=>sum+Number(line.credit_paise),0);
      const debitNormal=account.account_type==="ASSET"||account.account_type==="EXPENSE";
      return {account,balance:debitNormal?debit-credit:credit-debit};
    });
  },[accounts,lines,entryMap,from,to]);
  const plIncome=reportRows.filter(x=>x.account.account_type==="INCOME");
  const plExpenses=reportRows.filter(x=>x.account.account_type==="EXPENSE");
  const totalIncome=plIncome.reduce((n,x)=>n+x.balance,0);
  const totalExpenses=plExpenses.reduce((n,x)=>n+x.balance,0);
  const netProfit=totalIncome-totalExpenses;
  const balanceAssets=reportRows.filter(x=>x.account.account_type==="ASSET");
  const balanceLiabilities=reportRows.filter(x=>x.account.account_type==="LIABILITY");
  const balanceEquity=reportRows.filter(x=>x.account.account_type==="EQUITY");
  const totalAssets=balanceAssets.reduce((n,x)=>n+x.balance,0);
  const totalLiabilities=balanceLiabilities.reduce((n,x)=>n+x.balance,0);
  const fiscalStart=Number(to.slice(5,7))>=4?to.slice(0,4)+"-04-01":String(Number(to.slice(0,4))-1)+"-04-01";
  const currentFyProfit=accounts.filter(a=>a.account_type==="INCOME"||a.account_type==="EXPENSE").reduce((sum,account)=>{
    const linesForAccount=lines.filter(line=>line.account_id===account.id);
    const debit=linesForAccount.filter(line=>{const e=entryMap.get(line.journal_entry_id);return !!e&&e.entry_date>=fiscalStart&&e.entry_date<=to;}).reduce((n,line)=>n+Number(line.debit_paise),0);
    const credit=linesForAccount.filter(line=>{const e=entryMap.get(line.journal_entry_id);return !!e&&e.entry_date>=fiscalStart&&e.entry_date<=to;}).reduce((n,line)=>n+Number(line.credit_paise),0);
    const balance=account.account_type==="EXPENSE"?debit-credit:credit-debit;
    return sum+(account.account_type==="INCOME"?balance:-balance);
  },0);
  const totalEquity=balanceEquity.reduce((n,x)=>n+x.balance,0)+currentFyProfit;
  const balanceDifference=totalAssets-totalLiabilities-totalEquity;

  const loadParties=useCallback(async()=>{
    if(!company?.companyId||!supabase)return;
    const table=partyType==="CUSTOMER"?"customers":"suppliers";
    const p=await supabase.from(table).select("id,name,opening_balance_paise").eq("company_id",company.companyId).is("deleted_at",null).order("name");
    if(p.error)throw p.error;
    const data=(p.data??[]) as Party[];setParties(data);setPartyId(v=>data.some(x=>x.id===v)?v:data[0]?.id??"");
  },[company?.companyId,partyType]);

  const loadPartyLedger=useCallback(async()=>{
    if(!company?.companyId||!supabase||!partyId)return;
    const customer=partyType==="CUSTOMER";
    const [docs,pays]=await Promise.all([
      customer
        ?supabase.from("sales").select("id,invoice_number,invoice_date,total_paise,status").eq("company_id",company.companyId).eq("customer_id",partyId).eq("status","POSTED").lte("invoice_date",to)
        :supabase.from("purchases").select("id,bill_number,bill_date,total_paise,status").eq("company_id",company.companyId).eq("supplier_id",partyId).eq("status","POSTED").lte("bill_date",to),
      supabase.from("payments").select("id,document_number,transaction_type,transaction_date,amount_paise,status").eq("company_id",company.companyId).eq(customer?"customer_id":"supplier_id",partyId).eq("status","POSTED").lte("transaction_date",to)
    ]);
    if(docs.error)throw docs.error;if(pays.error)throw pays.error;
    const party=parties.find(x=>x.id===partyId);
    const docRows:PartyDoc[]=(docs.data??[]).map((d:any)=>({id:d.id,number:customer?d.invoice_number:d.bill_number,date:customer?d.invoice_date:d.bill_date,amount:Number(d.total_paise),kind:customer?"SALE":"PURCHASE"}));
    const payRows:PartyDoc[]=(pays.data??[]).map((p:any)=>({id:p.id,number:p.document_number,date:p.transaction_date,amount:Number(p.amount_paise),kind:p.transaction_type}));
    const combined=[...docRows,...payRows].sort((a,b)=>a.date.localeCompare(b.date)||a.number.localeCompare(b.number));
    const isDebit=(d:PartyDoc)=>customer?d.kind==="SALE":d.kind==="PAYMENT";
    let opening=Number(party?.opening_balance_paise??0);
    for(const d of combined.filter(x=>x.date<from))opening+=isDebit(d)?d.amount:-d.amount;
    setPartyOpening(opening);
    const rows:LedgerRow[]=[{id:"opening",date:from,voucher:"OPENING",description:"Opening balance",debit:opening>0?opening:0,credit:opening<0?Math.abs(opening):0,source:"OPENING"}];
    for(const d of combined.filter(x=>x.date>=from)){
      const debit=isDebit(d);
      rows.push({id:d.id,date:d.date,voucher:d.number,description:d.kind==="SALE"?"Sales invoice":d.kind==="PURCHASE"?"Purchase bill":d.kind==="RECEIPT"?"Customer receipt":"Supplier payment",debit:debit?d.amount:0,credit:debit?0:d.amount,source:d.kind});
    }
    setPartyRows(rows);
  },[company?.companyId,partyId,partyType,from,to,parties]);

  useEffect(()=>{if(tab==="PARTY")loadParties().catch(e=>setError(e.message||"Could not load parties."));},[tab,loadParties]);
  useEffect(()=>{if(tab==="PARTY"&&partyId)loadPartyLedger().catch(e=>setError(e.message||"Could not load party statement."));},[tab,partyId,loadPartyLedger]);

  const rows=tab==="PARTY"?partyRows:visibleRows;
  const runningRows=useMemo(()=>{
    const debitNormal=tab==="PARTY"?partyType==="CUSTOMER":normal==="DEBIT";
    let balance=0;
    if(tab==="PARTY")return partyRows.map(r=>{balance+=r.debit-r.credit;return {...r,balance};});
    return rows.map(r=>{balance+=debitNormal?r.debit-r.credit:r.credit-r.debit;return {...r,balance};});
  },[rows,tab,partyType,partyOpening,partyRows,normal]);

  function exportCsv(){
    let head:string[],body:unknown[][];
    if(tab==="PL"){
      head=["Section","Account","Balance (paise)"];
      body=[...plIncome.map(x=>["Income",x.account.code+" · "+x.account.name,x.balance]),...plExpenses.map(x=>["Expense",x.account.code+" · "+x.account.name,x.balance]),["Net Profit / Loss","",netProfit]];
    }else if(tab==="BALANCE"){
      head=["Section","Account","Balance (paise)"];
      body=[...balanceAssets.map(x=>["Asset",x.account.code+" · "+x.account.name,x.balance]),...balanceLiabilities.map(x=>["Liability",x.account.code+" · "+x.account.name,x.balance]),...balanceEquity.map(x=>["Equity",x.account.code+" · "+x.account.name,x.balance]),["Current financial year profit / loss","",currentFyProfit]];
    }else if(tab==="TRIAL"){
      head=["Code","Account","Type","Debit (paise)","Credit (paise)"];
      body=trial.map(x=>[x.account.code,x.account.name,x.account.account_type,x.debit,x.credit]);
    }else{
      head=["Date","Voucher","Description","Debit (paise)","Credit (paise)","Running balance (paise)","Source"];
      body=runningRows.map(r=>[r.date,r.voucher,r.description,r.debit,r.credit,r.balance,r.source]);
    }
    const csv=[head,...body].map(row=>row.map(csvCell).join(",")).join("\\r\\n");
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download=tab==="PL"?"hisaab-profit-loss.csv":tab==="BALANCE"?"hisaab-balance-sheet.csv":tab==="TRIAL"?"hisaab-trial-balance.csv":"hisaab-ledger.csv";a.click();URL.revokeObjectURL(url);
  }

  if(!supabase)return <div className="ledger-page"><div className="party-feedback party-error">Supabase connection is not configured.</div></div>;
  const tabs=[{id:"LEDGER",label:"Account Ledger",icon:BookOpen},{id:"CASH",label:"Cash Book",icon:Wallet},{id:"BANK",label:"Bank Book",icon:Banknote},{id:"TRIAL",label:"Trial Balance",icon:Scale},{id:"PARTY",label:"Party Ledger",icon:Users},{id:"PL",label:"Profit & Loss",icon:Activity},{id:"BALANCE",label:"Balance Sheet",icon:Scale}] as const;
  return <div className="ledger-page">
    <div className="ledger-heading"><div><div className="eyebrow">ACCOUNTING & BOOKKEEPING</div><h2>General Ledger</h2><p>Posted journal entries are the source of truth for balances.</p></div><div className={online?"payment-online":"payment-offline"}>{online?<Cloud size={15}/>:<CloudOff size={15}/>} {online?"Cloud connected":"Offline"}</div></div>
    <div className="ledger-tabs">{tabs.map(t=><button key={t.id} className={tab===t.id?"active":""} onClick={()=>setTab(t.id)}><t.icon size={15}/>{t.label}</button>)}</div>
    {error&&<div className="party-feedback party-error">{error}</div>}
    <section className="ledger-filters panel">
      <div className="ledger-date"><label>From<input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)}/></label><label>To<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label></div>
      {tab==="LEDGER"&&<label className="ledger-account">Account<select value={accountId} onChange={e=>setAccountId(e.target.value)}>{accounts.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></label>}
      {tab==="PARTY"&&<div className="ledger-party-pickers"><select value={partyType} onChange={e=>setPartyType(e.target.value as "CUSTOMER"|"SUPPLIER")}><option value="CUSTOMER">Customer</option><option value="SUPPLIER">Supplier</option></select><select value={partyId} onChange={e=>setPartyId(e.target.value)}><option value="">Select party</option>{parties.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
      {(tab==="LEDGER"||tab==="CASH"||tab==="BANK"||tab==="PARTY")&&<div className="ledger-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search voucher or description"/></div>}
      <button className="secondary-button" onClick={()=>{setError("");void (tab==="PARTY"?loadPartyLedger():load());}}><RefreshCw size={14}/> Refresh</button>
      <button className="secondary-button" onClick={exportCsv} disabled={runningRows.length===0}><Download size={14}/> Export CSV</button>
    </section>
    {tab==="PL"?<section className="panel ledger-report">
      <div className="ledger-report-title"><div><h3>Profit & Loss Statement</h3><p>Period: {from} to {to}</p></div><span>Income and expenses</span></div>
      <div className="ledger-statement-section"><h4>Income</h4>{plIncome.map(x=><div className="ledger-statement-row" key={x.account.id}><span>{x.account.code} · {x.account.name}</span><strong>{fmt(x.balance)}</strong></div>)}<div className="ledger-statement-total"><span>Total Income</span><strong>{fmt(totalIncome)}</strong></div></div>
      <div className="ledger-statement-section"><h4>Expenses</h4>{plExpenses.map(x=><div className="ledger-statement-row" key={x.account.id}><span>{x.account.code} · {x.account.name}</span><strong>{fmt(x.balance)}</strong></div>)}<div className="ledger-statement-total"><span>Total Expenses</span><strong>{fmt(totalExpenses)}</strong></div></div>
      <div className={netProfit>=0?"ledger-balanced":"ledger-unbalanced"}>{netProfit>=0?"Net Profit: ":"Net Loss: "}{fmt(Math.abs(netProfit))}</div>
    </section>:tab==="BALANCE"?<section className="panel ledger-report">
      <div className="ledger-report-title"><div><h3>Balance Sheet</h3><p>As at {to}</p></div><span>Financial year starts {fiscalStart}</span></div>
      <div className="ledger-statement-section"><h4>Assets</h4>{balanceAssets.map(x=><div className="ledger-statement-row" key={x.account.id}><span>{x.account.code} · {x.account.name}</span><strong>{fmt(x.balance)}</strong></div>)}<div className="ledger-statement-total"><span>Total Assets</span><strong>{fmt(totalAssets)}</strong></div></div>
      <div className="ledger-statement-section"><h4>Liabilities</h4>{balanceLiabilities.map(x=><div className="ledger-statement-row" key={x.account.id}><span>{x.account.code} · {x.account.name}</span><strong>{fmt(x.balance)}</strong></div>)}<div className="ledger-statement-total"><span>Total Liabilities</span><strong>{fmt(totalLiabilities)}</strong></div></div>
      <div className="ledger-statement-section"><h4>Equity</h4>{balanceEquity.map(x=><div className="ledger-statement-row" key={x.account.id}><span>{x.account.code} · {x.account.name}</span><strong>{fmt(x.balance)}</strong></div>)}<div className="ledger-statement-row"><span>Current financial year profit / loss</span><strong>{fmt(currentFyProfit)}</strong></div><div className="ledger-statement-total"><span>Total Equity</span><strong>{fmt(totalEquity)}</strong></div></div>
      <div className={Math.abs(balanceDifference)<1?"ledger-balanced":"ledger-unbalanced"}>{Math.abs(balanceDifference)<1?"Assets equal liabilities and equity":"Balance difference: "+fmt(Math.abs(balanceDifference))}</div>
    </section>:tab==="TRIAL"?<section className="panel ledger-report">
      <div className="ledger-report-title"><div><h3>Trial Balance</h3><p>As at: {to}</p></div><span>{trial.length} accounts</span></div>
      <div className="party-table-scroll"><table className="party-table"><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Debit</th><th>Credit</th></tr></thead><tbody>{trial.map(r=><tr key={r.account.id}><td>{r.account.code}</td><td><strong>{r.account.name}</strong></td><td>{r.account.account_type}</td><td className="party-money">{r.debit?fmt(r.debit):"—"}</td><td className="party-money">{r.credit?fmt(r.credit):"—"}</td></tr>)}</tbody><tfoot><tr><th colSpan={3}>Total</th><th>{fmt(trialDebit)}</th><th>{fmt(trialCredit)}</th></tr></tfoot></table></div>
      <div className={Math.abs(trialDebit-trialCredit)<1?"ledger-balanced":"ledger-unbalanced"}>{Math.abs(trialDebit-trialCredit)<1?"Debits and credits are balanced":"Difference: "+fmt(Math.abs(trialDebit-trialCredit))}</div>
    </section>:<section className="panel ledger-report">
      <div className="ledger-report-title"><div><h3>{tab==="PARTY"?"Party Statement":tab==="CASH"?"Cash Book":tab==="BANK"?"Bank Book":activeAccount?.name??"Account Ledger"}</h3><p>{from} to {to} · {runningRows.length} entries</p></div><div className="ledger-totals"><span>Debit <strong>{fmt(runningRows.reduce((n,r)=>n+r.debit,0))}</strong></span><span>Credit <strong>{fmt(runningRows.reduce((n,r)=>n+r.credit,0))}</strong></span></div></div>
      {loading?<div className="party-empty"><RefreshCw className="spin"/>Loading accounting data…</div>:runningRows.length===0?<div className="party-empty"><Activity size={25}/><strong>No posted ledger entries</strong><span>Posted sales, purchases, payments and expenses will appear here.</span></div>:
      <div className="party-table-scroll"><table className="party-table"><thead><tr><th>Date</th><th>Voucher</th><th>Description</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead><tbody>{runningRows.filter(r=>!search||[r.voucher,r.description].join(" ").toLowerCase().includes(search.toLowerCase())).map(r=><tr key={r.id}><td>{r.date}</td><td><strong>{r.voucher}</strong></td><td>{r.description}</td><td className="party-money">{r.debit?fmt(r.debit):"—"}</td><td className="party-money">{r.credit?fmt(r.credit):"—"}</td><td className="party-money">{fmt(Math.abs(r.balance))} {r.balance<0?"Cr":"Dr"}</td></tr>)}</tbody></table></div>}
    </section>}
    <div className="ledger-footnote">Reports include posted entries only. Draft vouchers are excluded. All posted journal lines are paginated from the cloud. Profit & Loss uses the selected period; Balance Sheet uses balances up to the selected end date.</div>
  </div>;
}