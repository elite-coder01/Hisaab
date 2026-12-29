import { useEffect, useState, type ReactNode } from "react";
import {
  Activity, ArrowDownLeft, ArrowUpRight, Archive, Banknote, Bell, Boxes,
  ChevronDown, CircleHelp, Cloud, CreditCard, FileBarChart,
  FileText, FileSpreadsheet, CalendarClock, LayoutDashboard, Menu, Package, Plus, Search,
  Settings, ShieldCheck, Users, Wallet,
} from "lucide-react";
import { cloudConfigured } from "./lib/supabase";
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
  { label: "Dashboard", icon: LayoutDashboard },
  { label: "Customers", icon: Users },
  { label: "Suppliers", icon: Users },
  { label: "Sales", icon: ArrowUpRight },
  { label: "Purchase", icon: ArrowDownLeft },
  { label: "Inventory", icon: Package },
  { label: "Payments", icon: CreditCard },
  { label: "Expenses", icon: Wallet },
];
const reportNav: NavItem[] = [
  { label: "Reports", icon: FileBarChart },
  { label: "GST Reports", icon: FileSpreadsheet },
  { label: "Year Closing", icon: CalendarClock },
  { label: "Backup & Restore", icon: Archive },
  { label: "Ledger", icon: FileText },
  { label: "Bank & Cash", icon: Banknote },
];

