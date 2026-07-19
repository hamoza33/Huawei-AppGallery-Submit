"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

interface Sdk { name: string; category: string; evidence: string; }
interface AnalyzeResult {
  id: string;
  source: string;
  sourceUrl: string | null;
  appStoreId: string | null;
  filename: string;
  apkSize: string | null;
  apkDeletedAt: string | null;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  apk: {
    packageName: string | null;
    versionName: string | null;
    versionCode: number | null;
    minSdkVersion: number | null;
    targetSdkVersion: number | null;
    label: string | null;
    permissions: string[];
  };
  sdks: Sdk[];
  fileCount: number | null;
  dexCount: number | null;
  nativeAbis: string[];
  totalUncompressed: number | null;
}

function mb(size: string | null): string {
  if (!size) return "—";
  return `${(Number(size) / 1024 / 1024).toFixed(1)} MB`;
}

export default function AnalyzePage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [tab, setTab] = useState<"upload" | "link">("upload");
  const [url, setUrl] = useState("");
  const [sdkFilter, setSdkFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [history, setHistory] = useState<AnalyzeResult[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/analyze");
        const data = (await res.json()) as { analyses?: AnalyzeResult[] };
        setHistory(data.analyses ?? []);
      } catch {
        /* ignore */
      }
    })();
  }, []);

  async function handleFile(file: File) {
    setError(null);
    setResult(null);
    setBusy(true);
    setProgress(0);
    const form = new FormData();
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/analyze");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      setBusy(false);
      if (xhr.status >= 200 && xhr.status < 300) {
        const data = JSON.parse(xhr.responseText) as AnalyzeResult;
        setResult(data);
        setHistory((prev) => [data, ...prev.filter((item) => item.id !== data.id)].slice(0, 100));
      } else {
        try {
          setError(JSON.parse(xhr.responseText).error ?? xhr.responseText);
        } catch {
          setError(xhr.responseText || "Analysis failed");
        }
      }
    };
    xhr.onerror = () => {
      setBusy(false);
      setError("Network error");
    };
    xhr.send(form);
  }

  async function analyzeLink() {
    const urls = url.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    setError(null);
    setResult(null);
    if (urls.length === 0) {
      setError("Paste at least one Huawei AppGallery public link.");
      return;
    }
    if (urls.length > 20) {
      setError("Analyze up to 20 links at once.");
      return;
    }
    setBusy(true);
    setProgress(30);
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(urls.length === 1 ? { url: urls[0] } : { urls }),
      });
      const data = (await res.json()) as AnalyzeResult & { error?: string; results?: Array<{ url: string; analysis?: AnalyzeResult; error?: string }> };
      if (!res.ok) throw new Error(data.error || "Analysis failed");
      if (data.results) {
        const completed = data.results.flatMap((item) => item.analysis ? [item.analysis] : []);
        const failed = data.results.filter((item) => item.error);
        if (completed[0]) setResult(completed[0]);
        setHistory((prev) => [...completed, ...prev.filter((item) => !completed.some((done) => done.id === item.id))].slice(0, 100));
        if (failed.length) setError(`${failed.length} of ${data.results.length} links failed: ${failed.map((item) => `${item.url}: ${item.error}`).join(" | ")}`);
      } else {
        setResult(data);
        setHistory((prev) => [data, ...prev.filter((item) => item.id !== data.id)].slice(0, 100));
      }
      setUrl("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setBusy(false);
      setProgress(0);
    }
  }

  const sdkOptions = useMemo(() => [...new Set(history.flatMap((item) => item.sdks.map((sdk) => sdk.name)))].sort(), [history]);
  const filteredHistory = useMemo(() => sdkFilter ? history.filter((item) => item.sdks.some((sdk) => sdk.name === sdkFilter)) : history, [history, sdkFilter]);
  const deletedCount = useMemo(() => history.filter((item) => item.apkDeletedAt).length, [history]);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm text-brand hover:underline">← Dashboard</Link>
        <h1 className="mt-2 text-2xl font-bold">APK SDK Analyzer</h1>
        <p className="text-sm text-neutral-500">
          Upload an APK or paste a Huawei AppGallery public link. We fetch securely on the VPS,
          analyze the binary, and keep a shared history for both sources on this page.
        </p>
      </div>

      <div className="card space-y-4">
        <div className="flex gap-2 text-sm">
          <button className={`rounded-full px-3 py-1.5 ${tab === "upload" ? "bg-brand text-white" : "bg-neutral-100"}`} onClick={() => setTab("upload")}>Upload APK</button>
          <button className={`rounded-full px-3 py-1.5 ${tab === "link" ? "bg-brand text-white" : "bg-neutral-100"}`} onClick={() => setTab("link")}>Huawei public link</button>
        </div>
        {tab === "upload" ? (
          <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) handleFile(f); }} onClick={() => inputRef.current?.click()} className="cursor-pointer rounded-lg border-2 border-dashed border-neutral-300 bg-neutral-50 p-10 text-center transition-colors hover:border-brand hover:bg-neutral-100">
            <input ref={inputRef} type="file" accept=".apk,application/vnd.android.package-archive" className="hidden" onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])} />
            <p className="text-neutral-600">Drop an <code>.apk</code> here or click to choose</p>
          </div>
        ) : (
          <div className="space-y-3">
            <textarea className="textarea min-h-32 font-mono text-xs" placeholder={"https://appgallery.huawei.com/app/C115313535\nhttps://appgallery.huawei.com/app/C106108165"} value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-50" disabled={busy} onClick={analyzeLink}>{busy ? "Fetching & analyzing…" : "Fetch & analyze link(s)"}</button>
            <p className="text-xs text-neutral-500">Paste one link per line, up to 20. Only public Huawei hosts are allowed.</p>
          </div>
        )}
      </div>

      {busy && (
        <div>
          <div className="h-2 rounded-full bg-neutral-100"><div className="h-2 rounded-full bg-brand" style={{ width: `${progress}%` }} /></div>
          <p className="mt-1 text-xs text-neutral-500">{progress < 100 ? `Processing… ${progress}%` : "Analyzing APK…"}</p>
        </div>
      )}

      {error && <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}

      {result && <AnalysisCard result={result} />}

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">History</h2>
          <div className="flex items-center gap-2">
            <select className="input w-auto py-1 text-xs" value={sdkFilter} onChange={(e) => setSdkFilter(e.target.value)}>
              <option value="">All detected SDKs</option>
              {sdkOptions.map((sdk) => <option key={sdk} value={sdk}>{sdk}</option>)}
            </select>
            <span className="text-xs text-neutral-500">{filteredHistory.length}/{history.length} analyses, {deletedCount} deleted binaries</span>
          </div>
        </div>
        <div className="space-y-3">
          {filteredHistory.map((item) => <HistoryCard key={item.id} item={item} onSelect={() => setResult(item)} />)}
          {filteredHistory.length === 0 && <p className="text-sm text-neutral-400">No analyses match this SDK filter.</p>}
        </div>
      </div>
    </div>
  );
}

