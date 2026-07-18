"use client";
import { useEffect, useState } from "react";

type PromptKind = "description" | "shortDescription" | "screenshots" | "iconCreator";
interface KeyState { fromDb: boolean; fromEnv: boolean }
interface SettingsView {
  textProvider: "duckcoding";
  textModel: string;
  imageProvider: "duckcoding";
  imageModel: string;
  keyState: { text: KeyState; image: KeyState };
  prompts: Record<PromptKind, string>;
  promptDefaults: Record<PromptKind, string>;
  promptCustom: Record<PromptKind, boolean>;
  promptPlaceholders: Record<PromptKind, string[]>;
}

const PROMPT_META: Array<{ kind: PromptKind; label: string; help: string; rows: number }> = [
  { kind: "description", label: "Full description prompt", help: "Controls the 4,500–5,500 character Huawei AppGallery description, leaving translation headroom below Huawei's 8,000-character maximum.", rows: 10 },
  { kind: "shortDescription", label: "Short description prompt", help: "Controls the store summary. The generated result is still validated at 80 characters maximum.", rows: 6 },
  { kind: "screenshots", label: "Screenshots prompt", help: "Used for each of the four images. The first image anchors character identity; later images preserve that face while changing concept, activity, outfit, pose, background, and composition.", rows: 10 },
  { kind: "iconCreator", label: "Icon Game Creator base prompt", help: "Persistent base instructions for every 512 × 512 game icon. The selected style is inserted through {style}.", rows: 9 },
];

export function AiSettingsForm() {
  const [view, setView] = useState<SettingsView | null>(null);
  const [textModel, setTextModel] = useState("gpt-5.6-sol-high");
  const [imageModel, setImageModel] = useState("gpt-image-2");
  const [textKey, setTextKey] = useState("");
  const [imageKey, setImageKey] = useState("");
  const [prompts, setPrompts] = useState<Record<PromptKind, string>>({ description: "", shortDescription: "", screenshots: "", iconCreator: "" });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function apply(v: SettingsView) {
    setView(v); setTextModel(v.textModel); setImageModel(v.imageModel); setPrompts(v.prompts);
  }

  useEffect(() => {
    fetch("/api/settings").then(async (r) => {
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    }).then(apply).catch(() => setError("Failed to load settings"));
  }, []);

  async function post(body: object, ok: string) {
    setBusy(true); setError(null); setStatus(null);
    try {
      const res = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to save settings");
      apply(data); setTextKey(""); setImageKey(""); setStatus(ok);
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to save settings"); }
    finally { setBusy(false); }
  }

  async function save() {
    const keys: { text?: string; image?: string } = {};
    if (textKey.trim()) keys.text = textKey.trim();
    if (imageKey.trim()) keys.image = imageKey.trim();
    await post({ textModel, imageModel, keys, prompts }, "Models, keys, and prompt templates saved.");
  }

  async function resetPrompt(kind: PromptKind) {
    if (!view) return;
    await post({ resetPrompts: [kind] }, `${PROMPT_META.find((p) => p.kind === kind)?.label} reset to default.`);
  }

  if (!view) return <p className="text-sm text-neutral-500">Loading AI settings…</p>;

  const keyInput = (kind: "text" | "image", value: string, setValue: (v: string) => void) => {
    const state = view.keyState[kind];
    const configured = state.fromDb || state.fromEnv;
    return (
      <div className="space-y-2">
        <label className="label">DuckCoding {kind} API key</label>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input min-w-[220px] flex-1" type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder={configured ? state.fromDb ? "•••••••• (saved — type to replace)" : "set via environment — type to override" : "sk-…"} />
          <span className={`text-xs ${configured ? "text-green-600" : "text-neutral-400"}`}>{state.fromDb ? "saved" : state.fromEnv ? "env" : "not set"}</span>
          {state.fromDb && <button type="button" disabled={busy} className="btn btn-secondary text-xs" onClick={() => post({ keys: { [kind]: "__CLEAR__" } }, `Cleared DuckCoding ${kind} key.`)}>Clear</button>}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-7">
      <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
        AI provider: <strong>DuckCoding</strong> · OpenAI-compatible endpoint <code>api.duckcoding.ai/v1</code>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div><label className="label">Text model</label><input className="input" value={textModel} onChange={(e) => setTextModel(e.target.value)} /><p className="mt-1 text-xs text-neutral-500">Default: gpt-5.6-sol-high.</p></div>
        <div><label className="label">Screenshot model</label><input className="input" value={imageModel} onChange={(e) => setImageModel(e.target.value)} /><p className="mt-1 text-xs text-neutral-500">Default: gpt-image-2.</p></div>
      </div>
      {keyInput("text", textKey, setTextKey)}
      {keyInput("image", imageKey, setImageKey)}
      <p className="text-xs text-neutral-500">Keys are stored server-side and never returned to the browser.</p>

      <div className="border-t border-neutral-200 pt-6">
        <h3 className="text-base font-semibold">Generation prompt templates</h3>
        <p className="mt-1 text-sm text-neutral-500">View and edit the prompts used for uploads and icon creation. Keep <code>{"{appName}"}</code> in every template; it is replaced automatically with the app/game name.</p>
        <div className="mt-5 space-y-6">
          {PROMPT_META.map(({ kind, label, help, rows }) => (
            <div key={kind} className="rounded-md border border-neutral-200 p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div><label className="font-medium">{label}</label><p className="text-xs text-neutral-500">{help}</p></div>
                <button type="button" disabled={busy} className="btn btn-secondary text-xs" onClick={() => resetPrompt(kind)}>Reset to default</button>
              </div>
              <textarea className="input min-h-[130px] font-mono text-xs leading-relaxed" rows={rows} value={prompts[kind]} onChange={(e) => setPrompts((old) => ({ ...old, [kind]: e.target.value }))} />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
                <span>Available placeholders: {view.promptPlaceholders[kind].map((p) => <code key={p} className="me-2">{p}</code>)}</span>
                <span>{prompts[kind].length.toLocaleString()} characters · {view.promptCustom[kind] ? "custom saved version" : "default version"}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {error && <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}
      {status && <p className="text-sm text-green-600">{status}</p>}
      <button disabled={busy} onClick={save} className="btn btn-primary disabled:opacity-50">{busy ? "Saving…" : "Save AI settings and prompts"}</button>
    </div>
  );
}
