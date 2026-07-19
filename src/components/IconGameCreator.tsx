"use client";

import { useEffect, useState } from "react";
import { Download, ImageIcon, LoaderCircle, Sparkles, X } from "lucide-react";

const ICON_STYLES = [
  ["3d-casual", "3D Casual", "Colorful, rounded, polished mobile-game render with a prominent mascot or hero character"],
  ["kids", "Kids", "Friendly, playful shapes and cheerful primary colors with a visible character mascot"],
  ["girly", "Girly", "Cute, glamorous pink and pastel styling with a clearly visible girl or feminine character"],
  ["kawaii", "Kawaii", "Adorable Japanese-inspired characters and soft colors with an unmistakable mascot"],
  ["cartoon", "Cartoon", "Bold expressive illustrated mascot character and clean outlines"],
  ["fantasy", "Fantasy", "Magical, epic, richly lit fantasy artwork centered on a character hero"],
  ["sci-fi", "Sci-Fi", "Futuristic neon technology with a striking central character or pilot"],
  ["pixel-art", "Pixel Art", "Crisp retro game pixels with a clear character sprite in the composition"],
  ["minimal", "Minimal", "Simple premium symbol with a distinct mascot silhouette and restrained palette"],
  ["realistic", "Realistic", "High-detail cinematic realism focused on one memorable character"],
  ["clay", "Clay", "Handcrafted clay characters with soft studio lighting and a featured mascot"],
  ["watercolor", "Watercolor", "Painterly, whimsical washes with a prominent character subject"],
  ["action", "Action", "Dynamic movement, impact, energy, and bold contrast with a hero character"],
  ["puzzle", "Puzzle", "Smart, satisfying colorful objects and a clear character guide or mascot"],
] as const;

type IconStyleId = (typeof ICON_STYLES)[number][0];

interface IconRecord {
  id: string;
  gameName: string;
  style: string;
  fileSize: number;
  width: number;
  height: number;
  createdAt: string;
  imageUrl: string;
  downloadUrl: string;
}

