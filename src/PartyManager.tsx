import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Archive, Cloud, CloudOff, Pencil, Plus, RefreshCw, Search, Users, X } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { getLocalDatabase } from "./lib/localDb";
import { supabase } from "./lib/supabase";

type PartyKind = "customers" | "suppliers";
type Party = {
  id: string;
  company_id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  opening_balance_paise: number;
  notes: string;
  version: number;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  _kind: PartyKind;
  _serverVersion?: number;
};
type CachedRow = { entity_id: string; payload_json: string; server_version: number };
type OutboxRow = {
  operation_id: string;
  entity_id: string;
  payload_json: string;
  base_version: number;
  status: string;
  last_error?: string;
  attempts?: number;
};
type Props = { kind: PartyKind };

const fields = "id,company_id,name,phone,email,address,opening_balance_paise,notes,version,created_by,updated_by,created_at,updated_at,deleted_at";
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

function hashText(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

async function getDeviceId(db: Awaited<ReturnType<typeof getLocalDatabase>>) {
  const rows = await db.select<{ value: string }[]>("SELECT value FROM local_meta WHERE key = ?", ["device_id"]);
  if (rows[0]?.value) return rows[0].value;
  const id = crypto.randomUUID();
  await db.execute("INSERT OR REPLACE INTO local_meta(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)", ["device_id", id]);
  return id;
}

async function writeCache(db: Awaited<ReturnType<typeof getLocalDatabase>>, party: Party, serverVersion: number) {
  await db.execute(
    `INSERT INTO cached_entities(company_id,entity_type,entity_id,payload_json,server_version,cached_at)
     VALUES(?,?,?,?,?,CURRENT_TIMESTAMP)
     ON CONFLICT(company_id,entity_type,entity_id) DO UPDATE SET
       payload_json=excluded.payload_json, server_version=excluded.server_version, cached_at=CURRENT_TIMESTAMP`,
    [party.company_id, "party", party.id, JSON.stringify(party), serverVersion],
  );
}

async function queueParty(db: Awaited<ReturnType<typeof getLocalDatabase>>, party: Party, baseVersion: number) {
  const pending = await db.select<OutboxRow[]>(
    "SELECT operation_id,entity_id,payload_json,base_version,status FROM sync_outbox WHERE company_id=? AND entity_type=? AND entity_id=? AND status='PENDING' ORDER BY created_at DESC LIMIT 1",
    [party.company_id, "party", party.id],
  );
  const payload = JSON.stringify(party);
  const payloadHash = hashText(payload);
  if (pending[0]) {
    await db.execute(
      "UPDATE sync_outbox SET payload_json=?,payload_hash=?,last_error='' WHERE operation_id=? AND status='PENDING'",
      [payload, payloadHash, pending[0].operation_id],
    );
    return;
  }
  const operationId = crypto.randomUUID();
  const deviceId = await getDeviceId(db);
  await db.execute(
    `INSERT INTO sync_outbox(operation_id,company_id,device_id,idempotency_key,entity_type,entity_id,operation_type,payload_json,payload_hash,base_version,status)
     VALUES(?,?,?,?,?,?,'UPSERT',?,?,?,'PENDING')`,
    [operationId, party.company_id, deviceId, operationId, "party", party.id, payload, payloadHash, baseVersion],
  );
}

function readPartyRows(rows: CachedRow[]): Party[] {
  const parties: Party[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.payload_json) as Party;
      parties.push({ ...parsed, _serverVersion: Number(row.server_version) });
    } catch {
      // Ignore malformed cache rows without discarding valid local records.
    }
  }
  return parties;
}

