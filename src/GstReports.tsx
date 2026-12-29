import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Download, RefreshCw, FileSpreadsheet } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { supabase } from "./lib/supabase";

type Header={id:string;number:string;date:string;tax_mode:string;supply_type:string;place_of_supply_state_code:string};
type TaxLine={id:string;description:string;hsn_code:string;tax_rate_bps:number;tax_type:string;tax_paise:number;line_total_paise:number;discount_paise:number};
type Summary={key:string;rate:number;kind:string;taxable:number;tax:number;count:number};
const fmt=(v:number)=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(v/100);
const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
const fyStart=()=>{const d=new Date();return new Date(d.getFullYear()-(d.getMonth()<3?1:0),3,1).toISOString().slice(0,10);};
const csvCell=(v:unknown)=>'"'+String(v??"").replace(/"/g,'""')+'"';

export default function GstReports(){
  const company=useActiveCompany();
  const [from,setFrom]=useState(fyStart);
  const [to,setTo]=useState(today);
  const [sales,setSales]=useState<Header[]>([]);
  const [purchases,setPurchases]=useState<Header[]>([]);
  const [outLines,setOutLines]=useState<TaxLine[]>([]);
  const [inLines,setInLines]=useState<TaxLine[]>([]);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");

  const load=useCallback(async()=>{
    if(!company?.companyId||!supabase)return;
    setLoading(true);setError("");
    try{
      async function fetchHeaders(table:"sales"|"purchases"){
        const result:any[]=[];
        for(let offset=0;;offset+=1000){
          const q=table==="sales"
            ?await supabase!.from("sales").select("id,invoice_number,invoice_date,tax_mode,supply_type,place_of_supply_state_code").eq("company_id",company.companyId).eq("status","POSTED").eq("tax_mode","GST").gte("invoice_date",from).lte("invoice_date",to).order("invoice_date").range(offset,offset+999)
            :await supabase!.from("purchases").select("id,bill_number,bill_date,tax_mode,supply_type,place_of_supply_state_code").eq("company_id",company.companyId).eq("status","POSTED").eq("tax_mode","GST").gte("bill_date",from).lte("bill_date",to).order("bill_date").range(offset,offset+999);
          if(q.error)throw q.error;
          result.push(...(q.data??[]));
          if((q.data??[]).length<1000)break;
        }
        return result;
      }
      const [s,p]=await Promise.all([fetchHeaders("sales"),fetchHeaders("purchases")]);
      const sh=(s.data??[]).map((x:any)=>({id:x.id,number:x.invoice_number,date:x.invoice_date,tax_mode:x.tax_mode,supply_type:x.supply_type,place_of_supply_state_code:x.place_of_supply_state_code})) as Header[];
      const ph=(p.data??[]).map((x:any)=>({id:x.id,number:x.bill_number,date:x.bill_date,tax_mode:x.tax_mode,supply_type:x.supply_type,place_of_supply_state_code:x.place_of_supply_state_code})) as Header[];
      async function fetchLines(table:"sale_items"|"purchase_items",ids:string[]){
        const result:TaxLine[]=[];
        for(let i=0;i<ids.length;i+=100){
          const batch=ids.slice(i,i+100);if(!batch.length)continue;
          const fk=table==="sale_items"?"sale_id":"purchase_id";
          for(let offset=0;;offset+=1000){
            const q=await supabase!.from(table).select("id,description,hsn_code,tax_rate_bps,tax_type,tax_paise,line_total_paise,discount_paise").eq("company_id",company.companyId).in(fk,batch).range(offset,offset+999);
            if(q.error)throw q.error;
            result.push(...(q.data??[]) as TaxLine[]);
            if((q.data??[]).length<1000)break;
          }
        }
        return result;
      }
      const [ol,il]=await Promise.all([fetchLines("sale_items",sh.map(x=>x.id)),fetchLines("purchase_items",ph.map(x=>x.id))]);
      setSales(sh);setPurchases(ph);setOutLines(ol);setInLines(il);
    }catch(e){setError(e instanceof Error?e.message:"GST report could not be loaded.");}
    finally{setLoading(false);}
  },[company?.companyId,from,to]);
  useEffect(()=>{void load();},[load]);

  const summarize=(lines:TaxLine[]):Summary[]=>{
    const map=new Map<string,Summary>();
    for(const line of lines){
      const kind=line.tax_type||"NONE",rate=Number(line.tax_rate_bps)||0,key=kind+"|"+rate;
      const row=map.get(key)??{key,rate,kind,taxable:0,tax:0,count:0};
      row.taxable+=Number(line.line_total_paise)-Number(line.tax_paise);
      row.tax+=Number(line.tax_paise);row.count++;map.set(key,row);
    }
    return [...map.values()].sort((a,b)=>a.rate-b.rate||a.kind.localeCompare(b.kind));
  };
  const outward=useMemo(()=>summarize(outLines),[outLines]);
  const inward=useMemo(()=>summarize(inLines),[inLines]);
  const total=(rows:Summary[],field:"taxable"|"tax")=>rows.reduce((n,x)=>n+x[field],0);
  const hsn=useMemo(()=>{
    const map=new Map<string,{hsn:string;description:string;qty:number;taxable:number;tax:number}>();
    for(const line of outLines){
      const key=line.hsn_code||"UNSPECIFIED";
      const row=map.get(key)??{hsn:key,description:line.description,qty:0,taxable:0,tax:0};
      row.taxable+=Number(line.line_total_paise)-Number(line.tax_paise);row.tax+=Number(line.tax_paise);map.set(key,row);
    }
    return [...map.values()].sort((a,b)=>a.hsn.localeCompare(b.hsn));
  },[outLines]);

  function exportCsv(){
    const rows:unknown[][]=[["Report","Tax type","GST rate (%)","Taxable value (paise)","Tax amount (paise)","Line count"]];
    for(const x of outward)rows.push(["Outward supplies",x.kind,x.rate/100,x.taxable,x.tax,x.count]);
    for(const x of inward)rows.push(["Inward supplies",x.kind,x.rate/100,x.taxable,x.tax,x.count]);
    rows.push(["Outward total","", "",total(outward,"taxable"),total(outward,"tax"),outLines.length]);
    rows.push(["Inward total","", "",total(inward,"taxable"),total(inward,"tax"),inLines.length]);
    const csv=rows.map(row=>row.map(csvCell).join(",")).join("\r\n");
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="hisaab-gst-summary.csv";a.click();URL.revokeObjectURL(url);
  }

  if(!supabase)return <div className="ledger-page"><div className="party-feedback party-error">Supabase connection is not configured.</div></div>;
  const summaryTable=(title:string,rows:Summary[],empty:string)=><section className="panel ledger-report">
    <div className="ledger-report-title"><div><h3>{title}</h3><p>Posted GST documents only</p></div><span>{rows.reduce((n,x)=>n+x.count,0)} lines</span></div>
    {rows.length===0?<div className="party-empty">{empty}</div>:<div className="party-table-scroll"><table className="party-table"><thead><tr><th>Tax type</th><th>Rate</th><th>Taxable value</th><th>GST amount</th><th>Lines</th></tr></thead><tbody>{rows.map(x=><tr key={x.key}><td><strong>{x.kind}</strong></td><td>{(x.rate/100).toFixed(2)}%</td><td className="party-money">{fmt(x.taxable)}</td><td className="party-money">{fmt(x.tax)}</td><td>{x.count}</td></tr>)}</tbody><tfoot><tr><th colSpan={2}>Total</th><th>{fmt(total(rows,"taxable"))}</th><th>{fmt(total(rows,"tax"))}</th><th>{rows.reduce((n,x)=>n+x.count,0)}</th></tr></tfoot></table></div>}
  </section>;
  return <div className="ledger-page">
    <div className="ledger-heading"><div><div className="eyebrow">TAX & COMPLIANCE</div><h2>GST Reports</h2><p>Outward and inward GST summaries from posted invoices and bills.</p></div><div className="payment-online"><FileSpreadsheet size={15}/> GST</div></div>
    {error&&<div className="party-feedback party-error">{error}</div>}
    <section className="ledger-filters panel"><div className="ledger-date"><label>From<input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)}/></label><label>To<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label></div><button className="secondary-button" onClick={()=>void load()} disabled={loading}><RefreshCw size={14}/> Refresh</button><button className="secondary-button" onClick={exportCsv} disabled={loading}><Download size={14}/> Export CSV</button></section>
    <div className="ledger-kpi-grid"><div className="panel"><span>Outward taxable value</span><strong>{fmt(total(outward,"taxable"))}</strong><small>{sales.length} sales invoices</small></div><div className="panel"><span>Output GST</span><strong>{fmt(total(outward,"tax"))}</strong><small>Collected on sales</small></div><div className="panel"><span>Inward taxable value</span><strong>{fmt(total(inward,"taxable"))}</strong><small>{purchases.length} purchase bills</small></div><div className="panel"><span>Input GST</span><strong>{fmt(total(inward,"tax"))}</strong><small>Recorded on purchases</small></div></div>
    {loading?<div className="party-empty"><RefreshCw className="spin"/>Loading GST reports…</div>:<>
      {summaryTable("Outward supplies",outward,"No posted GST sales in this period.")}
      {summaryTable("Inward supplies",inward,"No posted GST purchases in this period.")}
      <section className="panel ledger-report"><div className="ledger-report-title"><div><h3>HSN summary · outward</h3><p>Sales grouped by HSN code</p></div><span>{hsn.length} codes</span></div>{hsn.length===0?<div className="party-empty">No HSN data available.</div>:<div className="party-table-scroll"><table className="party-table"><thead><tr><th>HSN</th><th>Description</th><th>Taxable value</th><th>GST</th></tr></thead><tbody>{hsn.map(x=><tr key={x.hsn}><td><strong>{x.hsn}</strong></td><td>{x.description}</td><td className="party-money">{fmt(x.taxable)}</td><td className="party-money">{fmt(x.tax)}</td></tr>)}</tbody></table></div>}</section>
      <div className="ledger-footnote">This is an operational summary, not a filed GSTR-1 or GSTR-3B return. Validate tax classification, place of supply, credit eligibility and statutory adjustments before filing.</div>
    </>}
  </div>;
}
