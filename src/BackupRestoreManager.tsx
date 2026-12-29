import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Archive, CheckCircle2, Download, FileLock2, HardDrive, RefreshCw, ShieldCheck, Upload } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { getLocalDatabase } from "./lib/localDb";

const FORMAT = "HISAAB_LOCAL_BACKUP";
const BACKUP_VERSION = 1;
const PBKDF2_ITERATIONS = 310000;
const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

type LocalRow = Record<string, unknown>;
type Snapshot = {
  format: typeof FORMAT;
  version: number;
  createdAt: string;
  companyId: string;
  cachedEntities: LocalRow[];
  syncOutbox: LocalRow[];
  syncCursors: LocalRow[];
  localMeta: LocalRow[];
  localSettings: LocalRow[];
  localDocumentDrafts: LocalRow[];
};
type Envelope = {
  format: typeof FORMAT;
  version: number;
  encryption: "AES-256-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
};

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}
function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function bufferSource(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function deriveKey(password: string, salt: Uint8Array) {
  const material = await crypto.subtle.importKey("raw", bufferSource(encoder.encode(password)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: bufferSource(salt), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
async function encryptSnapshot(snapshot: Snapshot, password: string): Promise<Envelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: bufferSource(iv) }, key, bufferSource(encoder.encode(JSON.stringify(snapshot))));
  return {
    format: FORMAT, version: BACKUP_VERSION, encryption: "AES-256-GCM", kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS, salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}
async function decryptSnapshot(envelope: Envelope, password: string): Promise<unknown> {
  if (envelope.format !== FORMAT || envelope.version !== BACKUP_VERSION ||
      envelope.encryption !== "AES-256-GCM" || envelope.kdf !== "PBKDF2-SHA256" ||
      envelope.iterations !== PBKDF2_ITERATIONS) {
    throw new Error("Unsupported or invalid HISAAB backup format.");
  }
  const key = await deriveKey(password, fromBase64(envelope.salt));
  const clear = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bufferSource(fromBase64(envelope.iv)) }, key, bufferSource(fromBase64(envelope.ciphertext)),
  );
  return JSON.parse(decoder.decode(clear)) as unknown;
}
function requireArray(value: unknown, field: string): LocalRow[] {
  if (!Array.isArray(value) || value.length > 250000 || !value.every(isRecord)) {
    throw new Error("Backup contains an invalid " + field + " section.");
  }
  return value as LocalRow[];
}
function validateSnapshot(value: unknown, companyId: string): Snapshot {
  if (!isRecord(value) || value.format !== FORMAT || value.version !== BACKUP_VERSION ||
      value.companyId !== companyId || typeof value.createdAt !== "string") {
    throw new Error("This backup does not belong to the currently selected business, or its format is invalid.");
  }
  return {
    format: FORMAT, version: BACKUP_VERSION, createdAt: value.createdAt, companyId,
    cachedEntities: requireArray(value.cachedEntities, "cached entities"),
    syncOutbox: requireArray(value.syncOutbox, "sync queue"),
    syncCursors: requireArray(value.syncCursors, "sync cursors"),
    localMeta: requireArray(value.localMeta, "local metadata"),
    localSettings: requireArray(value.localSettings, "local settings"),
    localDocumentDrafts: value.localDocumentDrafts === undefined ? [] : requireArray(value.localDocumentDrafts, "local document drafts"),
  };
}
function textField(row: LocalRow, field: string): string {
  const value = row[field];
  if (typeof value !== "string" || value.length > 5_000_000) throw new Error("Backup row has an invalid " + field + ".");
  return value;
}

