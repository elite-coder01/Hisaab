import { useEffect, useState, type ReactNode } from "react";
import AndroidUpdateChecker from "./AndroidUpdateChecker";
import {
  Activity, ArrowDownLeft, ArrowUpRight, Archive, Banknote, Bell, Boxes,
  ChevronDown, CircleHelp, Cloud, CreditCard, FileBarChart,
  FileText, FileSpreadsheet, CalendarClock, LayoutDashboard, Menu, Package, Plus, Search,
  Settings, ShieldCheck, Users, Wallet, CloudOff, Link2, Unplug,
} from "lucide-react";
import { cloudConfigured, connectSupabase, disconnectSupabase } from "./lib/supabase";
import { getLocalDatabase } from "./lib/localDb";
import { useActiveCompany } from "./AuthGate";
import PartyManager from "./PartyManager";
import ProductsInventoryManager from "./ProductsInventoryManager";
import SalesManager from "./SalesManager";
import PurchaseManager from "./PurchaseManager";
import PaymentManager from "./PaymentManager";
import ExpenseManager from "./ExpenseManager";
import LedgerManager from "./LedgerManager";
import GstReports from "./GstReports";
import YearEndManager from "./YearEndManager";
import BackupRestoreManager from "./BackupRestoreManager";

type NavItem = { label: string; icon: typeof LayoutDashboard };
const mainNav: NavItem[] = [
  { label: "Dashboard", icon: LayoutDashboard }, { label: "Customers", icon: Users },
  { label: "Suppliers", icon: Users }, { label: "Sales", icon: ArrowUpRight },
  { label: "Purchase", icon: ArrowDownLeft }, { label: "Inventory", icon: Package },
  { label: "Payments", icon: CreditCard }, { label: "Expenses", icon: Wallet },
];
const reportNav: NavItem[] = [
  { label: "Reports", icon: FileBarChart }, { label: "GST Reports", icon: FileSpreadsheet },
  { label: "Year Closing", icon: CalendarClock }, { label: "Backup & Restore", icon: Archive },
  { label: "Ledger", icon: FileText }, { label: "Bank & Cash", icon: Banknote },
];

function CloudSettings() {
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [configured, setConfigured] = useState(cloudConfigured);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    setUrl(window.localStorage.getItem("hisaab.cloud.url.v1") || import.meta.env.VITE_SUPABASE_URL || "");
    setKey(window.localStorage.getItem("hisaab.cloud.publishableKey.v1") || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "");
  }, []);
  function save() {
    setError(""); setNotice("");
    try {
      connectSupabase(url, key);
      setConfigured(true);
      setNotice("Supabase connection details saved. Sign-in and cloud workspace pairing are still required before syncing business records.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save cloud settings."); }
  }
  async function disconnect() {
    await disconnectSupabase();
    setConfigured(false); setUrl(""); setKey("");
    setNotice("Cloud credentials removed from this app. Your local SQLite data was not changed.");
  }
  return <section className="panel" style={{maxWidth:760,padding:24}}>
    <div className="panel-heading"><div><h2>Cloud connection</h2><p>Supabase is optional. HISAAB continues to use its local database when cloud is disconnected.</p></div></div>
    <div className="status-strip" style={{marginBottom:20}}>
      {configured ? <><Cloud size={17}/><strong>Credentials configured</strong></> : <><CloudOff size={17}/><strong>Offline mode · Cloud disconnected</strong></>}
    </div>
    <label className="settings-field">Supabase project URL<input value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://your-project.supabase.co" autoComplete="off"/></label>
    <label className="settings-field">Supabase publishable key<input value={key} onChange={e=>setKey(e.target.value)} placeholder="sb_publishable_..." autoComplete="off"/></label>
    {error && <p className="auth-message error-message" role="alert">{error}</p>}
    {notice && <p className="auth-message success-message" role="status">{notice}</p>}
    <div style={{display:"flex",gap:10,flexWrap:"wrap",marginTop:16}}>
      <button className="primary-button" onClick={save}><Link2 size={16}/> Save cloud settings</button>
      <button className="secondary-button" onClick={disconnect}><Unplug size={16}/> Disconnect cloud</button>
    </div>
    <p className="auth-footnote" style={{marginTop:18}}>Use only a Supabase publishable key. Never enter a service-role or secret key here. Saving credentials does not itself enable data synchronization; cloud sign-in, workspace mapping and sync conflict handling must be completed separately.</p>
  </section>;
}