export default function PartyManager({ kind }: Props) {
  const company = useActiveCompany();
  const [parties, setParties] = useState<Party[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [rejectedOps, setRejectedOps] = useState<OutboxRow[]>([]);
  const [resolvingId, setResolvingId] = useState<string|null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Party | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "", openingBalance: "0", notes: "" });
  const [saving, setSaving] = useState(false);
  const syncLock = useRef(false);
  const title = kind === "customers" ? "Customers" : "Suppliers";
  const singular = kind === "customers" ? "customer" : "supplier";

  const loadLocal = useCallback(async () => {
    if (!company?.companyId) return;
    const db = await getLocalDatabase();
    const rows = await db.select<CachedRow[]>(
      "SELECT entity_id,payload_json,server_version FROM cached_entities WHERE company_id=? AND entity_type = 'party' ORDER BY cached_at DESC",
      [company.companyId],
    );
    const visible = readPartyRows(rows).filter((item) => item.deleted_at === null && item._kind === kind);
    setParties(visible);
    const count = await db.select<{ count: number }[]>(
      "SELECT COUNT(*) AS count FROM sync_outbox WHERE company_id=? AND status IN ('PENDING','SENDING','REJECTED')",
      [company.companyId],
    );
    setPendingCount(Number(count[0]?.count ?? 0));
    const rejected = await db.select<OutboxRow[]>("SELECT operation_id,entity_id,payload_json,base_version,status,last_error,attempts FROM sync_outbox WHERE company_id=? AND entity_type='party' AND status='REJECTED' ORDER BY created_at ASC",[company.companyId]);
    setRejectedOps(rejected);
  }, [company?.companyId, kind]);

  const syncPending = useCallback(async () => {
    if (!company?.companyId || !supabase || !navigator.onLine || syncLock.current) return;
    syncLock.current = true;
    setSyncing(true);
    try {
      const sessionResult = await supabase.auth.getSession();
      const userId = sessionResult.data.session?.user.id;
      if (!userId) return;
      const db = await getLocalDatabase();
      const queue = await db.select<OutboxRow[]>(
        "SELECT operation_id,entity_id,payload_json,base_version,status FROM sync_outbox WHERE company_id=? AND entity_type='party' AND status='PENDING' ORDER BY created_at ASC",
        [company.companyId],
      );
      for (const operation of queue) {
        let party: Party;
        try { party = JSON.parse(operation.payload_json) as Party; } catch {
          await db.execute("UPDATE sync_outbox SET status='REJECTED',last_error='Invalid local payload' WHERE operation_id=?", [operation.operation_id]);
          continue;
        }
        const table = party._kind as PartyKind;
        if (table !== "customers" && table !== "suppliers") {
          await db.execute("UPDATE sync_outbox SET status='REJECTED',last_error='Unknown party type' WHERE operation_id=?", [operation.operation_id]);
          continue;
        }
        await db.execute("UPDATE sync_outbox SET status='SENDING',attempts=attempts+1,last_error='' WHERE operation_id=?", [operation.operation_id]);
        const payload = {
          id: party.id,
          company_id: party.company_id,
          name: party.name,
          phone: party.phone,
          email: party.email,
          address: party.address,
          opening_balance_paise: party.opening_balance_paise,
          notes: party.notes,
          version: Number(operation.base_version) === 0 ? 1 : Number(operation.base_version) + 1,
          created_by: party.created_by || userId,
          updated_by: userId,
          ...(party.deleted_at ? { deleted_at: party.deleted_at } : {}),
        };
        let saved: { id: string; version: number } | null = null;
        let syncError: string | null = null;
        if (Number(operation.base_version) === 0) {
          const existing = await supabase.from(table).select(fields).eq("id", party.id).eq("company_id", company.companyId).maybeSingle();
          if (existing.error) syncError = existing.error.message;
          else if (existing.data) {
            const row = existing.data as Party;
            const same = row.name === party.name &&
              row.phone === party.phone &&
              row.email === party.email &&
              row.address === party.address &&
              Number(row.opening_balance_paise) === Number(party.opening_balance_paise) &&
              row.notes === party.notes &&
              (row.deleted_at ?? null) === (party.deleted_at ?? null);
            if (same) saved = { id: party.id, version: Number(row.version) };
            else syncError = "A record with this ID already exists with different data.";
          } else {
            const inserted = await supabase.from(table).insert(payload).select("id,version").single();
            if (inserted.error) syncError = inserted.error.message;
            else saved = inserted.data;
          }
        } else {
          const updated = await supabase.from(table).update(payload).eq("id", party.id).eq("company_id", company.companyId).eq("version", Number(operation.base_version)).select("id,version").maybeSingle();
          if (updated.error) syncError = updated.error.message;
          else if (!updated.data) syncError = "Sync conflict: this record changed on another device. Local changes are preserved for review.";
          else saved = updated.data;
        }
        if (saved) {
          const syncedParty = { ...party, version: Number(saved.version), updated_by: userId };
          await writeCache(db, syncedParty, Number(saved.version));
          await db.execute("UPDATE sync_outbox SET status='ACKNOWLEDGED',payload_json='{}',acknowledged_at=CURRENT_TIMESTAMP,last_error='' WHERE operation_id=?", [operation.operation_id]);
        } else {
          const retryable = !syncError || /network|fetch|timeout|offline|temporar/i.test(syncError);
          await db.execute(
            "UPDATE sync_outbox SET status=?,last_error=? WHERE operation_id=?",
            [retryable ? "PENDING" : "REJECTED", syncError ?? "Cloud sync failed", operation.operation_id],
          );
          if (!retryable) setError(syncError ?? "Cloud sync failed");
          if (retryable) break;
        }
      }
      await loadLocal();
      if (navigator.onLine) setOnline(true);
      setNotice("Automatic sync checked.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sync could not complete.");
    } finally {
      syncLock.current = false;
      setSyncing(false);
    }
  }, [company?.companyId, loadLocal]);

  async function resolveRejected(operation: OutboxRow, choice: "LOCAL"|"CLOUD") {
    if (!company?.companyId || !supabase || !navigator.onLine || resolvingId) return;
    let local: Party;
    try { local = JSON.parse(operation.payload_json) as Party; } catch { setError("This rejected local record is corrupted. Its payload has been preserved."); return; }
    if (local._kind !== kind) return;
    if (choice === "LOCAL" && !confirm("Keep your local version and overwrite the latest cloud fields on the next sync? This cannot be automatically merged.")) return;
    setResolvingId(operation.operation_id); setError(""); setNotice("");
    try {
      const remote = await supabase.from(kind).select(fields).eq("id",operation.entity_id).eq("company_id",company.companyId).maybeSingle();
      if (remote.error) throw remote.error;
      if (!remote.data) throw new Error("Cloud record not found. Local data remains preserved.");
      const cloud = remote.data as Party;
      const db = await getLocalDatabase();
      if (choice === "CLOUD") {
        await writeCache(db,{...cloud,_kind:kind},Number(cloud.version));
        await db.execute("UPDATE sync_outbox SET status='ACKNOWLEDGED',payload_json='{}',acknowledged_at=CURRENT_TIMESTAMP,last_error='Resolved by choosing cloud version' WHERE operation_id=? AND status='REJECTED'",[operation.operation_id]);
        setNotice("Cloud version selected. The rejected local operation was safely acknowledged.");
      } else {
        await writeCache(db,{...local,version:Number(cloud.version),_serverVersion:Number(cloud.version)},Number(cloud.version));
        await db.execute("UPDATE sync_outbox SET base_version=?,status='PENDING',attempts=0,last_error='' WHERE operation_id=? AND status='REJECTED'",[Number(cloud.version),operation.operation_id]);
        setNotice("Local version queued against the latest cloud version. Sync will attempt the approved overwrite.");
        void syncPending();
      }
      await loadLocal();
    } catch (cause) { setError(cause instanceof Error?cause.message:"Could not resolve this sync conflict."); }
    finally { setResolvingId(null); }
  }
  const refreshFromCloud = useCallback(async () => {
    if (!company?.companyId || !supabase || !navigator.onLine) return;
    const sessionResult = await supabase.auth.getSession();
    if (!sessionResult.data.session) return;
    const db = await getLocalDatabase();
    const pending = await db.select<{ entity_id: string }[]>(
      "SELECT DISTINCT entity_id FROM sync_outbox WHERE company_id=? AND status IN ('PENDING','SENDING','REJECTED')",
      [company.companyId],
    );
    const pendingIds = new Set(pending.map((row) => row.entity_id));
    const response = await supabase.from(kind).select(fields).eq("company_id", company.companyId).order("name");
    if (response.error) throw response.error;
    for (const row of (response.data ?? []) as Party[]) {
      if (!pendingIds.has(row.id)) {
        await writeCache(db, { ...row, _kind: kind }, Number(row.version));
      }
    }
    await loadLocal();
  }, [company?.companyId, kind, loadLocal]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadLocal().then(() => {
      if (!alive) return;
      if (navigator.onLine) refreshFromCloud().then(() => syncPending()).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not refresh cloud records."));
      setLoading(false);
    }).catch((cause) => {
      if (alive) { setError(cause instanceof Error ? cause.message : "Local database unavailable."); setLoading(false); }
    });
    return () => { alive = false; };
  }, [loadLocal, refreshFromCloud, syncPending]);

  useEffect(() => {
    const handleOnline = () => { setOnline(true); void syncPending(); void refreshFromCloud(); };
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    const timer = window.setInterval(() => { if (navigator.onLine) { void syncPending(); void refreshFromCloud(); } }, 30000);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.clearInterval(timer);
    };
  }, [syncPending, refreshFromCloud]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return parties;
    return parties.filter((party) => [party.name, party.phone, party.email, party.address].some((value) => value?.toLowerCase().includes(term)));
  }, [parties, query]);

  function openNew() {
    setEditing(null);
    setForm({ name: "", phone: "", email: "", address: "", openingBalance: "0", notes: "" });
    setError("");
    setFormOpen(true);
  }

  function openEdit(party: Party) {
    setEditing(party);
    setForm({
      name: party.name,
      phone: party.phone,
      email: party.email,
      address: party.address,
      openingBalance: (Number(party.opening_balance_paise) / 100).toFixed(2),
      notes: party.notes,
    });
    setError("");
    setFormOpen(true);
  }

  async function saveParty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company?.companyId) return;
    const session = supabase ? await supabase.auth.getSession() : null;
    // Local-only workspaces do not require an authenticated cloud user.
    const userId = session?.data.session?.user.id ?? "";
    const balance = Number(form.openingBalance || 0);
    if (!Number.isFinite(balance) || Math.abs(balance) > 999999999) { setError("Enter a valid opening balance."); return; }
    setSaving(true);
    setError("");
    try {
      const db = await getLocalDatabase();
      const now = new Date().toISOString();
      const party: Party = {
        id: editing?.id ?? crypto.randomUUID(),
        company_id: company.companyId,
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        address: form.address.trim(),
        opening_balance_paise: Math.round(balance * 100),
        notes: form.notes.trim(),
        version: editing?.version ?? 1,
        created_by: editing?.created_by ?? userId,
        updated_by: userId,
        created_at: editing?.created_at ?? now,
        updated_at: now,
        deleted_at: editing?.deleted_at ?? null,
        _kind: kind,
        _serverVersion: 0,
      };
      const cached = await db.select<CachedRow[]>(
        "SELECT entity_id,payload_json,server_version FROM cached_entities WHERE company_id=? AND entity_type='party' AND entity_id=?",
        [company.companyId, party.id],
      );
      const serverVersion = Number(cached[0]?.server_version ?? 0);
      const queue = await db.select<{ base_version: number }[]>(
        "SELECT base_version FROM sync_outbox WHERE company_id=? AND entity_type='party' AND entity_id=? AND status='PENDING' ORDER BY created_at DESC LIMIT 1",
        [company.companyId, party.id],
      );
      const baseVersion = queue[0]?.base_version ?? serverVersion;
      await writeCache(db, party, serverVersion);
      await queueParty(db, party, baseVersion);
      await loadLocal();
      setFormOpen(false);
      setNotice(supabase && navigator.onLine ? "Saved locally. Automatic cloud sync started." : "Saved on this device. It will sync after cloud is connected and internet returns.");
      if (navigator.onLine) void syncPending();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this record.");
    } finally {
      setSaving(false);
    }
  }

  async function archiveParty(party: Party) {
    if (!confirm(`Archive ${party.name}? This hides it from the active list but keeps its history.`)) return;
    if (!company?.companyId) return;
    const session = supabase ? await supabase.auth.getSession() : null;
    const userId = session?.data.session?.user.id ?? "";
    try {
      const db = await getLocalDatabase();
      const cached = await db.select<CachedRow[]>(
        "SELECT entity_id,payload_json,server_version FROM cached_entities WHERE company_id=? AND entity_type='party' AND entity_id=?",
        [company.companyId, party.id],
      );
      const queue = await db.select<{ base_version: number }[]>(
        "SELECT base_version FROM sync_outbox WHERE company_id=? AND entity_id=? AND status='PENDING' ORDER BY created_at DESC LIMIT 1",
        [company.companyId, party.id],
      );
      const archived = { ...party, deleted_at: new Date().toISOString(), updated_at: new Date().toISOString(), updated_by: userId };
      await writeCache(db, archived, Number(cached[0]?.server_version ?? 0));
      await queueParty(db, archived, queue[0]?.base_version ?? Number(cached[0]?.server_version ?? 0));
      await loadLocal();
      if (navigator.onLine) void syncPending();
      setNotice("Record archived. Changes are queued safely.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not archive record.");
    }
  }

  return (
    <div className="party-page">
      <div className="party-heading">
        <div><div className="eyebrow">BUSINESS CONTACTS</div><h2>{title}</h2><p>Manage {singular} details and opening balances.</p></div>
        <button className="primary-button" onClick={openNew}><Plus size={17} /> Add {singular}</button>
      </div>
      <div className="party-toolbar">
        <div className="party-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${title.toLowerCase()} by name, phone or email`} /></div>
        <div className={`sync-indicator ${online ? "is-online" : "is-offline"}`}>{online ? <Cloud size={15} /> : <CloudOff size={15} />}{online ? "Online" : "Offline"}</div>
        <button className="secondary-button sync-button" onClick={() => void syncPending()} disabled={!online || syncing}><RefreshCw size={14} className={syncing ? "spin" : ""} />{syncing ? "Syncing" : "Sync now"}</button>
      </div>
      {(error || notice) && <div className={`party-feedback ${error ? "party-error" : "party-notice"}`} role={error ? "alert" : "status"}>{error || notice}<button onClick={() => { setError(""); setNotice(""); }} aria-label="Dismiss"><X size={14} /></button></div>}
      <div className="party-summary">
        <div><span>Active {title.toLowerCase()}</span><strong>{parties.length}</strong></div>
        <div><span>Pending sync</span><strong>{pendingCount}</strong></div>
        <div><span>Connection</span><strong>{online ? "Connected" : "Offline mode"}</strong></div>
      </div>
      {rejectedOps.length>0&&<section className="panel party-conflict-panel">
        <div className="party-conflict-heading"><div><strong>Sync review required ({rejectedOps.length})</strong><span>These records were rejected by the cloud. Nothing has been deleted.</span></div><span className="party-sync-tag">Action needed</span></div>
        {rejectedOps.map(op=>{let local:Party|null=null;try{local=JSON.parse(op.payload_json) as Party;}catch{}return <div className="party-conflict-row" key={op.operation_id}>
          <div className="party-conflict-copy"><strong>{local?.name??"Unreadable local record"}</strong><span>{op.last_error||"Cloud rejected this change."} · Attempts: {op.attempts??0}</span><small>Local phone: {local?.phone||"—"} · Local opening balance: {money.format(Number(local?.opening_balance_paise??0)/100)}</small></div>
          <div className="party-conflict-actions"><button className="secondary-button" disabled={!online||resolvingId!==null} onClick={()=>void resolveRejected(op,"CLOUD")}>{resolvingId===op.operation_id?"Resolving…":"Use cloud version"}</button><button className="primary-button" disabled={!online||resolvingId!==null||!local} onClick={()=>void resolveRejected(op,"LOCAL")}>Keep local version</button></div>
        </div>;})}
      </section>}
      <section className="panel party-table-panel">
        {loading ? <div className="party-empty"><RefreshCw className="spin" size={20} />Loading {title.toLowerCase()}…</div> : filtered.length === 0 ? (
          <div className="party-empty"><div className="empty-icon"><Users size={22} /></div><strong>{query ? "No matching records" : `No ${title.toLowerCase()} added yet`}</strong><span>{query ? "Try another search." : "Create your first record. It will be saved locally and queued for automatic cloud sync."}</span>{!query && <button className="secondary-button" onClick={openNew}><Plus size={15} /> Add {singular}</button>}</div>
        ) : (
          <div className="party-table-scroll"><table className="party-table"><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Opening balance</th><th>Sync</th><th /></tr></thead><tbody>
            {filtered.map((party) => <tr key={party.id}>
              <td><strong>{party.name}</strong><small>{party.address || "No address"}</small></td>
              <td>{party.phone || "—"}</td><td>{party.email || "—"}</td>
              <td className="party-money">{money.format(Number(party.opening_balance_paise) / 100)}</td>
              <td><span className="party-sync-tag">{Number(party._serverVersion ?? 0) > 0 ? "Synced" : "Pending"}</span></td>
              <td><div className="party-row-actions"><button aria-label={`Edit ${party.name}`} onClick={() => openEdit(party)}><Pencil size={15} /></button><button aria-label={`Archive ${party.name}`} onClick={() => void archiveParty(party)}><Archive size={15} /></button></div></td>
            </tr>)}
          </tbody></table></div>
        )}
      </section>
      {formOpen && <div className="party-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setFormOpen(false); }}>
        <section className="party-modal" role="dialog" aria-modal="true" aria-labelledby="party-modal-title">
          <div className="party-modal-heading"><div><h3 id="party-modal-title">{editing ? `Edit ${singular}` : `Add ${singular}`}</h3><p>Details are saved locally first, then synced automatically.</p></div><button onClick={() => setFormOpen(false)} aria-label="Close"><X size={18} /></button></div>
          <form onSubmit={saveParty} className="party-form">
            <label className="party-full">Name *<input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required maxLength={160} placeholder={`${singular} name`} /></label>
            <label>Phone<input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} maxLength={30} /></label>
            <label>Email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} maxLength={254} /></label>
            <label className="party-full">Address<textarea value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} rows={2} maxLength={500} /></label>
            <label className="party-full">Opening balance (₹)<input type="number" step="0.01" value={form.openingBalance} onChange={(event) => setForm({ ...form, openingBalance: event.target.value })} /></label>
            <label className="party-full">Notes<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} rows={2} maxLength={1000} /></label>
            <p className="party-balance-help">{kind === "customers" ? "Positive = customer owes your business. Negative = your business owes customer." : "Positive = your business owes supplier. Negative = supplier owes your business."}</p>
            {error && <div className="auth-message error-message party-full">{error}</div>}
            <div className="party-form-actions"><button type="button" className="secondary-button" onClick={() => setFormOpen(false)}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : `Add ${singular}`}</button></div>
          </form>
        </section>
      </div>}
    </div>
  );
}
