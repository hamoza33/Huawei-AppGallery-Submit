"use client";
import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_LOCALE, TARGET_LOCALES } from "@/lib/locales";

interface AppOption {
  id: string;
  displayName: string;
  packageName: string;
}

const SCREENSHOT_SOURCES: Array<{ value: string; label: string; hint: string }> = [
  { value: "vmos", label: "VMOS emulator (real device)", hint: "Installs the APK on a cloud Android device and captures real screens from different stages." },
  { value: "ai_openai", label: "AI · DuckCoding (gpt-image-2)", hint: "Generates exactly four distinct ASO concepts while preserving the same main character identity from the first frame." },
  { value: "template", label: "Template (icon + tagline)", hint: "Fast deterministic mockups using the app icon and generated taglines." },
];

const LOCALE_STORAGE_KEY = "huawei.metadataLocales";

const CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB per chunk
const MAX_CONCURRENT_CHUNKS = 3;
const MAX_CONCURRENT_FILES = 2;
const MAX_FILE_SIZE = 500 * 1024 * 1024;

type UploadItem = {
  key: string;
  file: File;
  phase: "queued" | "uploading" | "assembling" | "completed" | "failed";
  progress: number;
  uploadId?: string;
  error?: string;
};

type UploadOptions = {
  huaweiAppId?: string;
  screenshotSource: string;
  metadataLocales: string[];
  metadataPrompt?: string;
  screenshotPrompt?: string;
};

