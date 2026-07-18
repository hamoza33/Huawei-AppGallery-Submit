"use client";
import { useEffect, useMemo, useState } from "react";

const AD_TYPES = ["Banner", "Interstitial", "Rewarded", "Splash", "Native", "Roll"] as const;
type Mode = "APP_ONLY" | "ADS_ONLY" | "BOTH";

type Result = {
  id: string; packageName: string; projectName: string; status: string; step?: string | null;
  agcAppId?: string | null; adsAppId?: string | null; adUnitIds?: Record<string, string> | null; errorMessage?: string | null;
};
type Run = { id: string; mode: Mode; packages: string[]; status: string; errorMessage?: string | null; createdAt: string; results: Result[] };

type Settings = {
  fingerprint: string;
  texts: Record<(typeof AD_TYPES)[number], string>;
  rewardItem: string;
  rewardQuantity: string;
  rewardOrientation: "Portrait" | "Landscape";
  rewardBonusDisplay: "yes" | "no";
};

export function AppsAdsCreator({ initialRuns }: { initialRuns: Run[] }) {
  const [packages, setPackages] = useState("");
  const [mode, setMode] = useState<Mode>("BOTH");
  const [runs, setRuns] = useState<Run[]>(initialRuns);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedResults, setSelectedResults] = useState<string[]>([]);

  const active = useMemo(() => runs.some((r) => ["QUEUED", "RUNNING"].includes(r.status)), [runs]);

  async function refreshRuns() {
    const res = await fetch("/api/apps-ads/runs", { cache: "no-store" });
    const data = await res.json();
    if (res.ok) setRuns(data.runs);
  }

  useEffect(() => {
    fetch("/api/apps-ads/settings").then((r) => r.json()).then(setSettings).catch(() => setError("Failed to load Apps and Ads settings"));
  }, []);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(refreshRuns, 5000);
    return () => clearInterval(timer);
  }, [active]);

  async function createRun() {
    setBusy(true); setError(null); setStatus(null);
    try {
      const res = await fetch("/api/apps-ads/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ packages, mode }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create run");
      setRuns((old) => [data.run, ...old]);
      setPackages("");
      setStatus("Queued. The worker will use the persistent Huawei browser session.");
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to create run"); }
    finally { setBusy(false); }
  }

  async function saveSettings() {
    if (!settings) return;
    setSavingSettings(true); setError(null); setStatus(null);
    try {
      const res = await fetch("/api/apps-ads/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save settings");
      setSettings(data); setStatus("Apps and Ads settings saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to save settings"); }
    finally { setSavingSettings(false); }
  }

  async function retryRun(runId: string) {
    setBusy(true); setError(null); setStatus(null);
    try {
      const res = await fetch(`/api/apps-ads/runs/${runId}/retry`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to retry run");
      setRuns((old) => old.map((r) => (r.id === runId ? data.run : r)));
      setStatus("Run reset to queued. Existing IDs are preserved and will be reused.");
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to retry run"); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-8">
      <section className="card">
        <h2 className="mb-1 text-lg font-semibold">Create apps and ads</h2>
        <p className="mb-4 text-sm text-neutral-500">Enter one or more package names. The project/app name is derived from the segment after <code>com.</code>; for <code>com.mostersPressupAordMakeup31.hb3.huawei</code>, it becomes <code>mostersPressupAordMakeup31</code>.</p>
        <label className="label">Package names</label>
        <textarea className="input min-h-32 font-mono text-sm" value={packages} onChange={(e) => setPackages(e.target.value)} placeholder="com.exampleGame1.hb3.huawei&#10;com.exampleGame2.hb3.huawei" />
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <ModeButton mode={mode} value="APP_ONLY" label="Create just the app" onClick={setMode} />
          <ModeButton mode={mode} value="ADS_ONLY" label="Create just the ads" onClick={setMode} />
          <ModeButton mode={mode} value="BOTH" label="Create app + ads" onClick={setMode} />
        </div>
        <button disabled={busy || !packages.trim()} onClick={createRun} className="btn btn-primary mt-4 disabled:opacity-50">{busy ? "Queueing…" : "Start Apps and Ads Creator"}</button>
      </section>

      <section className="card">
        <h2 className="mb-1 text-lg font-semibold">Apps and Ads Creator settings</h2>
        <p className="mb-4 text-sm text-neutral-500">Fingerprint and mandatory ad text placeholders are saved as editable settings and reused for every run.</p>
        {!settings ? <p className="text-sm text-neutral-500">Loading settings…</p> : <div className="space-y-4">
          <div><label className="label">SHA-256 fingerprint</label><input className="input font-mono text-xs" value={settings.fingerprint} onChange={(e) => setSettings({ ...settings, fingerprint: e.target.value })} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className="label">Reward item</label><input className="input text-sm" value={settings.rewardItem} onChange={(e) => setSettings({ ...settings, rewardItem: e.target.value })} /></div>
            <div><label className="label">Reward quantity</label><input className="input text-sm" value={settings.rewardQuantity} onChange={(e) => setSettings({ ...settings, rewardQuantity: e.target.value })} /></div>
            <div><label className="label">Rewarded screen orientation</label><select className="input text-sm" value={settings.rewardOrientation} onChange={(e) => setSettings({ ...settings, rewardOrientation: e.target.value as Settings["rewardOrientation"] })}><option value="Portrait">Portrait</option><option value="Landscape">Landscape</option></select></div>
            <div><label className="label">Whether bonus content is displayed in the Rewarded ad</label><select className="input text-sm" value={settings.rewardBonusDisplay} onChange={(e) => setSettings({ ...settings, rewardBonusDisplay: e.target.value as Settings["rewardBonusDisplay"] })}><option value="yes">yes</option><option value="no">no</option></select></div>
          </div>
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-600">
            Asset types applied automatically: <strong>Interstitial, Splash, and Roll</strong> use Single image + Video; <strong>Native</strong> uses all five asset types.
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {AD_TYPES.map((type) => <div key={type}><label className="label">{type} mandatory text</label><textarea className="input min-h-24 text-sm" value={settings.texts[type]} onChange={(e) => setSettings({ ...settings, texts: { ...settings.texts, [type]: e.target.value } })} /></div>)}
          </div>
          <button disabled={savingSettings} onClick={saveSettings} className="btn btn-secondary disabled:opacity-50">{savingSettings ? "Saving…" : "Save Apps and Ads settings"}</button>
        </div>}
      </section>

      {error && <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 whitespace-pre-wrap">{error}</div>}
      {status && <p className="text-sm text-green-600">{status}</p>}

      <section className="card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Recent Apps and Ads runs</h2>
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-secondary text-xs" href="/api/apps-ads/export">Export all games</a>
            <a className={`btn btn-secondary text-xs ${selectedResults.length ? "" : "pointer-events-none opacity-50"}`} href={selectedResults.length ? `/api/apps-ads/export?ids=${encodeURIComponent(selectedResults.join(","))}` : "#"}>Export selected ({selectedResults.length})</a>
            <button className="btn btn-secondary text-xs" onClick={refreshRuns}>Refresh</button>
          </div>
        </div>
        {runs.length === 0 ? <p className="text-sm text-neutral-500">No runs yet.</p> : <div className="space-y-4">{runs.map((run) => <RunCard key={run.id} run={run} onRetry={retryRun} retryBusy={busy} selectedResults={selectedResults} onToggleResult={(id) => setSelectedResults((old) => old.includes(id) ? old.filter((value) => value !== id) : [...old, id])} />)}</div>}
      </section>
    </div>
  );
}

function ModeButton({ mode, value, label, onClick }: { mode: Mode; value: Mode; label: string; onClick: (m: Mode) => void }) {
  return <button type="button" onClick={() => onClick(value)} className={`rounded-lg border px-4 py-3 text-left text-sm ${mode === value ? "border-brand bg-brand/10 text-brand" : "border-neutral-200 bg-white hover:border-brand"}`}>{label}</button>;
}

function RunCard({ run, onRetry, retryBusy, selectedResults, onToggleResult }: { run: Run; onRetry: (id: string) => void; retryBusy: boolean; selectedResults: string[]; onToggleResult: (id: string) => void }) {
  const canRetry = ["FAILED", "PARTIAL"].includes(run.status);
  return <div className="rounded-lg border border-neutral-200 p-4"><div className="mb-3 flex flex-wrap items-center gap-2"><span className="font-mono text-xs text-neutral-500">{run.id}</span><span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs">{run.mode}</span><span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs">{run.status}</span>{run.errorMessage && <span className="text-xs text-red-600">{run.errorMessage}</span>}{canRetry && <button className="btn btn-secondary text-xs" disabled={retryBusy} onClick={() => onRetry(run.id)}>Retry failed</button>}</div><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-neutral-500"><tr><th className="py-2 pr-2">Select</th><th className="py-2">Package</th><th className="py-2">Project/App</th><th className="py-2">Status</th><th className="py-2">Step</th><th className="py-2">Ad IDs</th></tr></thead><tbody>{run.results.map((r) => <tr key={r.id} className="border-t align-top"><td className="py-3 pr-2"><input type="checkbox" aria-label={`Select ${r.projectName}`} checked={selectedResults.includes(r.id)} onChange={() => onToggleResult(r.id)} /></td><td className="py-3 pr-4 font-mono text-xs">{r.packageName}</td><td className="py-3 pr-4">{r.projectName}<div className="font-mono text-xs text-neutral-400">{r.agcAppId || ""}</div></td><td className="py-3 pr-4">{r.status}{r.errorMessage && <div className="max-w-sm text-xs text-red-600">{r.errorMessage}</div>}</td><td className="py-3 pr-4 text-xs text-neutral-500">{r.step || "—"}</td><td className="min-w-[390px] py-3">{r.adUnitIds ? <AdIdGrid resultId={r.id} ids={r.adUnitIds} /> : "—"}</td></tr>)}</tbody></table></div></div>;
}

function AdIdGrid({ resultId, ids }: { resultId: string; ids: Record<string, string> }) {
  const [copiedType, setCopiedType] = useState<string | null>(null);
  const availableIds = AD_TYPES.filter((type) => ids[type]);

  async function copyId(type: string, id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedType(type);
      window.setTimeout(() => setCopiedType((current) => current === type ? null : current), 1600);
    } catch {
      setCopiedType(null);
    }
  }

  if (!availableIds.length) return <>—</>;

  return (
    <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-sm">
      <div className="grid grid-cols-[120px_minmax(160px,1fr)_88px] bg-neutral-100 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
        <span className="border-r border-neutral-200 px-3 py-2.5">Format</span>
        <span className="border-r border-neutral-200 px-3 py-2.5">Ad unit ID</span>
        <span className="px-3 py-2.5 text-center">Action</span>
      </div>
      {availableIds.map((type) => {
        const id = ids[type];
        const copied = copiedType === type;
        return (
          <div key={type} className="grid grid-cols-[120px_minmax(160px,1fr)_88px] items-stretch border-t border-neutral-200 even:bg-neutral-50/70">
            <span className="flex items-center border-r border-neutral-200 px-3 py-3 font-medium text-neutral-700">{type}</span>
            <code className="flex select-all items-center break-all border-r border-neutral-200 px-3 py-3 text-xs font-semibold text-neutral-900">{id}</code>
            <span className="flex items-center justify-center px-2 py-2">
              <button type="button" onClick={() => copyId(type, id)} aria-label={`Copy ${type} ad ID`} className={`w-full rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${copied ? "border-green-300 bg-green-50 text-green-700" : "border-neutral-300 bg-white text-neutral-700 hover:border-brand hover:text-brand"}`}>
                {copied ? "Copied!" : "Copy"}
              </button>
            </span>
          </div>
        );
      })}
      <span className="sr-only">Ad IDs for result {resultId}</span>
    </div>
  );
}