function App() {
  const company = useActiveCompany();
  const [active, setActive] = useState("Dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [localStatus, setLocalStatus] = useState<"checking" | "ready" | "error">("checking");

  useEffect(() => {
    let alive = true;
    getLocalDatabase()
      .then(() => alive && setLocalStatus("ready"))
      .catch(() => alive && setLocalStatus("error"));
    return () => { alive = false; };
  }, []);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">H</div>
          <div><strong>HISAAB</strong><span>Business accounting</span></div>
        </div>
        <div className="company-switcher">
          <div className="company-avatar">{(company?.companyName ?? "B").slice(0, 1).toUpperCase()}</div>
          <div className="company-copy"><strong>{company?.companyName ?? "Business"}</strong><span>Active workspace</span></div>
          <ChevronDown size={16} />
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="nav-list">
          {mainNav.map(({ label, icon: Icon }) => (
            <button key={label} className={`nav-item ${active === label ? "active" : ""}`}
              onClick={() => { setActive(label); setSidebarOpen(false); }}>
              <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="nav-label reports-label">MANAGE</div>
        <nav className="nav-list">
          {reportNav.map(({ label, icon: Icon }) => (
            <button key={label} className={`nav-item ${active === label ? "active" : ""}`}
              onClick={() => { setActive(label); setSidebarOpen(false); }}>
              <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-spacer" />
        <button className={`nav-item ${active === "Settings" ? "active" : ""}`} onClick={() => setActive("Settings")}>
          <Settings size={18} /><span>Settings</span>
        </button>
        <button className="nav-item" onClick={() => setActive("Help & support")}>
          <CircleHelp size={18} /><span>Help & support</span>
        </button>
        <div className="sidebar-footer">
          <div className="profile-avatar">{(company?.companyName ?? "H").slice(0, 1).toUpperCase()}</div>
          <div className="profile-copy"><strong>Business owner</strong><span>Active workspace</span></div>
          <ChevronDown size={16} />
        </div>
      </aside>

      {sidebarOpen && <button aria-label="Close menu" className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button mobile-menu" aria-label="Open menu" onClick={() => setSidebarOpen(true)}><Menu size={20} /></button>
            <div className="breadcrumb">Workspace <span>/</span> <strong>{active}</strong></div>
          </div>
          <div className="topbar-actions">
            <div className="search-box"><Search size={17} /><input aria-label="Search" placeholder="Search anything..." /></div>
            <button className="icon-button notification-button" aria-label="Notifications"><Bell size={18} /><i /></button>
            <div className="topbar-avatar">U</div>
          </div>
        </header>

        <div className="page-content">
          {active === "Customers" || active === "Suppliers" ? <PartyManager kind={active === "Customers" ? "customers" : "suppliers"} /> : active === "Inventory" ? <ProductsInventoryManager /> : active === "Sales" ? <SalesManager /> : active === "Purchase" ? <PurchaseManager /> : active === "Payments" ? <PaymentManager /> : active === "Expenses" ? <ExpenseManager /> : active === "GST Reports" ? <GstReports /> : active === "Year Closing" ? <YearEndManager /> : active === "Backup & Restore" ? <BackupRestoreManager /> : active === "Reports" ? <LedgerManager initialTab="PL" /> : active === "Ledger" ? <LedgerManager /> : active === "Bank & Cash" ? <LedgerManager initialTab="CASH" /> : <>
          <section className="welcome-row">
            <div>
              <div className="eyebrow">BUSINESS OVERVIEW</div>
              <h1>{active === "Dashboard" ? "Dashboard" : active}</h1>
              <p>Keep your business finances clear and in control.</p>
            </div>
            <button className="primary-button" onClick={() => setActive("Sales")}><Plus size={17} /> New transaction</button>
          </section>

          <section className="status-strip" aria-label="System status">
            <div className="status-item">
              <span className={`status-dot ${localStatus === "ready" ? "green" : localStatus === "error" ? "amber" : ""}`} />
              <span>{localStatus === "ready" ? "Offline database ready" : localStatus === "error" ? "Open in HISAAB app for offline storage" : "Checking local database"}</span>
            </div>
            <div className="status-divider" />
            <div className="status-item"><Cloud size={15} /><span>{cloudConfigured ? "Cloud configured" : "Cloud connection not configured"}</span></div>
            <div className="status-divider status-divider-desktop" />
            <div className="status-item status-secure"><ShieldCheck size={15} /><span>Protected workspace</span></div>
          </section>

          <section className="metric-grid">
            <MetricCard title="Total sales" value="—" note="No transactions yet" icon={<ArrowUpRight size={19} />} />
            <MetricCard title="Total purchases" value="—" note="No transactions yet" icon={<ArrowDownLeft size={19} />} />
            <MetricCard title="Receivables" value="—" note="Customer balances" icon={<Users size={19} />} />
            <MetricCard title="Payables" value="—" note="Supplier balances" icon={<Wallet size={19} />} />
          </section>

          <section className="content-grid">
            <div className="panel transaction-panel">
              <div className="panel-heading">
                <div><h2>Recent transactions</h2><p>Your latest business activity</p></div>
                <button className="text-button" onClick={() => setActive("Reports")}>View all</button>
              </div>
              <div className="empty-state">
                <div className="empty-icon"><Activity size={23} /></div>
                <strong>No transactions yet</strong>
                <span>Your sales, purchases and payments will appear here.</span>
                <button className="secondary-button" onClick={() => setActive("Sales")}><Plus size={16} /> Create first sale</button>
              </div>
            </div>
            <div className="panel quick-panel">
              <div className="panel-heading"><div><h2>Quick actions</h2><p>Common tasks, one click away</p></div></div>
              <QuickAction icon={<ArrowUpRight size={17} />} label="Create sale" onClick={() => setActive("Sales")} />
              <QuickAction icon={<ArrowDownLeft size={17} />} label="Record purchase" onClick={() => setActive("Purchase")} />
              <QuickAction icon={<Users size={17} />} label="Add customer" onClick={() => setActive("Customers")} />
              <QuickAction icon={<Boxes size={17} />} label="Add product" onClick={() => setActive("Inventory")} />
              <QuickAction icon={<CreditCard size={17} />} label="Record payment" onClick={() => setActive("Payments")} />
            </div>
          </section>

          <footer className="page-footer">
            <span>HISAAB · Version 0.1.0 · Foundation build</span>
            <span><ShieldCheck size={14} /> Your data stays under your control</span>
          </footer>
          </>}
        </div>
      </main>
    </div>
  );
}

function MetricCard({ title, value, note, icon }: { title: string; value: string; note: string; icon: ReactNode }) {
  return <article className="metric-card"><div className="metric-top"><span>{title}</span><div className="metric-icon">{icon}</div></div><strong>{value}</strong><small>{note}</small></article>;
}

function QuickAction({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return <button className="quick-action" onClick={onClick}><span className="quick-action-icon">{icon}</span><span>{label}</span><Plus size={15} className="quick-plus" /></button>;
}

export default App;
