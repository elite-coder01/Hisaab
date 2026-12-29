import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";

type Company = { id: string; name: string };
type CompanyContextValue = { companyId: string; companyName: string };
const CompanyContext = createContext<CompanyContextValue | null>(null);

export function useActiveCompany() {
  return useContext(CompanyContext);
}

type Props = { children: ReactNode };

export function AuthGate({ children }: Props) {
  const [session, setSession] = useState<Session | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompany, setActiveCompany] = useState<Company | null>(null);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [busy, setBusy] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!supabase) {
      setBusy(false);
      return;
    }
    let alive = true;
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!alive) return;
      if (sessionError) setError(sessionError.message);
      setSession(data.session);
      setBusy(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (alive) {
        setSession(nextSession);
        setError("");
        setNotice("");
      }
    });
    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || !session?.user) {
      setCompanies([]);
      setActiveCompany(null);
      return;
    }
    let alive = true;
    setBusy(true);
    supabase
      .from("companies")
      .select("id,name")
      .order("created_at", { ascending: true })
      .then(({ data, error: queryError }) => {
        if (!alive) return;
        if (queryError) {
          try {
            const cached = JSON.parse(window.localStorage.getItem("hisaab.activeCompany.v1") ?? "null") as { userId?: string; company?: Company } | null;
            if (cached?.userId === session.user.id && cached.company?.id && cached.company.name) {
              setCompanies([cached.company]);
              setActiveCompany(cached.company);
              setNotice("Offline workspace loaded. Cloud data will refresh when internet returns.");
            } else {
              setError(queryError.message);
              setCompanies([]);
            }
          } catch {
            setError(queryError.message);
            setCompanies([]);
          }
        } else {
          const list = (data ?? []) as Company[];
          setCompanies(list);
          const savedId = window.localStorage.getItem("hisaab.activeCompanyId");
          const selected = list.find((item) => item.id === savedId) ?? list[0] ?? null;
          setActiveCompany(selected);
          if (selected) {
            window.localStorage.setItem("hisaab.activeCompanyId", selected.id);
            window.localStorage.setItem("hisaab.activeCompany.v1", JSON.stringify({ userId: session.user.id, company: selected }));
          }
        }
        setBusy(false);
      });
    return () => { alive = false; };
  }, [session?.user.id]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      if (mode === "signup") {
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { display_name: fullName.trim() } },
        });
        if (authError) throw authError;
        if (!data.session) {
          setNotice("Account request received. Email confirmation may be required before you can sign in.");
        } else {
          setNotice("Account created. Complete your business setup.");
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (authError) throw authError;
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Authentication failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function createCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !session?.user) return;
    const cleanName = companyName.trim();
    if (!cleanName) return;
    setSubmitting(true);
    setError("");
    try {
      const { data, error: createError } = await supabase
        .from("companies")
        .insert({ name: cleanName, owner_user_id: session.user.id })
        .select("id,name")
        .single();
      if (createError) throw createError;
      const company = data as Company;
      window.localStorage.setItem("hisaab.activeCompanyId", company.id);
      window.localStorage.setItem("hisaab.activeCompany.v1", JSON.stringify({ userId: session.user.id, company }));
      setCompanies([company]);
      setActiveCompany(company);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Business could not be created.");
    } finally {
      setSubmitting(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(signOutError.message);
    window.localStorage.removeItem("hisaab.activeCompanyId");
    window.localStorage.removeItem("hisaab.activeCompany.v1");
  }

  function chooseCompany(company: Company) {
    window.localStorage.setItem("hisaab.activeCompanyId", company.id);
    if (session?.user.id) window.localStorage.setItem("hisaab.activeCompany.v1", JSON.stringify({ userId: session.user.id, company }));
    setActiveCompany(company);
  }

  if (!supabase) {
    return (
      <div className="auth-screen">
        <section className="auth-card setup-card">
          <div className="auth-brand"><span className="auth-logo">H</span><div><strong>HISAAB</strong><small>Business accounting</small></div></div>
          <div className="auth-kicker">CLOUD CONNECTION REQUIRED</div>
          <h1>Connect your workspace</h1>
          <p className="auth-description">Supabase credentials are not configured in this installation. Add the project URL and publishable key to a local <code>.env</code> file, then restart HISAAB.</p>
          <div className="setup-code"><code>VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co</code><br /><code>VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY</code></div>
          <p className="auth-footnote">Use only the publishable key in the desktop client. Never add a service-role key here.</p>
        </section>
      </div>
    );
  }

  if (busy) {
    return <div className="auth-screen"><div className="auth-loading"><span className="loading-spinner" />Preparing your secure workspace…</div></div>;
  }

  if (!session) {
    return (
      <div className="auth-screen">
        <section className="auth-card">
          <div className="auth-brand"><span className="auth-logo">H</span><div><strong>HISAAB</strong><small>Business accounting</small></div></div>
          <div className="auth-kicker">YOUR BUSINESS, IN CONTROL</div>
          <h1>{mode === "signin" ? "Welcome back" : "Create your account"}</h1>
          <p className="auth-description">{mode === "signin" ? "Sign in to access your business workspace." : "Create a secure account to get started with HISAAB."}</p>
          <form className="auth-form" onSubmit={submitAuth}>
            {mode === "signup" && <label>Full name<input autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Your name" required maxLength={100} /></label>}
            <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required maxLength={254} /></label>
            <label>Password<input type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" required minLength={8} /></label>
            {error && <div className="auth-message error-message" role="alert">{error}</div>}
            {notice && <div className="auth-message success-message" role="status">{notice}</div>}
            <button className="auth-submit" type="submit" disabled={submitting}>{submitting ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}</button>
          </form>
          <div className="auth-switch">{mode === "signin" ? "New to HISAAB?" : "Already have an account?"}<button onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); setNotice(""); }}>{mode === "signin" ? "Create account" : "Sign in"}</button></div>
          <div className="auth-security"> <span>●</span> Secure sign-in powered by Supabase Auth</div>
        </section>
      </div>
    );
  }

  if (!companies.length) {
    return (
      <div className="auth-screen">
        <section className="auth-card">
          <div className="auth-brand"><span className="auth-logo">H</span><div><strong>HISAAB</strong><small>Business accounting</small></div></div>
          <div className="auth-kicker">STEP 1 · BUSINESS SETUP</div>
          <h1>Create your business</h1>
          <p className="auth-description">Your business gets its own secure workspace, default accounts, warehouse and accounting settings.</p>
          <form className="auth-form" onSubmit={createCompany}>
            <label>Business name<input value={companyName} onChange={(event) => setCompanyName(event.target.value)} placeholder="e.g. Star Sales Agency" required minLength={1} maxLength={160} /></label>
            {error && <div className="auth-message error-message" role="alert">{error}</div>}
            <button className="auth-submit" type="submit" disabled={submitting}>{submitting ? "Creating workspace…" : "Create business workspace"}</button>
          </form>
          <button className="auth-quiet-button" onClick={signOut}>Sign out</button>
        </section>
      </div>
    );
  }

  if (companies.length > 1 && !activeCompany) {
    return (
      <div className="auth-screen">
        <section className="auth-card">
          <div className="auth-brand"><span className="auth-logo">H</span><div><strong>HISAAB</strong><small>Business accounting</small></div></div>
          <div className="auth-kicker">CHOOSE WORKSPACE</div>
          <h1>Select a business</h1>
          <div className="company-choice-list">{companies.map((company) => <button key={company.id} onClick={() => chooseCompany(company)}>{company.name}<span>Open workspace →</span></button>)}</div>
        </section>
      </div>
    );
  }

  return (
    <CompanyContext.Provider value={{ companyId: activeCompany?.id ?? companies[0].id, companyName: activeCompany?.name ?? companies[0].name }}>
      <div className="auth-session-bar">
        <span>{activeCompany?.name ?? companies[0].name}</span>
        <span className="auth-user-email">{session.user.email}</span>
        <button onClick={signOut}>Sign out</button>
      </div>
      {children}
    </CompanyContext.Provider>
  );
}
