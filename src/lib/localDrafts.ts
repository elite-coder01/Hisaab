import { getLocalDatabase } from "./localDb";

export type LocalDocumentDraft = {
  id: string;
  company_id: string;
  doc_type: "SALE" | "PURCHASE" | "PAYMENT" | "EXPENSE";
  payload_json: string;
  created_at: string;
  updated_at: string;
};

export async function listLocalDocumentDrafts(companyId: string, docType: LocalDocumentDraft["doc_type"]) {
  const db = await getLocalDatabase();
  return db.select<LocalDocumentDraft[]>(
    "SELECT id,company_id,doc_type,payload_json,created_at,updated_at FROM local_document_drafts WHERE company_id=? AND doc_type=? ORDER BY updated_at DESC",
    [companyId, docType],
  );
}

export async function saveLocalDocumentDraft(
  companyId: string,
  docType: LocalDocumentDraft["doc_type"],
  id: string,
  payload: unknown,
) {
  const db = await getLocalDatabase();
  const now = new Date().toISOString();
  await db.execute(
    `INSERT INTO local_document_drafts(id,company_id,doc_type,payload_json,created_at,updated_at)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at
     WHERE local_document_drafts.company_id=excluded.company_id AND local_document_drafts.doc_type=excluded.doc_type`,
    [id, companyId, docType, JSON.stringify(payload), now, now],
  );
}

export async function deleteLocalDocumentDraft(companyId: string, docType: LocalDocumentDraft["doc_type"], id: string) {
  const db = await getLocalDatabase();
  await db.execute("DELETE FROM local_document_drafts WHERE id=? AND company_id=? AND doc_type=?", [id, companyId, docType]);
}
