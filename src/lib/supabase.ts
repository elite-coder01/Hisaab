import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const URL_KEY = "hisaab.cloud.url.v1";
const TOKEN_KEY = "hisaab.cloud.publishableKey.v1";
const DISABLED_KEY = "hisaab.cloud.disabled.v1";

function readConfig() {
  if (window.localStorage.getItem(DISABLED_KEY) === "true") return { url: "", key: "" };
  return {
    url: (window.localStorage.getItem(URL_KEY) || import.meta.env.VITE_SUPABASE_URL || "").trim(),
    key: (window.localStorage.getItem(TOKEN_KEY) || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "").trim(),
  };
}

function makeClient(): SupabaseClient | null {
  const { url, key } = readConfig();
  if (!url || !key) return null;
  try {
    new URL(url);
    return createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
  } catch { return null; }
}

export let supabase: SupabaseClient | null = makeClient();
export let cloudConfigured = supabase !== null;

export function connectSupabase(url: string, publishableKey: string) {
  const cleanUrl = url.trim().replace(/\/$/, "");
  const cleanKey = publishableKey.trim();
  const parsed = new URL(cleanUrl);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost") throw new Error("Cloud URL must use HTTPS.");
  if (!cleanKey || cleanKey.length < 20) throw new Error("Enter a valid Supabase publishable key.");
  const client = createClient(cleanUrl, cleanKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  window.localStorage.setItem(URL_KEY, cleanUrl);
  window.localStorage.setItem(TOKEN_KEY, cleanKey);
  window.localStorage.removeItem(DISABLED_KEY);
  supabase = client;
  cloudConfigured = true;
}

export async function disconnectSupabase() {
  if (supabase) {
    try { await supabase.auth.signOut(); } catch { /* Local data must remain available. */ }
  }
  window.localStorage.removeItem(URL_KEY);
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.setItem(DISABLED_KEY, "true");
  supabase = null;
  cloudConfigured = false;
}