function App() {
  const company = useActiveCompany();
  const [active, setActive] = useState("Dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [localStatus, setLocalStatus] = useState<"checking" | "ready" | "error">("checking");
  useEffect(() => {
    let alive = true;
    getLocalDatabase().then(() => alive && setLocalStatus("ready")).catch(() => alive && setLocalStatus("error"));
    return () => { alive = false; };
  }, []);
  return <div className="app-shell">
    <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
      <div className="brand"><img className="brand-logo" src="/hisaab-logo.svg" alt="HISAAB" /></div>
      <div className="company-switcher"><div className="company-avatar">{(company?.companyName ?? "B").slice(0,1).toUpperCase()}</div><div className="company-copy"><strong>{company?.companyName ?? "Business"}</strong><span>Local workspace</span></div><ChevronDown size={16}/></div>
      <div className="nav-label">WORKSPACE</div>
      <nav className="nav-list">{mainNav.map(({label,icon:Icon})=><button key={label} className={`nav-item ${active===label?"active":""}`} onClick={()=>{setActive(label);setSidebarOpen(false);}}><Icon size={18} strokeWidth={1.8}/><span>{label}</span></button>)}</nav>
      <div className="nav-label reports-label">MANAGE</div>
      <nav className="nav-list">{reportNav.map(({label,icon:Icon})=><button key={label} className={`nav-item ${active===label?"active":""}`} onClick={()=>{setActive(label);setSidebarOpen(false);}}><Icon size={18} strokeWidth={1.8}/><span>{label}</span></button>)}</nav>
      <div className="sidebar-spacer"/>
      <button className={`nav-item ${active==="Settings"?"active":""}`} onClick={()=>setActive("Settings")}><Settings size={18}/><span>Settings</span></button>
      <button className="nav-item" onClick={()=>setActive("Help & support")}><CircleHelp size={18}/><span>Help & support</span></button>
      <div className="sidebar-footer"><div className="profile-avatar">{(company?.companyName??"H").slice(0,1).toUpperCase()}</div><div className="profile-copy"><strong>Business owner</strong><span>Offline workspace</span></div><ChevronDown size={16}/></div>
    </aside>
    {sidebarOpen && <button aria-label="Close menu" className="sidebar-backdrop" onClick={()=>setSidebarOpen(false)}/>}
    <main className="main-panel">
      <header className="topbar"><div className="topbar-left"><button className="icon-button mobile-menu" aria-label="Open menu" onClick={()=>setSidebarOpen(true)}><Menu size={20}/></button><div className="breadcrumb">Workspace <span>/</span> <strong>{active}</strong></div></div><div className="topbar-actions"><div className="search-box"><Search size={17}/><input aria-label="Search" placeholder="Search anything..."/></div><button className="icon-button notification-button" aria-label="Notifications"><Bell size={18}/><i/></button><div className="topbar-avatar">U</div></div></header>
      <div className="page-content">
        <AndroidUpdateChecker/>
        {active==="Settings" ? <><section className="welcome-row"><div><div className="eyebrow">PREFERENCES</div><h1>Settings</h1><p>Local-first operation and optional cloud connection.</p></div></section><CloudSettings/></>
        : active==="Customers"||active==="Suppliers" ? <PartyManager kind={active==="Customers"?"customers":"suppliers"}/>
        : active==="Inventory" ? <ProductsInventoryManager/> : active==="Sales" ? <SalesManager/> : active==="Purchase" ? <PurchaseManager/> : active==="Payments" ? <PaymentManager/> : active==="Expenses" ? <ExpenseManager/> : active==="GST Reports" ? <GstReports/> : active==="Year Closing" ? <YearEndManager/> : active==="Backup & Restore" ? <BackupRestoreManager/> : active==="Reports" ? <LedgerManager initialTab="PL"/> : active==="Ledger" ? <LedgerManager/> : active==="Bank & Cash" ? <LedgerManager initialTab="CASH"/> : <>
          <section className="welcome-row"><div><div className="eyebrow">BUSINESS OVERVIEW</div><h1>{active==="Dashboard"?"Dashboard":active}</h1><p>Keep your business finances clear and in control.</p></div><button className="primary-button" onClick={()=>setActive("Sales")}><Plus size={17}/> New transaction</button></section>
          <section className="status-strip" aria-label="System status"><div className="status-item"><span className={`status-dot ${localStatus==="ready"?"green":localStatus==="error"?"amber":""}`}/><span>{localStatus==="ready"?"Local SQLite database ready":localStatus==="error"?"Open in HISAAB desktop app for local storage":"Checking local database"}</span></div><div className="status-divider"/><div className="status-item">{cloudConfigured?<Cloud size={15}/>:<CloudOff size={15}/>}<span>{cloudConfigured?"Optional cloud credentials configured":"Offline mode · Cloud not connected"}</span></div><div className="status-divider status-divider-desktop"/><div className="status-item status-secure"><ShieldCheck size={15}/><span>Local workspace</span></div></section>
          <section className="dashboard-balance-card"><div className="dashboard-balance-top"><div><span className="dashboard-kicker">TOTAL BUSINESS BALANCE</span><strong>₹ —</strong><small>Live balance will appear as transactions are recorded</small></div><span className="dashboard-balance-icon"><Wallet size={22}/></span></div><div className="dashboard-balance-foot"><span><Activity size={14}/> Your business at a glance</span><span>Local data</span></div></section>
          <section className="dashboard-quick-section"><div className="dashboard-section-heading"><div><h2>Quick Action</h2><p>Frequently used tasks</p></div></div><div className="dashboard-action-grid"><button onClick={()=>setActive("Sales")}><span className="action-tile-icon sale"><ArrowUpRight size={20}/></span><strong>New Sale</strong></button><button onClick={()=>setActive("Purchase")}><span className="action-tile-icon purchase"><ArrowDownLeft size={20}/></span><strong>Purchase</strong></button><button onClick={()=>setActive("Customers")}><span className="action-tile-icon party"><Users size={20}/></span><strong>Customers</strong></button><button onClick={()=>setActive("Reports")}><span className="action-tile-icon reports"><FileBarChart size={20}/></span><strong>Reports</strong></button></div></section>
          <section className="dashboard-cashflow"><div className="dashboard-section-heading"><div><h2>Cash Flow Overview</h2><p>Sales and purchases summary</p></div></div><div className="cashflow-grid"><article><span>Total Sales</span><strong>₹ —</strong><small>Recorded sales</small></article><article><span>Total Purchases</span><strong>₹ —</strong><small>Recorded purchases</small></article><article><span>Receivables</span><strong>₹ —</strong><small>Customer outstanding</small></article><article><span>Payables</span><strong>₹ —</strong><small>Supplier outstanding</small></article></div></section>
          <section className="content-grid"><div className="panel transaction-panel"><div className="panel-heading"><div><h2>Recent transactions</h2><p>Your latest business activity</p></div><button className="text-button" onClick={()=>setActive("Reports")}>View all</button></div><div className="empty-state"><div className="empty-icon"><Activity size={23}/></div><strong>No transactions yet</strong><span>Your sales, purchases and payments will appear here.</span><button className="secondary-button" onClick={()=>setActive("Sales")}><Plus size={16}/> Create first sale</button></div></div><div className="panel quick-panel"><div className="panel-heading"><div><h2>Quick actions</h2><p>Common tasks, one click away</p></div></div><QuickAction icon={<ArrowUpRight size={17}/>} label="Create sale" onClick={()=>setActive("Sales")}/><QuickAction icon={<ArrowDownLeft size={17}/>} label="Record purchase" onClick={()=>setActive("Purchase")}/><QuickAction icon={<Users size={17}/>} label="Add customer" onClick={()=>setActive("Customers")}/><QuickAction icon={<Boxes size={17}/>} label="Add product" onClick={()=>setActive("Inventory")}/><QuickAction icon={<CreditCard size={17}/>} label="Record payment" onClick={()=>setActive("Payments")}/></div></section>
          <footer className="page-footer"><span>HISAAB · Version 0.1.0 · Offline-first foundation</span><span><ShieldCheck size={14}/> Your data stays under your control</span></footer>
        </>}
      </div>
    </main>
    <nav className="android-bottom-nav" aria-label="Primary navigation">
      <button className={active==="Dashboard"?"active":""} onClick={()=>{setActive("Dashboard");setSidebarOpen(false);}}><LayoutDashboard size={21}/><span>Home</span></button>
      <button className={active==="Customers"?"active":""} onClick={()=>{setActive("Customers");setSidebarOpen(false);}}><Users size={21}/><span>Parties</span></button>
      <button className={active==="Sales"?"active":""} onClick={()=>{setActive("Sales");setSidebarOpen(false);}}><ArrowUpRight size={21}/><span>Sale</span></button>
      <button className={active==="Inventory"?"active":""} onClick={()=>{setActive("Inventory");setSidebarOpen(false);}}><Package size={21}/><span>Stock</span></button>
      <button className={sidebarOpen || !["Dashboard","Customers","Sales","Inventory"].includes(active)?"active":""} onClick={()=>setSidebarOpen(true)}><Menu size={21}/><span>More</span></button>
    </nav>
  </div>;
}
function MetricCard({title,value,note,icon}:{title:string;value:string;note:string;icon:ReactNode}) { return <article className="metric-card"><div className="metric-top"><span>{title}</span><div className="metric-icon">{icon}</div></div><strong>{value}</strong><small>{note}</small></article>; }
function QuickAction({icon,label,onClick}:{icon:ReactNode;label:string;onClick:()=>void}) { return <button className="quick-action" onClick={onClick}><span className="quick-action-icon">{icon}</span><span>{label}</span><Plus size={15} className="quick-plus"/></button>; }
export default App;
