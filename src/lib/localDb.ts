import Database from "@tauri-apps/plugin-sql";

let databasePromise: Promise<Database> | undefined;

export function getLocalDatabase(): Promise<Database> {
  if (!("__TAURI_INTERNALS__" in window)) {
    return Promise.reject(new Error("Local SQLite is available inside the HISAAB desktop/mobile app."));
  }

  databasePromise ??= Database.load("sqlite:hisaab.db").then(async (db) => {
    // A process crash can leave a queue row marked SENDING forever.
    // This runs once per app process, before any feature starts syncing.
    await db.execute(
      "UPDATE sync_outbox SET status='PENDING',last_error='Recovered after app restart' WHERE status='SENDING'",
    );
    return db;
  });
  return databasePromise;
}
