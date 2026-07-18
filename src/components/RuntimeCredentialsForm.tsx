"use client";
import { FormEvent, useEffect, useState } from "react";

type Field = { name: string; label: string; secret: boolean; value: string; configured: boolean; source: "database" | "environment" | "none" };

export function RuntimeCredentialsForm() {
  const [fields, setFields] = useState<Field[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");

  function apply(next: Field[]) {
    setFields(next);
    setValues(Object.fromEntries(next.map((field) => [field.name, field.secret ? "" : field.value])));
  }
  useEffect(() => { fetch("/api/runtime-credentials").then(async (r) => {
    if (!r.ok) throw new Error("Failed to load credentials"); return r.json();
  }).then((data) => apply(data.fields)).catch((e) => setMessage(e.message)).finally(() => setBusy(false)); }, []);

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    const response = await fetch("/api/runtime-credentials", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values }) });
    const data = await response.json().catch(() => null);
    if (response.ok) { apply(data.fields); setMessage("Runtime credentials saved."); }
    else setMessage(data?.error || "Failed to save credentials");
    setBusy(false);
  }
  if (!fields.length && busy) return <p className="text-sm text-neutral-500">Loading credentials…</p>;
  return <form className="space-y-4" onSubmit={save}>
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {fields.map((field) => <div key={field.name}>
        <label className="label" htmlFor={`credential-${field.name}`}>{field.label}</label>
        <input id={`credential-${field.name}`} className="input" type={field.secret ? "password" : "text"} autoComplete="off" value={values[field.name] || ""} onChange={(e) => setValues((old) => ({ ...old, [field.name]: e.target.value }))} placeholder={field.secret && field.configured ? `•••••••• (${field.source} — type to replace)` : "Not configured"} />
        <p className={`mt-1 text-xs ${field.configured ? "text-green-600" : "text-neutral-400"}`}>{field.configured ? `Configured from ${field.source}` : "Not configured"}{field.secret ? "; blank keeps existing value" : ""}</p>
      </div>)}
    </div>
    {message && <p className="text-sm text-neutral-600">{message}</p>}
    <button disabled={busy} className="btn btn-primary">{busy ? "Saving…" : "Save runtime credentials"}</button>
  </form>;
}
