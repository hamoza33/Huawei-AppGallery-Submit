"use client";

import { useEffect, useState } from "react";

interface StylePreset {
  id: string;
  name: string;
  description: string;
  prompt: string;
}

interface StyleView {
  presets: StylePreset[];
  selectedId: string;
  customPrompt: string;
  source: "database" | "environment" | "default";
}

export function ScreenshotStyleForm() {
  const [view, setView] = useState<StyleView | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/screenshot-style")
      .then(async (response) => {
        if (!response.ok) throw new Error("Failed to load screenshot style");
        return response.json() as Promise<StyleView>;
      })
      .then(setView)
      .catch((err: Error) => setError(err.message));
  }, []);

  async function save() {
    if (!view) return;
    setBusy(true);
    setStatus(null);
    setError(null);
    try {
      const response = await fetch("/api/screenshot-style", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedId: view.selectedId, customPrompt: view.customPrompt }),
      });
      const data = (await response.json().catch(() => ({}))) as StyleView & { error?: string };
      if (!response.ok) throw new Error(data.error || "Failed to save screenshot style");
      setView(data);
      setStatus("Saved. This style will be used for every new AI screenshot campaign.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!view) return <p className="text-sm text-neutral-500">Loading screenshot styles...</p>;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {view.presets.map((preset) => {
          const selected = view.selectedId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => setView((current) => current && ({ ...current, selectedId: preset.id }))}
              className={`rounded-lg border p-3 text-left transition ${selected ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500" : "border-neutral-200 hover:border-neutral-400"}`}
              aria-pressed={selected}
            >
              <span className="block text-sm font-semibold">{preset.name}</span>
              <span className="mt-1 block text-xs leading-5 text-neutral-600">{preset.description}</span>
            </button>
          );
        })}
      </div>

      <div>
        <label className="label" htmlFor="screenshot-custom-style">Custom style direction</label>
        <textarea
          id="screenshot-custom-style"
          className="input min-h-[120px]"
          maxLength={4000}
          value={view.customPrompt}
          onChange={(event) => setView({ ...view, customPrompt: event.target.value })}
          placeholder="Example: Use a neon purple and cyan palette, playful rounded UI, and dramatic rim lighting. Keep all screens family-friendly."
        />
        <div className="mt-1 flex justify-between gap-4 text-xs text-neutral-500">
          <span>
            Added to the selected preset for every campaign. Select Custom style to use this text alone.
          </span>
          <span className="shrink-0">{view.customPrompt.length}/4000</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy} onClick={save}>
          {busy ? "Saving..." : "Save default screenshot style"}
        </button>
        <span className="text-xs text-neutral-500">Currently resolved from {view.source}.</span>
        {status && <span className="text-sm text-green-600">{status}</span>}
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
    </div>
  );
}
