"use client";

import { useEffect, useState } from "react";
import { Download, ImageIcon, LoaderCircle, Sparkles } from "lucide-react";

const ICON_STYLES = [
  ["3d-casual", "3D Casual", "Colorful, rounded, polished mobile-game render"],
  ["kids", "Kids", "Friendly, playful shapes and cheerful primary colors"],
  ["girly", "Girly", "Cute, glamorous pink and pastel styling with sparkle"],
  ["kawaii", "Kawaii", "Adorable Japanese-inspired characters and soft colors"],
  ["cartoon", "Cartoon", "Bold expressive illustrated mascot and clean outlines"],
  ["fantasy", "Fantasy", "Magical, epic, richly lit fantasy artwork"],
  ["sci-fi", "Sci-Fi", "Futuristic neon technology and cinematic lighting"],
  ["pixel-art", "Pixel Art", "Crisp retro game pixels with a modern composition"],
  ["minimal", "Minimal", "Simple premium symbol, restrained palette, lots of clarity"],
  ["realistic", "Realistic", "High-detail cinematic realism and dramatic focus"],
  ["clay", "Clay", "Handcrafted clay characters with soft studio lighting"],
  ["watercolor", "Watercolor", "Painterly, whimsical washes and textured edges"],
  ["action", "Action", "Dynamic movement, impact, energy, and bold contrast"],
  ["puzzle", "Puzzle", "Smart, satisfying colorful objects and visual logic"],
] as const;
type IconStyleId = (typeof ICON_STYLES)[number][0];

export function IconGameCreator() {
  const [gameName, setGameName] = useState("");
  const [style, setStyle] = useState<IconStyleId>("3d-casual");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => { if (imageUrl) URL.revokeObjectURL(imageUrl); }, [imageUrl]);

  async function generate(event: React.FormEvent) {
    event.preventDefault();
    const name = gameName.trim();
    setError(null);
    if (name.length < 2) { setError("Enter a game name with at least 2 characters."); return; }
    if (name.length > 80) { setError("Game name cannot exceed 80 characters."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/icon-creator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameName: name, style }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(data?.error || "Icon generation failed. Please try again.");
      }
      const blob = await response.blob();
      if (!blob.type.startsWith("image/")) throw new Error("The server returned an invalid image.");
      const nextUrl = URL.createObjectURL(blob);
      setImageUrl((previous) => { if (previous) URL.revokeObjectURL(previous); return nextUrl; });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Icon generation failed. Please try again.");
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

      <aside className="card h-fit lg:sticky lg:top-6">
        <h2 className="text-base font-semibold">Your icon</h2>
        <p className="mt-1 text-xs text-neutral-500">The downloaded PNG is always exactly 512 × 512 pixels.</p>
        <div className="mt-4 aspect-square overflow-hidden rounded-[22%] border border-neutral-200 bg-gradient-to-br from-neutral-100 to-neutral-200 shadow-inner">
          {imageUrl ? <img src={imageUrl} alt={`Generated icon for ${gameName.trim()}`} className="h-full w-full object-cover" /> : (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-neutral-400"><ImageIcon className="h-14 w-14" /><span className="text-sm">Your generated icon will appear here</span></div>
          )}
        </div>
        {imageUrl && <a href={imageUrl} download={`${safeFilename}-icon-512.png`} className="btn btn-secondary mt-4 w-full gap-2"><Download className="h-4 w-4" /> Download PNG</a>}
      </aside>
    </div>
  );
}
