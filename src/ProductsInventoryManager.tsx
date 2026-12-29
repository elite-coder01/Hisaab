import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Archive, Boxes, Cloud, CloudOff, History, Package, Pencil, Plus, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import { useActiveCompany } from "./AuthGate";
import { getLocalDatabase } from "./lib/localDb";
import { supabase } from "./lib/supabase";

type Product = {
  id: string;
  company_id: string;
  name: string;
  sku: string;
  category: string;
  unit_name: string;
  sale_price_paise: number;
  purchase_price_paise: number;
  track_inventory: boolean;
  version: number;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  _kind: "product";
  _serverVersion?: number;
};
type Movement = {
  id: string;
  company_id: string;
  product_id: string;
  warehouse_id: string | null;
  movement_type: "OPENING" | "ADJUSTMENT";
  quantity_delta: number;
  unit_cost_paise: number;
  reason: string;
  created_at: string;
  _kind: "stock_movement";
};
type ProductRow = { entity_id: string; payload_json: string; server_version: number };
type QueueRow = { operation_id: string; entity_type: string; entity_id: string; payload_json: string; base_version: number; status: string };
type StockSummary = { quantity: number; averageCost: number };
type Props = Record<string, never>;

const productFields = "id,company_id,name,sku,category,unit_name,sale_price_paise,purchase_price_paise,track_inventory,version,created_by,updated_by,created_at,updated_at,deleted_at";
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const units = ["PCS", "BOX", "KG", "GM", "LTR", "ML", "MTR", "SET", "DOZEN"];

function hashPayload(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function parseRows<T>(rows: ProductRow[]): T[] {
  const result: T[] = [];
  for (const row of rows) {
    try { result.push(JSON.parse(row.payload_json) as T); } catch { /* Keep valid cached rows. */ }
  }
  return result;
}

async function cacheEntity(db: Awaited<ReturnType<typeof getLocalDatabase>>, companyId: string, type: string, id: string, payload: unknown, version = 0) {
  await db.execute(
    `INSERT INTO cached_entities(company_id,entity_type,entity_id,payload_json,server_version,cached_at)
     VALUES(?,?,?,?,?,CURRENT_TIMESTAMP)
     ON CONFLICT(company_id,entity_type,entity_id) DO UPDATE SET
       payload_json=excluded.payload_json,server_version=excluded.server_version,cached_at=CURRENT_TIMESTAMP`,
    [companyId, type, id, JSON.stringify(payload), version],
  );
}

async function enqueue(
  db: Awaited<ReturnType<typeof getLocalDatabase>>,
  companyId: string,
  type: "product" | "stock_movement",
  id: string,
  payload: unknown,
  baseVersion = 0,
) {
  const existing = await db.select<QueueRow[]>(
    "SELECT operation_id,entity_type,entity_id,payload_json,base_version,status FROM sync_outbox WHERE company_id=? AND entity_type=? AND entity_id=? AND status='PENDING' ORDER BY created_at DESC LIMIT 1",
    [companyId, type, id],
  );
  const json = JSON.stringify(payload);
  if (existing[0]) {
    await db.execute("UPDATE sync_outbox SET payload_json=?,payload_hash=?,last_error='' WHERE operation_id=? AND status='PENDING'", [json, hashPayload(json), existing[0].operation_id]);
    return;
  }
  const operationId = crypto.randomUUID();
  let deviceId = (await db.select<{ value: string }[]>("SELECT value FROM local_meta WHERE key='device_id'"))[0]?.value;
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    await db.execute("INSERT OR REPLACE INTO local_meta(key,value,updated_at) VALUES('device_id',?,CURRENT_TIMESTAMP)", [deviceId]);
  }
  await db.execute(
    `INSERT INTO sync_outbox(operation_id,company_id,device_id,idempotency_key,entity_type,entity_id,operation_type,payload_json,payload_hash,base_version,status)
     VALUES(?,?,?,?,?,?,'UPSERT',?,?,?,'PENDING')`,
    [operationId, companyId, deviceId, operationId, type, id, json, hashPayload(json), baseVersion],
  );
}

function calculateStock(movements: Movement[]): Map<string, StockSummary> {
  const totals = new Map<string, { quantity: number; value: number }>();
  for (const movement of movements) {
    const current = totals.get(movement.product_id) ?? { quantity: 0, value: 0 };
    current.quantity += Number(movement.quantity_delta);
    current.value += Number(movement.quantity_delta) * Number(movement.unit_cost_paise);
    totals.set(movement.product_id, current);
  }
  const result = new Map<string, StockSummary>();
  for (const [id, total] of totals) {
    result.set(id, {
      quantity: Math.round(total.quantity * 1000) / 1000,
      averageCost: total.quantity > 0 ? Math.round(total.value / total.quantity) : 0,
    });
  }
  return result;
}