export function IconGameCreator() {
  const [gameName, setGameName] = useState("");
  const [style, setStyle] = useState<IconStyleId>("3d-casual");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<IconRecord[]>([]);
  const [selectedIcon, setSelectedIcon] = useState<IconRecord | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/icon-creator");
        const data = (await res.json()) as { icons?: IconRecord[] };
        setHistory(data.icons ?? []);
      } catch {
        /* ignore */
      }
    })();
  }, []);

  useEffect(() => () => { if (imageUrl) URL.revokeObjectURL(imageUrl); }, [imageUrl]);

  async function generate(event: React.FormEvent) {
    event.preventDefault();
    const name = gameName.trim();
    setError(null);
    if (name.length < 2) { setError("Enter a game name with at least 2 characters."); return; }
    if (name.length > 80) { setError("Game name cannot exceed 80 characters."); return; }
    const requestId = crypto.randomUUID();
    setBusy(true);
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 5 * 60 * 1000);
      const response = await fetch("/api/icon-creator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameName: name, style, requestId }),
        signal: controller.signal,
      }).finally(() => window.clearTimeout(timeout));
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(data?.error || "Icon generation failed. Please try again.");
      }
      const data = await response.json() as { icon: IconRecord };
      const nextUrl = data.icon.imageUrl;
      setImageUrl((previous) => { if (previous) URL.revokeObjectURL(previous); return nextUrl; });
      setDownloadUrl(data.icon.downloadUrl);
      setHistory((prev) => [data.icon, ...prev.filter((icon) => icon.id !== data.icon.id)].slice(0, 100));
    } catch (cause) {
      const message = cause instanceof DOMException && cause.name === "AbortError"
        ? "Generation is taking longer than five minutes. Refresh the history before trying again; the request may still finish on the server."
        : cause instanceof TypeError
          ? "The connection ended while the icon was being generated. Refresh the history before clicking Generate again."
          : cause instanceof Error ? cause.message : "Icon generation failed. Please try again.";
      setError(message);
    } finally { setBusy(false); }
  }

  const safeFilename = (gameName.trim() || "game").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "game";

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
      <form onSubmit={generate} className="card space-y-6">
        <div>
          <label htmlFor="game-name" className="label">Game name</label>
          <input id="game-name" className="input" value={gameName} onChange={(event) => setGameName(event.target.value)} maxLength={80} placeholder="e.g. Princess Makeup Salon" autoComplete="off" disabled={busy} />
          <div className="mt-1 flex justify-between text-xs text-neutral-500"><span>Used as creative direction for the icon.</span><span>{gameName.length}/80</span></div>
        </div>

        <fieldset disabled={busy}>
          <legend className="label mb-3">Choose a style</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {ICON_STYLES.map(([id, label, description]) => (
              <label key={id} className={`cursor-pointer rounded-lg border p-3 transition ${style === id ? "border-brand bg-blue-50 ring-1 ring-brand" : "border-neutral-200 hover:border-neutral-400"}`}>
                <input className="sr-only" type="radio" name="style" value={id} checked={style === id} onChange={() => setStyle(id)} />
                <span className="block text-sm font-semibold">{label}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-neutral-500">{description}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {error && <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}
        <button type="submit" disabled={busy} className="btn btn-primary w-full gap-2 disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? <><LoaderCircle className="h-4 w-4 animate-spin" /> Creating your icon…</> : <><Sparkles className="h-4 w-4" /> Generate 512 × 512 icon</>}
        </button>
      </form>

      <aside className="card h-fit self-start lg:sticky lg:top-0">
        <h2 className="text-base font-semibold">Your icon</h2>
        <p className="mt-1 text-xs text-neutral-500">The downloaded PNG is always exactly 512 × 512 pixels.</p>
        <div className="mt-4 aspect-square overflow-hidden rounded-[22%] border border-neutral-200 bg-gradient-to-br from-neutral-100 to-neutral-200 shadow-inner">
          {imageUrl ? <img src={imageUrl} alt={`Generated icon for ${gameName.trim()}`} className="h-full w-full object-cover" /> : (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-neutral-400"><ImageIcon className="h-14 w-14" /><span className="text-sm">Your generated icon will appear here</span></div>
          )}
        </div>
        {downloadUrl && <a href={downloadUrl} download={`${safeFilename}-icon-512.png`} className="btn btn-secondary mt-4 w-full gap-2"><Download className="h-4 w-4" /> Download PNG</a>}
      </aside>

      <div className="card lg:col-span-2">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Icon history</h2>
          <span className="text-xs text-neutral-500">{history.length} saved icons</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {history.map((icon) => (
            <div key={icon.id} className="rounded-lg border border-neutral-200 p-3 hover:border-brand hover:bg-neutral-50">
              <button type="button" onClick={() => {
                setImageUrl(icon.imageUrl);
                setDownloadUrl(icon.downloadUrl);
                setSelectedIcon(icon);
              }} className="block w-full text-left" aria-label={`Show ${icon.gameName} in Your icon preview`}>
                <img src={icon.imageUrl} alt={icon.gameName} className="aspect-square w-full rounded-2xl object-cover" />
                <div className="mt-2 min-w-0">
                  <div className="truncate text-sm font-medium">{icon.gameName}</div>
                  <div className="text-xs text-neutral-500">{icon.style}</div>
                  <div className="text-xs text-neutral-400">{new Date(icon.createdAt).toLocaleString()}</div>
                </div>
              </button>
              <a href={icon.downloadUrl} download className="btn btn-secondary mt-3 w-full gap-2"><Download className="h-4 w-4" /> Download PNG</a>
            </div>
          ))}
          {history.length === 0 && <p className="text-sm text-neutral-400">No icons generated yet.</p>}
        </div>
      </div>

      {selectedIcon && (
        <div role="dialog" aria-modal="true" aria-label={`${selectedIcon.gameName} icon preview`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={() => setSelectedIcon(null)}>
          <div className="relative w-full max-w-2xl rounded-xl bg-white p-4 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <button type="button" onClick={() => setSelectedIcon(null)} className="absolute right-3 top-3 z-10 rounded-full bg-black/60 p-2 text-white hover:bg-black" aria-label="Close preview"><X className="h-5 w-5" /></button>
            <img src={selectedIcon.imageUrl} alt={selectedIcon.gameName} className="mx-auto max-h-[72vh] w-auto max-w-full rounded-3xl object-contain" />
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div><div className="font-semibold">{selectedIcon.gameName}</div><div className="text-sm text-neutral-500">{selectedIcon.style} · {selectedIcon.width} × {selectedIcon.height}</div></div>
              <a href={selectedIcon.downloadUrl} download className="btn btn-primary gap-2"><Download className="h-4 w-4" /> Download PNG</a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
