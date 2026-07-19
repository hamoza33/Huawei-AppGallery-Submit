"use client";
import { useEffect, useState } from "react";
import { Bug, LoaderCircle, Upload } from "lucide-react";

type Run = { id:string; source:string; sourceUrl:string|null; filename:string; apkSize:string; packageName:string|null; status:string; step:string|null; candidateIds:string[]; logExcerpt:string|null; errorMessage:string|null; createdAt:string; finishedAt:string|null };
const active = new Set(["QUEUED","RUNNING"]);

export function DebuggerForm() {
  const [url,setUrl]=useState(""); const [file,setFile]=useState<File|null>(null); const [runs,setRuns]=useState<Run[]>([]); const [busy,setBusy]=useState(false); const [error,setError]=useState<string|null>(null);
  async function refresh(){ const r=await fetch("/api/debugger"); if(r.ok)setRuns(((await r.json()) as {runs:Run[]}).runs); }
  useEffect(()=>{void refresh()},[]);
  useEffect(()=>{if(!runs.some(r=>active.has(r.status)))return;const t=setInterval(()=>void refresh(),3000);return()=>clearInterval(t)},[runs]);
  async function submit(e:React.FormEvent){e.preventDefault();setError(null);if(Boolean(file)===Boolean(url.trim())){setError("Choose one APK or enter one AppGallery link.");return}setBusy(true);try{const fd=new FormData();fd.set("requestId",crypto.randomUUID());if(file)fd.set("apk",file);else fd.set("url",url.trim());const r=await fetch("/api/debugger",{method:"POST",body:fd});const j=await r.json();if(!r.ok)throw Error(j.error||"Could not start debugger");setRuns(p=>[j.run,...p.filter(x=>x.id!==j.run.id)]);}catch(e){setError(e instanceof Error?e.message:"Could not start debugger")}finally{setBusy(false)}}
  return <div className="space-y-6">
    <form onSubmit={submit} className="card space-y-5">
      <div><label className="label">Upload APK</label><input type="file" accept=".apk,application/vnd.android.package-archive" className="input" onChange={e=>{setFile(e.target.files?.[0]??null);if(e.target.files?.[0])setUrl("")}} disabled={busy}/></div>
      <div className="text-center text-xs font-medium uppercase text-neutral-400">or</div>
      <div><label className="label">Huawei AppGallery link</label><input className="input font-mono text-xs" value={url} onChange={e=>{setUrl(e.target.value);if(e.target.value)setFile(null)}} placeholder="https://appgallery.huawei.com/app/C106108165" disabled={busy}/></div>
      <p className="text-xs text-neutral-500">The debugger installs the APK in VMOS, launches it, waits 20 seconds, interacts for at least one minute, scans runtime logs and APK content, then reports exact quoted matches for <code>&quot;[a-z][0-9][a-z0-9]{`{8}`}&quot;</code>. The literal surrounding double quotation marks are required. Matches are candidates and may include unrelated identifiers.</p>
      {error&&<div className="rounded border border-red-200 bg-red-50 p-2 text-sm text-red-800">{error}</div>}
      <button className="btn btn-primary gap-2" disabled={busy}>{busy?<LoaderCircle className="h-4 w-4 animate-spin"/>:<Bug className="h-4 w-4"/>}{busy?"Uploading/downloading…":"Start VMOS debugger"}</button>
    </form>
    <section className="card"><h2 className="mb-4 text-lg font-semibold">Debugger history</h2><div className="space-y-3">{runs.map(run=><article key={run.id} className="rounded border p-3"><div className="flex flex-wrap justify-between gap-2"><div><div className="font-medium">{run.filename}</div><div className="text-xs text-neutral-500">{run.packageName??run.source} · {new Date(run.createdAt).toLocaleString()}</div></div><span className="rounded-full bg-neutral-100 px-2 py-1 text-xs">{run.status}{run.step?` · ${run.step}`:""}</span></div>{run.errorMessage&&<div className="mt-2 text-sm text-red-700">{run.errorMessage}</div>}<div className="mt-3"><div className="text-xs font-semibold uppercase text-neutral-500">Candidate ad unit IDs ({run.candidateIds.length})</div>{run.candidateIds.length?<div className="mt-2 flex flex-wrap gap-1">{run.candidateIds.map(id=><code key={id} className="rounded bg-neutral-100 px-2 py-1 text-xs">{id}</code>)}</div>:<p className="mt-1 text-sm text-neutral-400">{active.has(run.status)?"Scanning has not completed yet.":"No regex matches found."}</p>}</div>{run.logExcerpt&&<details className="mt-3"><summary className="cursor-pointer text-xs font-medium">Relevant runtime logs</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-neutral-950 p-3 text-xs text-neutral-100">{run.logExcerpt}</pre></details>}</article>)}{!runs.length&&<p className="text-sm text-neutral-400">No debug runs yet.</p>}</div></section>
  </div>
}