function sameProduct(a: Product, b: Product) {
  return a.name === b.name && a.sku === b.sku && a.category === b.category &&
    a.unit_name === b.unit_name && Number(a.sale_price_paise) === Number(b.sale_price_paise) &&
    Number(a.purchase_price_paise) === Number(b.purchase_price_paise) &&
    Boolean(a.track_inventory) === Boolean(b.track_inventory) &&
    (a.deleted_at ?? null) === (b.deleted_at ?? null);
}

export default function ProductsInventoryManager(_props: Props) {
  const company = useActiveCompany();
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [productOpen, setProductOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [selected, setSelected] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: "", sku: "", category: "", unit: "PCS", salePrice: "0", purchasePrice: "0", track: true, openingQty: "0" });
  const [stockForm, setStockForm] = useState({ direction: "IN" as "IN" | "OUT", quantity: "", unitCost: "", reason: "" });
  const syncLock = useRef(false);

  const stockByProduct = useMemo(() => calculateStock(movements), [movements]);
  const categories = useMemo(() => Array.from(new Set(products.map((p) => p.category.trim()).filter(Boolean))).sort((a,b) => a.localeCompare(b)), [products]);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCategory = categoryFilter === "ALL" || p.category === categoryFilter;
      const matchesTerm = !term || [p.name,p.sku,p.category].some((v) => v.toLowerCase().includes(term));
      return matchesCategory && matchesTerm;
    });
  }, [products, query, categoryFilter]);

  const loadLocal = useCallback(async () => {
    if (!company?.companyId) return;
    const db = await getLocalDatabase();
    const rows = await db.select<ProductRow[]>(
      "SELECT entity_id,payload_json,server_version FROM cached_entities WHERE company_id=? AND entity_type='product' ORDER BY cached_at DESC",
      [company.companyId],
    );
    const cachedProducts = parseRows<Product>(rows).map((p) => {
      const row = rows.find((r) => r.entity_id === p.id);
      return { ...p, _serverVersion: Number(row?.server_version ?? p._serverVersion ?? 0) };
    });
    const movementRows = await db.select<ProductRow[]>(
      "SELECT entity_id,payload_json,server_version FROM cached_entities WHERE company_id=? AND entity_type='stock_movement' ORDER BY cached_at ASC",
      [company.companyId],
    );
    const cachedMovements = parseRows<Movement>(movementRows);
    const pending = await db.select<QueueRow[]>(
      "SELECT operation_id,entity_type,entity_id,payload_json,base_version,status FROM sync_outbox WHERE company_id=? AND entity_type IN ('product','stock_movement') AND status IN ('PENDING','SENDING','REJECTED') ORDER BY created_at ASC",
      [company.companyId],
    );
    const pendingProducts = pending.filter((q) => q.entity_type === "product").map((q) => {
      try { return JSON.parse(q.payload_json) as Product; } catch { return null; }
    }).filter((p): p is Product => p !== null);
    const pendingMovements = pending.filter((q) => q.entity_type === "stock_movement").map((q) => {
      try { return JSON.parse(q.payload_json) as Movement; } catch { return null; }
    }).filter((m): m is Movement => m !== null);
    const mergedProducts = new Map<string, Product>();
    for (const p of cachedProducts) mergedProducts.set(p.id,p);
    for (const p of pendingProducts) mergedProducts.set(p.id,p);
    const mergedMovements = new Map(cachedMovements.map((m) => [m.id,m]));
    for (const m of pendingMovements) mergedMovements.set(m.id,m);
    const meta = await db.select<{ value: string }[]>("SELECT value FROM local_meta WHERE key='default_warehouse_id'");
    setWarehouseId(meta[0]?.value ?? null);
    setProducts(Array.from(mergedProducts.values()).filter((p) => !p.deleted_at).sort((a,b) => a.name.localeCompare(b.name)));
    setMovements(Array.from(mergedMovements.values()));
    setPendingCount(pending.length);
  }, [company?.companyId]);

  const syncPending = useCallback(async () => {
    if (!company?.companyId || !supabase || !navigator.onLine || syncLock.current) return;
    syncLock.current = true;
    setSyncing(true);
    try {
      const session = await supabase.auth.getSession();
      const userId = session.data.session?.user.id;
      if (!userId) return;
      const db = await getLocalDatabase();
      const queue = await db.select<QueueRow[]>(
        "SELECT operation_id,entity_type,entity_id,payload_json,base_version,status FROM sync_outbox WHERE company_id=? AND entity_type IN ('product','stock_movement') AND status='PENDING' ORDER BY CASE entity_type WHEN 'product' THEN 0 ELSE 1 END, created_at ASC",
        [company.companyId],
      );
      for (const op of queue) {
        let payload: Product | Movement;
        try { payload = JSON.parse(op.payload_json) as Product | Movement; } catch {
          await db.execute("UPDATE sync_outbox SET status='REJECTED',last_error='Invalid local payload' WHERE operation_id=?", [op.operation_id]);
          continue;
        }
        await db.execute("UPDATE sync_outbox SET status='SENDING',attempts=attempts+1,last_error='' WHERE operation_id=?", [op.operation_id]);
        let failure: string | null = null;
        if (op.entity_type === "product") {
          const p = payload as Product;
          const cloudPayload = {
            id: p.id, company_id: p.company_id, name: p.name, sku: p.sku, category: p.category,
            unit_name: p.unit_name, sale_price_paise: p.sale_price_paise, purchase_price_paise: p.purchase_price_paise,
            track_inventory: p.track_inventory, version: Number(op.base_version) === 0 ? 1 : Number(op.base_version) + 1,
            created_by: p.created_by || userId, updated_by: userId,
            ...(p.deleted_at ? { deleted_at: p.deleted_at } : {}),
          };
          if (Number(op.base_version) === 0) {
            const existing = await supabase.from("products").select(productFields).eq("id",p.id).eq("company_id",company.companyId).maybeSingle();
            if (existing.error) failure = existing.error.message;
            else if (existing.data) {
              if (sameProduct(existing.data as Product,p)) {
                const row = existing.data as Product;
                await cacheEntity(db,company.companyId,"product",p.id,{...row,_kind:"product"},Number(row.version));
              } else failure = "A product with this ID already exists with different data.";
            } else {
              const inserted = await supabase.from("products").insert(cloudPayload).select(productFields).single();
              if (inserted.error) failure = inserted.error.message;
              else await cacheEntity(db,company.companyId,"product",p.id,{...(inserted.data as Product),_kind:"product"},Number(inserted.data.version));
            }
          } else {
            const updated = await supabase.from("products").update(cloudPayload).eq("id",p.id).eq("company_id",company.companyId).eq("version",Number(op.base_version)).select(productFields).maybeSingle();
            if (updated.error) failure = updated.error.message;
            else if (!updated.data) failure = "Sync conflict: product changed on another device. Local changes are preserved.";
            else await cacheEntity(db,company.companyId,"product",p.id,{...(updated.data as Product),_kind:"product"},Number(updated.data.version));
          }
        } else if (op.entity_type === "stock_movement") {
          const m = payload as Movement;
          const movementFields = "id,company_id,product_id,warehouse_id,movement_type,quantity_delta,unit_cost_paise,reason,created_at";
          const existing = await supabase.from("stock_movements").select(movementFields).eq("id",m.id).eq("company_id",company.companyId).maybeSingle();
          if (existing.error) {
            failure = existing.error.message;
          } else if (existing.data) {
            const row = existing.data as Movement;
            const same = row.product_id === m.product_id &&
              Number(row.quantity_delta) === Number(m.quantity_delta) &&
              row.movement_type === m.movement_type &&
              (!m.warehouse_id || row.warehouse_id === m.warehouse_id) &&
              row.reason === m.reason;
            if (!same) failure = "A stock movement with this ID already exists with different data.";
            else await cacheEntity(db,company.companyId,"stock_movement",m.id,{...row,_kind:"stock_movement"},0);
          } else {
            const inserted = await supabase.from("stock_movements").insert({
              id:m.id,company_id:m.company_id,product_id:m.product_id,warehouse_id:m.warehouse_id,
              movement_type:m.movement_type,quantity_delta:m.quantity_delta,unit_cost_paise:m.unit_cost_paise,
              reference_type:"MANUAL",reason:m.reason,created_by:userId,
            }).select(movementFields).single();
            if (inserted.error) {
              const duplicate = await supabase.from("stock_movements").select(movementFields).eq("id",m.id).eq("company_id",company.companyId).maybeSingle();
              const row = duplicate.data as Movement | null;
              if (!duplicate.error && row && row.product_id === m.product_id &&
                Number(row.quantity_delta) === Number(m.quantity_delta) && row.movement_type === m.movement_type &&
                (!m.warehouse_id || row.warehouse_id === m.warehouse_id) && row.reason === m.reason) {
                await cacheEntity(db,company.companyId,"stock_movement",m.id,{...row,_kind:"stock_movement"},0);
              } else failure = inserted.error.message;
            } else {
              const row = inserted.data as Movement;
              await cacheEntity(db,company.companyId,"stock_movement",m.id,{...row,_kind:"stock_movement"},0);
            }
          }
        }
        if (!failure) {
          await db.execute("UPDATE sync_outbox SET status='ACKNOWLEDGED',payload_json='{}',acknowledged_at=CURRENT_TIMESTAMP,last_error='' WHERE operation_id=?", [op.operation_id]);
        } else {
          const retryable = /network|fetch|timeout|offline|temporar|gateway/i.test(failure);
          await db.execute("UPDATE sync_outbox SET status=?,last_error=? WHERE operation_id=?", [retryable ? "PENDING" : "REJECTED",failure,op.operation_id]);
          setError(failure);
          break;
        }
      }
      await loadLocal();
      setNotice("Automatic sync completed its pending queue.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Automatic sync failed.");
    } finally {
      syncLock.current = false;
      setSyncing(false);
    }
  }, [company?.companyId,loadLocal]);

  const refreshFromCloud = useCallback(async () => {
    if (!company?.companyId || !supabase || !navigator.onLine) return;
    const session = await supabase.auth.getSession();
    if (!session.data.session) return;
    const db = await getLocalDatabase();
    const pending = await db.select<{ entity_id: string }[]>(
      "SELECT DISTINCT entity_id FROM sync_outbox WHERE company_id=? AND entity_type IN ('product','stock_movement') AND status IN ('PENDING','SENDING','REJECTED')",
      [company.companyId],
    );
    const pendingIds = new Set(pending.map((row) => row.entity_id));
    const [productResult, warehouseResult, movementResult] = await Promise.all([
      supabase.from("products").select(productFields).eq("company_id",company.companyId).is("deleted_at",null).order("name"),
      supabase.from("warehouses").select("id,name,is_default").eq("company_id",company.companyId).order("is_default",{ascending:false}).order("created_at",{ascending:true}),
      supabase.from("stock_movements").select("id,company_id,product_id,warehouse_id,movement_type,quantity_delta,unit_cost_paise,reason,created_at").eq("company_id",company.companyId).order("created_at"),
    ]);
    if (productResult.error) throw productResult.error;
    if (warehouseResult.error) throw warehouseResult.error;
    if (movementResult.error) throw movementResult.error;
    const warehouse = warehouseResult.data?.[0];
    if (warehouse?.id) {
      await db.execute("INSERT OR REPLACE INTO local_meta(key,value,updated_at) VALUES('default_warehouse_id',?,CURRENT_TIMESTAMP)",[warehouse.id]);
      setWarehouseId(warehouse.id);
    }
    for (const row of (productResult.data ?? []) as Product[]) {
      if (!pendingIds.has(row.id)) await cacheEntity(db,company.companyId,"product",row.id,{...row,_kind:"product"},Number(row.version));
    }
    for (const row of (movementResult.data ?? []) as Movement[]) {
      if (!pendingIds.has(row.id)) await cacheEntity(db,company.companyId,"stock_movement",row.id,{...row,_kind:"stock_movement"},0);
    }
    await loadLocal();
  },[company?.companyId,loadLocal]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadLocal().then(() => {
      if (!alive) return;
      if (navigator.onLine) void refreshFromCloud().then(() => syncPending()).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load cloud inventory."));
      setLoading(false);
    }).catch((cause) => {
      if (alive) { setError(cause instanceof Error ? cause.message : "Local inventory database unavailable."); setLoading(false); }
    });
    return () => { alive = false; };
  },[loadLocal,refreshFromCloud,syncPending]);

  useEffect(() => {
    const onlineHandler = () => { setOnline(true); void refreshFromCloud().then(() => syncPending()).catch((cause) => setError(cause instanceof Error ? cause.message : "Cloud refresh failed.")); };
    const offlineHandler = () => setOnline(false);
    window.addEventListener("online",onlineHandler);
    window.addEventListener("offline",offlineHandler);
    const timer = window.setInterval(() => { if (navigator.onLine) void syncPending(); },30000);
    return () => {
      window.removeEventListener("online",onlineHandler);
      window.removeEventListener("offline",offlineHandler);
      window.clearInterval(timer);
    };
  },[refreshFromCloud,syncPending]);

  function openNewProduct() {
    setEditing(null);
    setForm({name:"",sku:"",category:"",unit:"PCS",salePrice:"0",purchasePrice:"0",track:true,openingQty:"0"});
    setError("");
    setProductOpen(true);
  }

  function openEditProduct(product: Product) {
    setEditing(product);
    setForm({name:product.name,sku:product.sku,category:product.category,unit:product.unit_name,salePrice:(product.sale_price_paise/100).toFixed(2),purchasePrice:(product.purchase_price_paise/100).toFixed(2),track:product.track_inventory,openingQty:"0"});
    setError("");
    setProductOpen(true);
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company?.companyId) return;
    const session = supabase ? await supabase.auth.getSession() : null;
    // Product edits are committed to SQLite first; cloud identity is only needed during sync.
    const userId = session?.data.session?.user.id ?? "";
    const sale = Number(form.salePrice), purchase = Number(form.purchasePrice), opening = Number(form.openingQty || 0);
    if (![sale,purchase,opening].every(Number.isFinite) || sale < 0 || purchase < 0 || opening < 0 || opening > 999999999 || Math.abs(sale) > 999999999 || Math.abs(purchase) > 999999999) {
      setError("Enter valid non-negative prices and opening stock."); return;
    }
    if (Math.round(opening*1000) !== opening*1000) { setError("Stock quantity can have at most 3 decimal places."); return; }
    if (editing && Number(stockByProduct.get(editing.id)?.quantity ?? 0) > 0 && !form.track) { setError("You cannot turn off inventory tracking while stock remains."); return; }
    setSaving(true);
    setError("");
    try {
      const db = await getLocalDatabase();
      const now = new Date().toISOString();
      const id = editing?.id ?? crypto.randomUUID();
      const sku = form.sku.trim() || `HIS-${id.slice(0,8).toUpperCase()}`;
      const product: Product = {
        id, company_id: company.companyId, name: form.name.trim(), sku, category: form.category.trim(),
        unit_name: form.unit, sale_price_paise: Math.round(sale*100), purchase_price_paise: Math.round(purchase*100),
        track_inventory: form.track, version: editing?.version ?? 1, created_by: editing?.created_by ?? userId,
        updated_by: userId, created_at: editing?.created_at ?? now, updated_at: now, deleted_at: editing?.deleted_at ?? null,
        _kind:"product", _serverVersion: editing?._serverVersion ?? 0,
      };
      const cached = await db.select<ProductRow[]>("SELECT entity_id,payload_json,server_version FROM cached_entities WHERE company_id=? AND entity_type='product' AND entity_id=?",[company.companyId,id]);
      const queue = await db.select<{base_version:number}[]>("SELECT base_version FROM sync_outbox WHERE company_id=? AND entity_type='product' AND entity_id=? AND status='PENDING' ORDER BY created_at DESC LIMIT 1",[company.companyId,id]);
      const baseVersion = queue[0]?.base_version ?? Number(cached[0]?.server_version ?? 0);
      await cacheEntity(db,company.companyId,"product",id,product,baseVersion);
      await enqueue(db,company.companyId,"product",id,product,baseVersion);
      if (!editing && form.track && opening > 0) {
        const movement: Movement = {id:crypto.randomUUID(),company_id:company.companyId,product_id:id,warehouse_id:warehouseId,movement_type:"OPENING",quantity_delta:opening,unit_cost_paise:product.purchase_price_paise,reason:"Opening stock",created_at:now,_kind:"stock_movement"};
        await cacheEntity(db,company.companyId,"stock_movement",movement.id,movement,0);
        await enqueue(db,company.companyId,"stock_movement",movement.id,movement,0);
      }
      await loadLocal();
      setProductOpen(false);
      setNotice(supabase && navigator.onLine ? "Product saved locally. Automatic cloud sync started." : "Product saved on this device. Cloud sync will start after a cloud workspace is connected.");
      if (navigator.onLine) void syncPending();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save product.");
    } finally { setSaving(false); }
  }

  function openStock(product: Product) {
    setSelected(product);
    setStockForm({direction:"IN",quantity:"",unitCost:(product.purchase_price_paise/100).toFixed(2),reason:""});
    setError("");
    setStockOpen(true);
  }

  async function saveStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company?.companyId || !selected) return;
    const qty = Number(stockForm.quantity), cost = Number(stockForm.unitCost);
    if (!Number.isFinite(qty) || qty <= 0 || Math.round(qty*1000)!==qty*1000 || !Number.isFinite(cost) || cost < 0) {
      setError("Enter a valid quantity (maximum 3 decimals) and non-negative unit cost."); return;
    }
    const delta = stockForm.direction === "IN" ? qty : -qty;
    const available = Number(stockByProduct.get(selected.id)?.quantity ?? 0);
    if (available + delta < 0) { setError(`Insufficient stock. Available: ${available} ${selected.unit_name}.`); return; }
    if (stockForm.reason.trim().length < 3) { setError("Enter a reason for this stock adjustment."); return; }
    setSaving(true);
    setError("");
    try {
      const db = await getLocalDatabase();
      const movement: Movement = {
        id:crypto.randomUUID(),company_id:company.companyId,product_id:selected.id,warehouse_id:warehouseId,
        movement_type:"ADJUSTMENT",quantity_delta:delta,unit_cost_paise:Math.round(cost*100),
        reason:stockForm.reason.trim(),created_at:new Date().toISOString(),_kind:"stock_movement",
      };
      await cacheEntity(db,company.companyId,"stock_movement",movement.id,movement,0);
      await enqueue(db,company.companyId,"stock_movement",movement.id,movement,0);
      await loadLocal();
      setStockOpen(false);
      setNotice(supabase && navigator.onLine ? "Stock adjustment saved and queued for cloud validation." : "Stock adjustment saved locally. Cloud validation will happen after a cloud workspace is connected.");
      if (navigator.onLine) void syncPending();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save stock adjustment."); }
    finally { setSaving(false); }
  }

  async function archiveProduct(product: Product) {
    const stock = Number(stockByProduct.get(product.id)?.quantity ?? 0);
    if (stock !== 0) { setError("This product still has stock. Bring its quantity to zero before archiving."); return; }
    if (!confirm(`Archive ${product.name}? Its historical stock movements will be preserved.`)) return;
    if (!company?.companyId) return;
    const session = supabase ? await supabase.auth.getSession() : null;
    const userId = session?.data.session?.user.id ?? "";
    const db = await getLocalDatabase();
    const cached = await db.select<ProductRow[]>("SELECT entity_id,payload_json,server_version FROM cached_entities WHERE company_id=? AND entity_type='product' AND entity_id=?",[company.companyId,product.id]);
    const base = Number(cached[0]?.server_version ?? product._serverVersion ?? 0);
    const archived = {...product,deleted_at:new Date().toISOString(),updated_at:new Date().toISOString(),updated_by:userId};
    await cacheEntity(db,company.companyId,"product",product.id,archived,base);
    await enqueue(db,company.companyId,"product",product.id,archived,base);
    await loadLocal();
    if (navigator.onLine) void syncPending();
    setNotice("Product archived. Its transaction history remains intact.");
  }

  async function retryRejected() {
    if (!company?.companyId) return;
    const db = await getLocalDatabase();
    await db.execute("UPDATE sync_outbox SET status='PENDING',last_error='' WHERE company_id=? AND entity_type IN ('product','stock_movement') AND status='REJECTED'",[company.companyId]);
    await loadLocal();
    if (navigator.onLine) void syncPending();
  }

  return (
    <div className="inventory-page">
      <div className="inventory-heading">
        <div><div className="eyebrow">PRODUCT CATALOGUE & STOCK</div><h2>Products & Inventory</h2><p>Manage products, pricing and stock levels in one place.</p></div>
        <button className="primary-button" onClick={openNewProduct}><Plus size={17}/> Add product</button>
      </div>
      <div className="inventory-status">
        <span className={online?"online":"offline"}>{online?<Cloud size={15}/>:<CloudOff size={15}/>} {online?"Online":"Offline"}</span>
        <span><Boxes size={15}/> {pendingCount} pending sync</span>
        <button className="secondary-button" disabled={!online||syncing} onClick={()=>void syncPending()}><RefreshCw size={14} className={syncing?"spin":""}/>{syncing?"Syncing…":"Sync now"}</button>
      </div>
      {(error||notice)&&<div className={`party-feedback ${error?"party-error":"party-notice"}`} role={error?"alert":"status"}>{error||notice}<button onClick={()=>{setError("");setNotice("");}} aria-label="Dismiss"><X size={14}/></button></div>}
      <div className="inventory-metrics">
        <div><span>Active products</span><strong>{products.length}</strong></div>
        <div><span>Products in stock</span><strong>{products.filter((p)=>p.track_inventory&&(stockByProduct.get(p.id)?.quantity??0)>0).length}</strong></div>
        <div><span>Categories</span><strong>{categories.length}</strong></div>
      </div>
      <div className="inventory-toolbar">
        <div className="party-search"><Search size={16}/><input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="Search product, SKU or category"/></div>
        <div className="inventory-filter"><SlidersHorizontal size={15}/><select value={categoryFilter} onChange={(e)=>setCategoryFilter(e.target.value)}><option value="ALL">All categories</option>{categories.map((c)=><option key={c} value={c}>{c}</option>)}</select></div>
      </div>
      <section className="panel inventory-table-panel">
        {loading?<div className="party-empty"><RefreshCw className="spin" size={20}/>Loading inventory…</div>:filtered.length===0?<div className="party-empty"><div className="empty-icon"><Package size={22}/></div><strong>{query||categoryFilter!=="ALL"?"No matching products":"No products added yet"}</strong><span>Add your first product to start tracking inventory.</span><button className="secondary-button" onClick={openNewProduct}><Plus size={15}/> Add product</button></div>:(
          <div className="party-table-scroll"><table className="party-table inventory-table"><thead><tr><th>Product</th><th>SKU / Category</th><th>Sale price</th><th>Stock</th><th>Avg. cost</th><th>Sync</th><th/></tr></thead><tbody>
            {filtered.map((p)=>{const stock=stockByProduct.get(p.id)??{quantity:0,averageCost:0};return <tr key={p.id}>
              <td><strong>{p.name}</strong><small>{p.unit_name}{p.track_inventory?" · Stock tracked":" · Non-stock item"}</small></td>
              <td><strong>{p.sku}</strong><small>{p.category||"Uncategorised"}</small></td>
              <td className="party-money">{currency.format(p.sale_price_paise/100)}</td>
              <td><strong className={stock.quantity<0?"stock-negative":""}>{p.track_inventory?stock.quantity.toLocaleString("en-IN",{maximumFractionDigits:3}):"Not tracked"} {p.track_inventory?p.unit_name:""}</strong></td>
              <td className="party-money">{p.track_inventory?currency.format(stock.averageCost/100):"—"}</td>
              <td><span className="party-sync-tag">{Number(p._serverVersion??0)>0?"Synced":"Pending"}</span></td>
              <td><div className="party-row-actions"><button aria-label={`Edit ${p.name}`} onClick={()=>openEditProduct(p)}><Pencil size={15}/></button>{p.track_inventory&&<button aria-label={`Adjust stock for ${p.name}`} onClick={()=>openStock(p)}><Boxes size={15}/></button>}{p.track_inventory&&<button aria-label={`Stock history for ${p.name}`} onClick={()=>{setSelected(p);setHistoryOpen(true);}}><History size={15}/></button>}<button aria-label={`Archive ${p.name}`} onClick={()=>void archiveProduct(p)}><Archive size={15}/></button></div></td>
            </tr>;})}
          </tbody></table></div>
        )}
      </section>
      {pendingCount>0&&<button className="inventory-retry" onClick={()=>void retryRejected()}>Retry rejected sync items</button>}
      {productOpen&&<div className="party-modal-backdrop" role="presentation" onMouseDown={(e)=>{if(e.target===e.currentTarget)setProductOpen(false);}}>
        <section className="party-modal" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
          <div className="party-modal-heading"><div><h3 id="product-modal-title">{editing?"Edit product":"Add product"}</h3><p>Saved locally first, then synchronized automatically.</p></div><button onClick={()=>setProductOpen(false)} aria-label="Close"><X size={18}/></button></div>
          <form className="party-form" onSubmit={saveProduct}>
            <label className="party-full">Product name *<input autoFocus required maxLength={180} value={form.name} onChange={(e)=>setForm({...form,name:e.target.value})} placeholder="Enter product name"/></label>
            <label>SKU / Product code<input maxLength={80} value={form.sku} onChange={(e)=>setForm({...form,sku:e.target.value.toUpperCase()})} placeholder="Auto-generated if blank"/></label>
            <label>Category<input maxLength={80} value={form.category} onChange={(e)=>setForm({...form,category:e.target.value})} placeholder="e.g. Beverages"/></label>
            <label>Unit<select value={form.unit} onChange={(e)=>setForm({...form,unit:e.target.value})}>{units.map((u)=><option key={u} value={u}>{u}</option>)}</select></label>
            <label>Sale price (₹)<input type="number" min="0" step="0.01" required value={form.salePrice} onChange={(e)=>setForm({...form,salePrice:e.target.value})}/></label>
            <label>Purchase price (₹)<input type="number" min="0" step="0.01" required value={form.purchasePrice} onChange={(e)=>setForm({...form,purchasePrice:e.target.value})}/></label>
            {!editing&&form.track&&<label>Opening stock<input type="number" min="0" step="0.001" value={form.openingQty} onChange={(e)=>setForm({...form,openingQty:e.target.value})}/></label>}
            <label className="inventory-toggle"><input type="checkbox" checked={form.track} onChange={(e)=>setForm({...form,track:e.target.checked})}/> Track inventory</label>
            {error&&<div className="auth-message error-message party-full">{error}</div>}
            <div className="party-form-actions"><button type="button" className="secondary-button" onClick={()=>setProductOpen(false)}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving?"Saving…":editing?"Save changes":"Add product"}</button></div>
          </form>
        </section>
      </div>}
      {historyOpen&&selected&&<div className="party-modal-backdrop" role="presentation" onMouseDown={(e)=>{if(e.target===e.currentTarget)setHistoryOpen(false);}}>
        <section className="party-modal inventory-history-modal" role="dialog" aria-modal="true" aria-labelledby="history-modal-title">
          <div className="party-modal-heading"><div><h3 id="history-modal-title">Stock history · {selected.name}</h3><p>Recorded stock movements, including locally queued entries.</p></div><button onClick={()=>setHistoryOpen(false)} aria-label="Close"><X size={18}/></button></div>
          <div className="party-table-scroll"><table className="party-table"><thead><tr><th>Date</th><th>Movement</th><th>Quantity</th><th>Unit cost</th><th>Reason</th></tr></thead><tbody>
            {movements.filter((m)=>m.product_id===selected.id).sort((a,b)=>b.created_at.localeCompare(a.created_at)).map((m)=><tr key={m.id}><td>{new Date(m.created_at).toLocaleString("en-IN")}</td><td>{m.movement_type}</td><td className="party-money">{m.quantity_delta>0?"+":""}{m.quantity_delta} {selected.unit_name}</td><td>{currency.format(m.unit_cost_paise/100)}</td><td>{m.reason||"—"}</td></tr>)}
            {movements.every((m)=>m.product_id!==selected.id)&&<tr><td colSpan={5}>No stock movements recorded.</td></tr>}
          </tbody></table></div>
        </section>
      </div>}
      {stockOpen&&selected&&<div className="party-modal-backdrop" role="presentation" onMouseDown={(e)=>{if(e.target===e.currentTarget)setStockOpen(false);}}>
        <section className="party-modal" role="dialog" aria-modal="true" aria-labelledby="stock-modal-title">
          <div className="party-modal-heading"><div><h3 id="stock-modal-title">Adjust stock · {selected.name}</h3><p>Available: {(stockByProduct.get(selected.id)?.quantity??0).toLocaleString("en-IN",{maximumFractionDigits:3})} {selected.unit_name}</p></div><button onClick={()=>setStockOpen(false)} aria-label="Close"><X size={18}/></button></div>
          <form className="party-form" onSubmit={saveStock}>
            <label>Adjustment<select value={stockForm.direction} onChange={(e)=>setStockForm({...stockForm,direction:e.target.value as "IN"|"OUT"})}><option value="IN">Increase stock</option><option value="OUT">Decrease stock</option></select></label>
            <label>Quantity ({selected.unit_name})<input type="number" min="0.001" step="0.001" required value={stockForm.quantity} onChange={(e)=>setStockForm({...stockForm,quantity:e.target.value})}/></label>
            <label>Unit cost (₹)<input type="number" min="0" step="0.01" required value={stockForm.unitCost} onChange={(e)=>setStockForm({...stockForm,unitCost:e.target.value})}/></label>
            <label className="party-full">Reason *<textarea required minLength={3} maxLength={300} rows={3} value={stockForm.reason} onChange={(e)=>setStockForm({...stockForm,reason:e.target.value})} placeholder="Reason for stock adjustment"/></label>
            <p className="party-balance-help">Weighted Average Cost is calculated from the recorded stock movements. Decrease movements use the current average cost on the server.</p>
            {error&&<div className="auth-message error-message party-full">{error}</div>}
            <div className="party-form-actions"><button type="button" className="secondary-button" onClick={()=>setStockOpen(false)}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving?"Saving…":"Save adjustment"}</button></div>
          </form>
        </section>
      </div>}
    </div>
  );
}
