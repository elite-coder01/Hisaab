import { createContext, useContext, useState, type FormEvent, type ReactNode } from "react";

type CompanyContextValue = { companyId: string; companyName: string };
const CompanyContext = createContext<CompanyContextValue | null>(null);
export function useActiveCompany() { return useContext(CompanyContext); }

const ID_KEY = "hisaab.localCompanyId.v1";
const NAME_KEY = "hisaab.localCompanyName.v1";

export function AuthGate({ children }: { children: ReactNode }) {
  const [companyId, setCompanyId] = useState(() => window.localStorage.getItem(ID_KEY) ?? "");
  const [companyName, setCompanyName] = useState(() => window.localStorage.getItem(NAME_KEY) ?? "");
  const [draftName, setDraftName] = useState(companyName);

  function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = draftName.trim();
    if (!cleanName) return;
    const id = companyId || crypto.randomUUID();
    window.localStorage.setItem(ID_KEY, id);
    window.localStorage.setItem(NAME_KEY, cleanName);
    setCompanyId(id);
    setCompanyName(cleanName);
  }

  if (!companyId || !companyName) {
    return (
      <div className="auth-screen">
        <section className="auth-card">
          <div className="auth-brand"><span className="auth-logo">H</span><div><strong>HISAAB</strong><small>Business accounting</small></div></div>
          <div className="auth-kicker">OFFLINE-FIRST ACCOUNTING</div>
          <h1>Create your business workspace</h1>
          <p className="auth-description">HISAAB works on this computer without an internet connection or a cloud account. Your business data is stored locally.</p>
          <form className="auth-form" onSubmit={createWorkspace}>
            <label>Business name<input value={draftName} onChange={(event) => setDraftName(event.target.value)} placeholder="e.g. Star Sales Agency" required minLength={1} maxLength={160} /></label>
            <button className="auth-submit" type="submit">Start using HISAAB</button>
          </form>
          <div className="auth-security"><span>●</span> Local SQLite workspace · No cloud login required</div>
        </section>
      </div>
    );
  }

  return <CompanyContext.Provider value={{ companyId, companyName }}>{children}</CompanyContext.Provider>;
}