export function UploadDropzone({ apps }: { apps: AppOption[] }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadQueueRef = useRef<Array<{ item: UploadItem; options: UploadOptions }>>([]);
  const activeUploadsRef = useRef(0);
  const [selectedAppId, setSelectedAppId] = useState("");
  const [screenshotSource, setScreenshotSource] = useState("ai_openai");
  const [metadataPrompt, setMetadataPrompt] = useState("");
  const [screenshotPrompt, setScreenshotPrompt] = useState("");
  const [metadataLocales, setMetadataLocales] = useState<string[]>(TARGET_LOCALES.map((locale) => locale.bcp47));
  const [localeSearch, setLocaleSearch] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LOCALE_STORAGE_KEY) || "null");
      if (Array.isArray(saved)) {
        const allowed = new Set(TARGET_LOCALES.map((locale) => locale.bcp47));
        const valid = saved.filter((value): value is string => typeof value === "string" && allowed.has(value as typeof TARGET_LOCALES[number]["bcp47"]));
        setMetadataLocales(Array.from(new Set([DEFAULT_LOCALE, ...valid])));
      }
    } catch { /* ignore invalid browser storage */ }
  }, []);

  useEffect(() => {
    localStorage.setItem(LOCALE_STORAGE_KEY, JSON.stringify(metadataLocales));
  }, [metadataLocales]);

  function updateUpload(key: string, patch: Partial<UploadItem>) {
    setUploads((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
  }

  async function uploadFile(item: UploadItem, options: UploadOptions): Promise<void> {
    const { file, key } = item;
    updateUpload(key, { phase: "uploading", progress: 0, error: undefined });
    try {
      const id = file.size < CHUNK_SIZE * 2
        ? await uploadSimple(file, options, (progress) => updateUpload(key, { progress }))
        : await uploadChunked(file, options, (progress, assembling) => updateUpload(key, {
            progress,
            phase: assembling ? "assembling" : "uploading",
          }));
      updateUpload(key, { phase: "completed", progress: 100, uploadId: id });
      router.refresh();
    } catch (err) {
      updateUpload(key, {
        phase: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function pumpUploadQueue() {
    while (activeUploadsRef.current < MAX_CONCURRENT_FILES) {
      const task = uploadQueueRef.current.shift();
      if (!task) return;
      activeUploadsRef.current += 1;
      void uploadFile(task.item, task.options).finally(() => {
        activeUploadsRef.current -= 1;
        pumpUploadQueue();
      });
    }
  }

  function enqueueFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (!files.length) return;

    const now = Date.now();
    const items: UploadItem[] = files.map((file, index) => ({
      key: `${now}-${index}-${file.name}-${file.size}`,
      file,
      phase: "queued",
      progress: 0,
      error: !file.name.toLowerCase().endsWith(".apk")
        ? "Only .apk files are accepted"
        : file.size > MAX_FILE_SIZE
          ? "File exceeds the 500 MB limit"
          : undefined,
    }));
    items.forEach((item) => {
      if (item.error) item.phase = "failed";
    });
    setUploads((current) => [...items, ...current]);

    // Snapshot form options once for the whole batch, so edits made while it
    // uploads cannot give different files accidental settings.
    const options: UploadOptions = {
      huaweiAppId: selectedAppId || undefined,
      screenshotSource,
      metadataLocales: [...metadataLocales],
      metadataPrompt: metadataPrompt.trim() || undefined,
      screenshotPrompt: screenshotPrompt.trim() || undefined,
    };
    const validItems = items.filter((item) => item.phase === "queued");
    uploadQueueRef.current.push(...validItems.map((item) => ({ item, options })));
    pumpUploadQueue();
  }

  async function uploadChunked(
    file: File,
    options: UploadOptions,
    onProgress: (progress: number, assembling?: boolean) => void,
  ): Promise<string> {
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const initRes = await fetch("/api/uploads/chunked", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, totalSize: file.size, totalChunks, ...options }),
    });
    if (!initRes.ok) throw new Error(`Initialization failed: ${await initRes.text()}`);
    const { sessionId } = await initRes.json() as { sessionId: string };

    const chunksDone = new Array<boolean>(totalChunks).fill(false);
    let nextChunk = 0;
    const uploadChunk = async (index: number) => {
      const form = new FormData();
      form.append("chunk", file.slice(index * CHUNK_SIZE, Math.min((index + 1) * CHUNK_SIZE, file.size)), `chunk_${index}`);
      form.append("index", String(index));
      for (let attempt = 1; attempt <= 3; attempt++) {
        const res = await fetch(`/api/uploads/chunked/${sessionId}`, { method: "POST", body: form });
        if (res.ok) {
          chunksDone[index] = true;
          onProgress(Math.round((chunksDone.filter(Boolean).length / totalChunks) * 95));
          return;
        }
        if (attempt === 3) throw new Error(`Chunk ${index + 1} failed: ${await res.text()}`);
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    };
    await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_CHUNKS, totalChunks) }, async () => {
      while (true) {
        const index = nextChunk++;
        if (index >= totalChunks) return;
        await uploadChunk(index);
      }
    }));

    onProgress(97, true);
    const completeRes = await fetch(`/api/uploads/chunked/${sessionId}/complete`, { method: "POST" });
    if (!completeRes.ok) throw new Error(`Assembly failed: ${await completeRes.text()}`);
    const { id } = await completeRes.json() as { id: string };
    return id;
  }

  function uploadSimple(file: File, options: UploadOptions, onProgress: (progress: number) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append("file", file);
      if (options.huaweiAppId) form.append("huaweiAppId", options.huaweiAppId);
      form.append("screenshotSource", options.screenshotSource);
      options.metadataLocales.forEach((locale) => form.append("metadataLocales", locale));
      if (options.metadataPrompt) form.append("metadataPrompt", options.metadataPrompt);
      if (options.screenshotPrompt) form.append("screenshotPrompt", options.screenshotPrompt);

      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/uploads");
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve((JSON.parse(xhr.responseText) as { id: string }).id);
          } catch {
            reject(new Error("Server returned an invalid response"));
          }
        } else {
          reject(new Error(xhr.responseText || `Server returned ${xhr.status}`));
        }
      };
      xhr.onerror = () => reject(new Error("Network error"));
      xhr.send(form);
    });
  }

  const activeHint = SCREENSHOT_SOURCES.find((s) => s.value === screenshotSource)?.hint;
  const isAi = screenshotSource === "ai_openai";
  const selectedLocaleCount = metadataLocales.length;
  const visibleLocales = TARGET_LOCALES.filter((locale) =>
    `${locale.label} ${locale.bcp47}`.toLowerCase().includes(localeSearch.trim().toLowerCase()),
  );

  function toggleLocale(locale: string) {
    if (locale === DEFAULT_LOCALE) return;
    setMetadataLocales((current) =>
      current.includes(locale)
        ? current.filter((value) => value !== locale)
        : [...current, locale],
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="label">Target Huawei app</label>
        <select
          className="select"
          value={selectedAppId}
          onChange={(e) => setSelectedAppId(e.target.value)}
        >
          <option value="">Auto-detect from APK (recommended)</option>
          {apps.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName} ({a.packageName})
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-neutral-500">
          Auto-detect extracts the name + package ID from the APK and links the matching AppGallery
          app automatically.
        </p>
      </div>

      <div>
        <label className="label">Screenshots</label>
        <select
          className="select"
          value={screenshotSource}
          onChange={(e) => setScreenshotSource(e.target.value)}
        >
          {SCREENSHOT_SOURCES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        {activeHint && <p className="mt-1 text-xs text-neutral-500">{activeHint}</p>}
      </div>

      {isAi && (
        <div>
          <label className="label">Screenshot prompt (optional)</label>
          <textarea
            className="select min-h-[72px]"
            placeholder="e.g. 5 screenshots: title screen, choosing a dress, makeup studio, hair salon, final runway reveal with confetti."
            value={screenshotPrompt}
            onChange={(e) => setScreenshotPrompt(e.target.value)}
          />
          <p className="mt-1 text-xs text-neutral-500">
            Describe the concept or stages you want. The 4–5 AI screenshots are generated to match
            your description. Leave blank to auto-derive scenes from the APK.
          </p>
        </div>
      )}

      <div>
        <label className="label">Huawei AppGallery languages</label>
        <details className="rounded-md border border-neutral-200 bg-white">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">
            {selectedLocaleCount} language{selectedLocaleCount === 1 ? "" : "s"} selected
          </summary>
          <div className="border-t border-neutral-200 p-3">
            <input className="input mb-2" value={localeSearch} onChange={(e) => setLocaleSearch(e.target.value)} placeholder="Search Huawei languages…" />
            <div className="mb-2 flex gap-2">
              <button type="button" className="btn btn-secondary text-xs" onClick={() => setMetadataLocales(TARGET_LOCALES.map((locale) => locale.bcp47))}>Select all</button>
              <button type="button" className="btn btn-secondary text-xs" onClick={() => setMetadataLocales([DEFAULT_LOCALE])}>Clear optional</button>
            </div>
            <div className="max-h-72 overflow-y-auto rounded border border-neutral-100">
              {visibleLocales.map((locale) => (
                <label key={locale.bcp47} className="flex items-center gap-2 border-b border-neutral-100 px-3 py-2 text-sm last:border-0 hover:bg-neutral-50">
                  <input type="checkbox" checked={metadataLocales.includes(locale.bcp47)} disabled={locale.bcp47 === DEFAULT_LOCALE} onChange={() => toggleLocale(locale.bcp47)} />
                  <span className="flex-1">{locale.label}</span><span className="font-mono text-xs text-neutral-400">{locale.bcp47}</span>
                </label>
              ))}
            </div>
          </div>
        </details>
        <p className="mt-1 text-xs text-neutral-500">Your selection is saved in this browser and restored after reload. English (US) remains the required default listing.</p>
      </div>

      <div>
        <label className="label">Metadata prompt (optional)</label>
        <textarea
          className="select min-h-[72px]"
          placeholder="e.g. Emphasize that it's a relaxing dress-up game for kids; friendly, playful tone."
          value={metadataPrompt}
          onChange={(e) => setMetadataPrompt(e.target.value)}
        />
        <p className="mt-1 text-xs text-neutral-500">
          Steers the AI-written title/description. Leave blank to auto-generate from the APK.
        </p>
      </div>

      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          enqueueFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        className="cursor-pointer rounded-lg border-2 border-dashed border-neutral-300 bg-neutral-50 p-12 text-center transition-colors hover:border-brand hover:bg-neutral-100"
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".apk,application/vnd.android.package-archive"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) enqueueFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <p className="text-neutral-600">
          Drop your <code>.apk</code> files here or click to choose
        </p>
        <p className="mt-1 text-xs text-neutral-400">Multiple files supported · up to 500 MB each</p>
      </div>

      {uploads.length > 0 && (
        <div className="space-y-2">
          {uploads.map((item) => (
            <div key={item.key} className="rounded border border-neutral-200 bg-white px-3 py-2">
              <div className="flex items-start justify-between gap-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={item.file.name}>{item.file.name}</p>
                  <p className={`text-xs ${item.phase === "failed" ? "text-red-700" : "text-neutral-500"}`}>
                    {item.phase === "queued" && "Queued"}
                    {item.phase === "uploading" && `Uploading… ${item.progress}%`}
                    {item.phase === "assembling" && "Assembling…"}
                    {item.phase === "completed" && "Uploaded and queued for processing"}
                    {item.phase === "failed" && `Failed: ${item.error ?? "Unknown error"}`}
                  </p>
                </div>
                {item.uploadId && (
                  <button
                    type="button"
                    className="text-xs font-medium text-brand hover:underline"
                    onClick={(event) => {
                      event.stopPropagation();
                      router.push(`/uploads/${item.uploadId}`);
                    }}
                  >
                    View
                  </button>
                )}
              </div>
              {(item.phase === "uploading" || item.phase === "assembling" || item.phase === "completed") && (
                <div className="mt-2 h-1.5 rounded-full bg-neutral-100">
                  <div
                    className="h-1.5 rounded-full bg-brand transition-all duration-300"
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
