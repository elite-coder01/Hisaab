import Database from "@tauri-apps/plugin-sql";

let databasePromise: Promise<Database> | undefined;

export function getLocalDatabase(): Promise<Database> {
  if (!("__TAURI_INTERNALS__" in window)) {
    return Promise.reject(new Error("Local SQLite is available inside the HISAAB desktop/mobile app."));
  }

  databasePromise ??= Database.load("sqlite:hisaab.db");
  return databasePromise;
}