export default function BackupRestoreManager() {
  const company = useActiveCompany();
  const fileRef = useRef<HTMLInputElement>(null);
  const [backupPassword, setBackupPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [counts, setCounts] = useState({ cached: 0, pending: 0, rejected: 0 });
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<"backup" | "restore" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    if (!company?.companyId) return;
    setLoading(true);
    try {
      const db = await getLocalDatabase();
      const [cached, queue] = await Promise.all([
        db.select<{ count: number }[]>("SELECT COUNT(*) AS count FROM cached_entities WHERE company_id=?", [company.companyId]),
        db.select<{ status: string; count: number }[]>(
          "SELECT status,COUNT(*) AS count FROM sync_outbox WHERE company_id=? AND status IN ('PENDING','SENDING','REJECTED') GROUP BY status",
          [company.companyId],
        ),
      ]);
      const byStatus = new Map(queue.map((row) => [row.status, Number(row.count)]));
      setCounts({ cached: Number(cached[0]?.count ?? 0), pending: (byStatus.get("PENDING") ?? 0) + (byStatus.get("SENDING") ?? 0), rejected: byStatus.get("REJECTED") ?? 0 });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not inspect local backup data.");
    } finally { setLoading(false); }
  }, [company?.companyId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createBackup() {
    if (!company?.companyId) return;
    if (backupPassword.length < 12) { setError("Backup password must be at least 12 characters."); return; }
    if (backupPassword !== confirmPassword) { setError("Backup passwords do not match."); return; }
    setWorking("backup"); setError(""); setNotice("");
    try {
      const db = await getLocalDatabase();
      const [cachedEntities, syncOutbox, syncCursors, localMeta, localSettings, localDocumentDrafts] = await Promise.all([
        db.select<LocalRow[]>("SELECT * FROM cached_entities WHERE company_id=? ORDER BY entity_type,entity_id", [company.companyId]),
        db.select<LocalRow[]>("SELECT * FROM sync_outbox WHERE company_id=? ORDER BY created_at", [company.companyId]),
        db.select<LocalRow[]>("SELECT * FROM sync_cursors WHERE company_id=?", [company.companyId]),
        db.select<LocalRow[]>("SELECT key,value,updated_at FROM local_meta WHERE key='default_warehouse_id'"),
        db.select<LocalRow[]>("SELECT key,value,updated_at FROM local_settings"),
        db.select<LocalRow[]>("SELECT * FROM local_document_drafts WHERE company_id=? ORDER BY updated_at", [company.companyId]),
      ]);
      const snapshot: Snapshot = { format: FORMAT, version: BACKUP_VERSION, createdAt: new Date().toISOString(), companyId: company.companyId, cachedEntities, syncOutbox, syncCursors, localMeta, localSettings, localDocumentDrafts };
      const envelope = await encryptSnapshot(snapshot, backupPassword);
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "hisaab-backup-" + company.companyId.slice(0, 8) + "-" + new Date().toISOString().slice(0, 10) + ".hisaab";
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("Encrypted local backup created. Store the file and password separately.");
      setBackupPassword(""); setConfirmPassword("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Backup could not be created.");
    } finally { setWorking(null); await refresh(); }
  }

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected); setError(""); setNotice("");
    if (selected && selected.size > MAX_BACKUP_BYTES) {
      setFile(null); event.target.value = "";
      setError("Backup file exceeds the 50 MB safety limit.");
    }
  }

  async function restoreBackup() {
    if (!company?.companyId || !file) return;
    if (!restorePassword) { setError("Enter the backup password."); return; }
    if (!window.confirm("Merge this backup into the selected business? Existing local data and unsynced changes will not be deleted.")) return;
    setWorking("restore"); setError(""); setNotice("");
    try {
      const raw = await file.text();
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) throw new Error("Backup file is invalid.");
      const snapshot = validateSnapshot(await decryptSnapshot(parsed as unknown as Envelope, restorePassword), company.companyId);
      const db = await getLocalDatabase();
      let restoredCache = 0, restoredQueue = 0, skippedPending = 0;

      for (const row of snapshot.cachedEntities) {
        const type = textField(row, "entity_type");
        if (!["party", "product", "stock_movement"].includes(type) || textField(row, "company_id") !== company.companyId) throw new Error("Backup contains a cache row outside the selected business.");
        const id = textField(row, "entity_id");
        const payloadJson = textField(row, "payload_json");
        const payload: unknown = JSON.parse(payloadJson);
        if (!isRecord(payload) || payload.company_id !== company.companyId) throw new Error("A cached record failed business ownership validation.");
        const activeQueue = await db.select<{ count: number }[]>(
          "SELECT COUNT(*) AS count FROM sync_outbox WHERE company_id=? AND entity_type=? AND entity_id=? AND status IN ('PENDING','SENDING','REJECTED')",
          [company.companyId, type, id],
        );
        if (Number(activeQueue[0]?.count ?? 0) > 0) { skippedPending++; continue; }
        await db.execute(
          `INSERT INTO cached_entities(company_id,entity_type,entity_id,payload_json,server_version,cached_at)
           VALUES(?,?,?,?,?,?) ON CONFLICT(company_id,entity_type,entity_id) DO UPDATE SET
           payload_json=CASE WHEN excluded.server_version>=cached_entities.server_version THEN excluded.payload_json ELSE cached_entities.payload_json END,
           server_version=MAX(cached_entities.server_version,excluded.server_version),
           cached_at=CASE WHEN excluded.server_version>=cached_entities.server_version THEN excluded.cached_at ELSE cached_entities.cached_at END`,
          [company.companyId, type, id, payloadJson, Number(row.server_version) || 0, textField(row, "cached_at")],
        );
        restoredCache++;
      }

      for (const row of snapshot.syncOutbox) {
        if (textField(row, "company_id") !== company.companyId) throw new Error("Backup contains a sync operation outside the selected business.");
        const type = textField(row, "entity_type");
        if (!["party", "product", "stock_movement"].includes(type)) continue;
        const entityId = textField(row, "entity_id");
        const operationId = textField(row, "operation_id");
        const payloadJson = textField(row, "payload_json");
        const status = textField(row, "status");
        if (status === "ACKNOWLEDGED") continue;
        if (!["PENDING", "SENDING", "REJECTED"].includes(status)) throw new Error("Backup contains an unknown sync status.");
        const payload: unknown = JSON.parse(payloadJson);
        if (!isRecord(payload) || payload.company_id !== company.companyId) throw new Error("A pending sync payload failed business ownership validation.");
        const existing = await db.select<{ operation_id: string }[]>(
          "SELECT operation_id FROM sync_outbox WHERE company_id=? AND entity_type=? AND entity_id=? AND status IN ('PENDING','SENDING','REJECTED') LIMIT 1",
          [company.companyId, type, entityId],
        );
        if (existing[0] && existing[0].operation_id !== operationId) { skippedPending++; continue; }
        await db.execute(
          `INSERT OR IGNORE INTO sync_outbox(operation_id,company_id,device_id,idempotency_key,entity_type,entity_id,operation_type,payload_json,payload_hash,base_version,status,attempts,last_error,created_at,acknowledged_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [operationId, company.companyId, textField(row, "device_id"), textField(row, "idempotency_key"), type, entityId,
            textField(row, "operation_type"), payloadJson, textField(row, "payload_hash"), Number(row.base_version) || 0,
            status === "SENDING" ? "PENDING" : status, Number(row.attempts) || 0, "Restored from encrypted backup", textField(row, "created_at"), null],
        );
        restoredQueue++;
      }

      for (const row of snapshot.syncCursors) {
        if (textField(row, "company_id") !== company.companyId) throw new Error("Backup contains a cursor outside the selected business.");
        await db.execute(
          "INSERT INTO sync_cursors(company_id,last_sequence_id,updated_at) VALUES(?,?,?) ON CONFLICT(company_id) DO UPDATE SET last_sequence_id=MAX(sync_cursors.last_sequence_id,excluded.last_sequence_id),updated_at=excluded.updated_at",
          [company.companyId, Number(row.last_sequence_id) || 0, textField(row, "updated_at")],
        );
      }
      for (const row of snapshot.localMeta) {
        if (row.key === "default_warehouse_id" && typeof row.value === "string") {
          await db.execute("INSERT OR IGNORE INTO local_meta(key,value,updated_at) VALUES(?,?,?)", [row.key,row.value,typeof row.updated_at==="string"?row.updated_at:new Date().toISOString()]);
        }
      }
      for (const row of snapshot.localDocumentDrafts) {
        if (textField(row, "company_id") !== company.companyId) throw new Error("Backup contains a local document draft outside the selected business.");
        const docType = textField(row, "doc_type");
        if (!["SALE","PURCHASE","PAYMENT","EXPENSE"].includes(docType)) throw new Error("Backup contains an unsupported local document type.");
        const draftId = textField(row, "id");
        const payloadJson = textField(row, "payload_json");
        const payload: unknown = JSON.parse(payloadJson);
        if (!isRecord(payload)) throw new Error("A local document draft is invalid.");
        await db.execute(
          "INSERT INTO local_document_drafts(id,company_id,doc_type,payload_json,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at WHERE local_document_drafts.company_id=excluded.company_id AND local_document_drafts.doc_type=excluded.doc_type AND local_document_drafts.updated_at<=excluded.updated_at",
          [draftId, company.companyId, docType, payloadJson, textField(row, "created_at"), textField(row, "updated_at")],
        );
      }

      for (const row of snapshot.localSettings) {
        if (typeof row.key !== "string" || typeof row.value !== "string") throw new Error("Backup contains invalid local settings.");
        await db.execute("INSERT OR IGNORE INTO local_settings(key,value,updated_at) VALUES(?,?,?)", [row.key,row.value,typeof row.updated_at==="string"?row.updated_at:new Date().toISOString()]);
      }
      setNotice("Restore merged " + restoredCache + " cached records and " + restoredQueue + " sync operations. " + skippedPending + " existing unsynced records were preserved.");
      setFile(null); setRestorePassword("");
      if (fileRef.current) fileRef.current.value = "";
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Restore failed. Existing local data was not cleared.");
    } finally { setWorking(null); await refresh(); }
  }

  if (!company?.companyId) return <div className="ledger-page"><div className="party-empty">Select a business to manage local backups.</div></div>;

  return <div className="ledger-page">
    <div className="ledger-heading"><div><div className="eyebrow">DATA PROTECTION</div><h2>Backup & Restore</h2><p>Protect this device's cached records and pending sync queue.</p></div><div className="payment-online"><ShieldCheck size={15}/> Encrypted</div></div>
    {error && <div className="party-feedback party-error">{error}</div>}
    {notice && <div className="party-feedback party-success"><CheckCircle2 size={15}/>{notice}</div>}
    <div className="ledger-kpi-grid backup-stats">
      <div className="panel"><span>Cached records</span><strong>{loading?"…":counts.cached.toLocaleString("en-IN")}</strong><small>Stored in local SQLite</small></div>
      <div className="panel"><span>Pending sync</span><strong>{loading?"…":counts.pending.toLocaleString("en-IN")}</strong><small>Waiting for cloud acknowledgement</small></div>
      <div className="panel"><span>Rejected / conflict</span><strong>{loading?"…":counts.rejected.toLocaleString("en-IN")}</strong><small>Requires review before retry</small></div>
      <div className="panel"><span>Business</span><strong className="backup-business-name">{company.companyName}</strong><small>Backup is restricted to this business</small></div>
    </div>
    <section className="panel backup-card">
      <div className="backup-card-heading"><div className="backup-icon"><Archive size={19}/></div><div><h3>Create encrypted backup</h3><p>Includes local cache, sync queue, cursors and local preferences.</p></div></div>
      <div className="backup-security-note"><FileLock2 size={16}/> AES-256-GCM encryption with PBKDF2-SHA256 key derivation.</div>
      <div className="backup-form-grid">
        <label>Backup password<input type="password" autoComplete="new-password" value={backupPassword} onChange={e=>setBackupPassword(e.target.value)} minLength={12} placeholder="At least 12 characters"/></label>
        <label>Confirm password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} minLength={12} placeholder="Repeat backup password"/></label>
      </div>
      <button className="primary-button" onClick={()=>void createBackup()} disabled={working!==null||loading}><Download size={15}/>{working==="backup"?"Creating backup…":"Download encrypted backup"}</button>
    </section>
    <section className="panel backup-card">
      <div className="backup-card-heading"><div className="backup-icon"><HardDrive size={19}/></div><div><h3>Restore local backup</h3><p>Merge backup data without deleting current records or pending changes.</p></div></div>
      <label className="backup-file-picker">Backup file<input ref={fileRef} type="file" accept=".hisaab,.json,application/json" onChange={selectFile}/></label>
      {file&&<div className="backup-selected-file">{file.name} · {(file.size/1024).toFixed(1)} KB</div>}
      <label className="backup-password-field">Backup password<input type="password" autoComplete="current-password" value={restorePassword} onChange={e=>setRestorePassword(e.target.value)} placeholder="Password used when creating backup"/></label>
      <button className="secondary-button" onClick={()=>void restoreBackup()} disabled={working!==null||!file||!restorePassword}><Upload size={15}/>{working==="restore"?"Restoring…":"Restore and merge backup"}</button>
    </section>
    <div className="backup-warning"><ShieldCheck size={16}/><div><strong>Important</strong><p>This is a local-device backup, not a full Supabase cloud database backup. Keep the backup file and password in separate secure places. Restoring does not overwrite cloud records and does not automatically retry rejected sync operations.</p></div></div>
    <div className="ledger-footnote">If restore is interrupted, run the same restore again. The merge is designed to be repeatable and never deletes existing local rows.</div>
    <button className="secondary-button" onClick={()=>void refresh()} disabled={loading||working!==null}><RefreshCw size={14}/> Refresh local status</button>
  </div>;
}
