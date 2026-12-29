import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, RefreshCw, Smartphone } from "lucide-react";

const RELEASE_API = "https://api.github.com/repos/elite-coder01/Hisaab/releases/latest";
const APK_ASSET = "HISAAB-Android-arm64.apk";

type ReleaseInfo = {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  assets?: Array<{ name: string; browser_download_url: string }>;
};

function compareVersions(latest: string, current: string) {
  const parse = (value: string) => value.replace(/^v/, "").split(".").map(part => Number.parseInt(part, 10) || 0);
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] ?? 0) > (b[i] ?? 0)) return 1;
    if ((a[i] ?? 0) < (b[i] ?? 0)) return -1;
  }
  return 0;
}

export default function AndroidUpdateChecker() {
  const isAndroid = /Android/i.test(navigator.userAgent);
  const [currentVersion, setCurrentVersion] = useState("");
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!isAndroid) return;
    getVersion().then(setCurrentVersion).catch(() => setCurrentVersion("0.1.0"));
  }, [isAndroid]);

  async function checkForUpdates() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(RELEASE_API, {
        headers: { Accept: "application/vnd.github+json" },
        cache: "no-store",
      });
      if (!response.ok) throw new Error(response.status === 404 ? "Abhi koi published Android release nahi mila." : `GitHub se update check nahi ho saka (HTTP ${response.status}).`);
      const data = await response.json() as ReleaseInfo;
      const apk = data.assets?.find(asset => asset.name === APK_ASSET);
      if (!data.tag_name || !apk?.browser_download_url) throw new Error("Latest release mein signed Android APK asset nahi mila.");
      setRelease({ ...data, assets: [apk] });
      setChecked(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Update check failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!isAndroid) return null;

  const latestVersion = release?.tag_name?.replace(/^v/, "") ?? "";
  const updateAvailable = Boolean(currentVersion && latestVersion && compareVersions(latestVersion, currentVersion) > 0);
  const apkUrl = release?.assets?.[0]?.browser_download_url;

  return <section className="panel" style={{ maxWidth: 760, padding: 24, marginTop: 20 }}>
    <div className="panel-heading">
      <div><h2>Android app updates</h2><p>Check GitHub for the latest signed HISAAB APK.</p></div>
      <Smartphone size={21}/>
    </div>
    <div className="status-strip" style={{ marginBottom: 16 }}>
      <strong>Installed version: {currentVersion || "Checking…"}</strong>
      {checked && latestVersion && <span>Latest: {latestVersion}</span>}
    </div>
    {checked && !updateAvailable && <p className="auth-message success-message" role="status">HISAAB is up to date.</p>}
    {updateAvailable && <div className="auth-message success-message" role="status">
      <strong>Update available: {latestVersion}</strong>
      {release?.body && <p style={{ whiteSpace: "pre-wrap", margin: "8px 0 0" }}>{release.body.slice(0, 1200)}</p>}
    </div>}
    {error && <p className="auth-message error-message" role="alert">{error}</p>}
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16 }}>
      <button className="secondary-button" onClick={checkForUpdates} disabled={busy}>
        <RefreshCw size={16}/> {busy ? "Checking…" : "Check for updates"}
      </button>
      {updateAvailable && apkUrl && <button className="primary-button" onClick={() => openUrl(apkUrl)}>
        <Download size={16}/> Update APK
      </button>}
    </div>
    <p className="auth-footnote" style={{ marginTop: 14 }}>APK installation Android ke system installer se confirm karni hogi. Existing app data preserve rehna chahiye, jab tak APK same package ID aur release signing key se signed ho.</p>
  </section>;
}