function AnalysisCard({ result }: { result: AnalyzeResult }) {
  const sdkGroups = result.sdks.reduce<Record<string, Sdk[]>>((acc, sdk) => ((acc[sdk.category] ??= []).push(sdk), acc), {});
  return <div className="space-y-6">
    <div className="card"><h2 className="mb-3 text-lg font-semibold">{result.apk.label ?? result.filename}</h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <Info label="Source" value={result.source === "appgallery" ? "Huawei link" : "APK upload"} />
        <Info label="Package" value={result.apk.packageName ?? "—"} />
        <Info label="Version" value={result.apk.versionName && result.apk.versionCode ? `${result.apk.versionName} (${result.apk.versionCode})` : result.apk.versionName ?? "—"} />
        <Info label="Min / Target SDK" value={`${result.apk.minSdkVersion ?? "?"} / ${result.apk.targetSdkVersion ?? "?"}`} />
        <Info label="Native ABIs" value={result.nativeAbis.join(", ") || "none"} />
        <Info label="Files / DEX" value={`${result.fileCount ?? "?"} / ${result.dexCount ?? "?"}`} />
        <Info label="Uncompressed" value={result.totalUncompressed != null ? `${(result.totalUncompressed / 1024 / 1024).toFixed(1)} MB` : "—"} />
        <Info label="APK size" value={mb(result.apkSize)} />
      </dl>
      {result.apkDeletedAt && <p className="mt-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">Stored APK deleted from disk on {new Date(result.apkDeletedAt).toLocaleString()}. Metadata remains in history.</p>}
      {result.errorMessage && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-800">{result.errorMessage}</p>}
    </div>
    <div className="card"><h2 className="mb-3 text-lg font-semibold">Detected SDKs <span className="text-neutral-400">({result.sdks.length})</span></h2>{result.sdks.length === 0 ? <p className="text-sm text-neutral-500">No known SDK signatures matched.</p> : Object.entries(sdkGroups).map(([cat, list]) => <div key={cat} className="mb-3"><div className="text-xs font-medium text-neutral-600">{cat}</div><div className="flex flex-wrap gap-1.5">{list.map((sdk) => <span key={sdk.name} title={sdk.evidence} className="rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700">{sdk.name}</span>)}</div></div>)}</div>
    <div className="card"><h2 className="mb-3 text-lg font-semibold">Permissions <span className="text-neutral-400">({result.apk.permissions.length})</span></h2><div className="flex flex-wrap gap-2">{result.apk.permissions.map((p) => <span key={p} className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-xs">{p.replace("android.permission.", "")}</span>)}</div></div>
  </div>;
}

function HistoryCard({ item, onSelect }: { item: AnalyzeResult; onSelect: () => void }) {
  return <button onClick={onSelect} className="w-full rounded-lg border border-neutral-200 p-3 text-left hover:border-brand hover:bg-neutral-50">
    <div className="flex items-start justify-between gap-3">
      <div>
        <div className="text-sm font-medium">{item.apk.label ?? item.filename}</div>
        <div className="text-xs text-neutral-500">{item.source === "appgallery" ? "Huawei link" : "APK upload"} · {item.apk.packageName ?? item.appStoreId ?? "unknown"}</div>
      </div>
      <div className="text-right text-xs text-neutral-500">{new Date(item.createdAt).toLocaleString()}<br />{item.apkDeletedAt ? "APK deleted" : item.status}</div>
    </div>
  </button>;
}

function Info({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs uppercase tracking-wide text-neutral-400">{label}</dt><dd className="break-words font-medium">{value}</dd></div>;
}
