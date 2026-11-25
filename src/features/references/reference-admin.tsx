"use client";

import { useState, type FormEvent } from "react";
import { referenceFieldsSchema, referenceListSchema, referenceResponseSchema, type ShelfLifeReference, type ReferenceFields } from "@/contracts/references";
import { inventoryErrorResponseSchema } from "@/contracts/inventory";
import { storageLocationSchema } from "@/contracts/common";

const blankFields: ReferenceFields = { foodName: "", storageLocation: "Fridge", days: 1, sourceName: "", sourceUrl: "", sourceAccessedOn: new Date().toISOString().slice(0, 10), assumptions: "", active: true };

export function ReferenceAdmin({ initialReferences }: { initialReferences: ShelfLifeReference[] }) {
  const [references, setReferences] = useState(initialReferences);
  const [editing, setEditing] = useState<ShelfLifeReference | null>(null);
  const [fields, setFields] = useState<ReferenceFields>(blankFields);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    const parsed = referenceFieldsSchema.safeParse(fields);
    if (!parsed.success) { setMessage("Complete every field with a valid value and source URL."); return; }
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(editing ? `/api/references/${editing.id}` : "/api/references", {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { expectedVersion: editing.version, fields: parsed.data } : parsed.data),
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        const failure = inventoryErrorResponseSchema.safeParse(data);
        throw new Error(failure.success ? failure.data.error.message : "The reference could not be saved.");
      }
      const { reference } = referenceResponseSchema.parse(data);
      setReferences((current) => [...current.filter((entry) => entry.id !== reference.id), reference].sort((a, b) => a.foodName.localeCompare(b.foodName)));
      setEditing(null);
      setFields(blankFields);
      setMessage("Reference saved. Existing pantry estimates retain their recorded source.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The reference could not be saved."); }
    finally { setPending(false); }
  }

  async function reload() {
    setPending(true);
    try {
      const response = await fetch("/api/references", { cache: "no-store" });
      if (!response.ok) throw new Error("References could not be reloaded.");
      const data: unknown = await response.json();
      setReferences(referenceListSchema.parse(data).references);
      setEditing(null); setFields(blankFields); setMessage("References reloaded.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Reload failed."); }
    finally { setPending(false); }
  }

  return <main className="mx-auto max-w-5xl space-y-8 p-6">
    <header><a href="/dashboard" className="text-emerald-800 underline">Back to pantry</a><h1 className="mt-4 text-3xl font-semibold">Shelf-life references</h1>
      <p>Maintain sourced estimates. Deactivation stops future matches. Existing pantry estimates remain unchanged.</p></header>
    {message && <p role="status" className="rounded border p-3">{message}</p>}
    <form onSubmit={save} className="grid gap-4 rounded-xl border p-6 sm:grid-cols-2">
      <h2 className="text-xl font-semibold sm:col-span-2">{editing ? "Edit reference" : "Add reference"}</h2>
      <label>Food name<input className="block w-full rounded border p-2" required maxLength={200} value={fields.foodName} onChange={(e) => setFields({ ...fields, foodName: e.target.value })} /></label>
      <label>Storage location<select className="block w-full rounded border p-2" value={fields.storageLocation} onChange={(e) => setFields({ ...fields, storageLocation: storageLocationSchema.parse(e.target.value) })}>{storageLocationSchema.options.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label>Shelf life in days<input className="block w-full rounded border p-2" type="number" min={1} max={36500} step={1} required value={fields.days} onChange={(e) => setFields({ ...fields, days: e.target.valueAsNumber })} /></label>
      <label>Source accessed on<input className="block w-full rounded border p-2" type="date" required value={fields.sourceAccessedOn} onChange={(e) => setFields({ ...fields, sourceAccessedOn: e.target.value })} /></label>
      <label>Source name<input className="block w-full rounded border p-2" required maxLength={500} value={fields.sourceName} onChange={(e) => setFields({ ...fields, sourceName: e.target.value })} /></label>
      <label>Source URL<input className="block w-full rounded border p-2" type="url" required maxLength={2000} value={fields.sourceUrl} onChange={(e) => setFields({ ...fields, sourceUrl: e.target.value })} /></label>
      <label className="sm:col-span-2">Storage assumptions<textarea className="block w-full rounded border p-2" required maxLength={4000} value={fields.assumptions} onChange={(e) => setFields({ ...fields, assumptions: e.target.value })} /></label>
      <label><input type="checkbox" checked={fields.active} onChange={(e) => setFields({ ...fields, active: e.target.checked })} /> Active for future estimates</label>
      <div className="flex flex-wrap gap-3 sm:col-span-2"><button disabled={pending} className="rounded bg-emerald-800 px-4 py-2 text-white">{pending ? "Saving..." : "Save reference"}</button>
        <button type="button" disabled={pending} onClick={() => { setEditing(null); setFields(blankFields); }} className="rounded border px-4 py-2">Cancel edit</button>
        <button type="button" disabled={pending} onClick={() => void reload()} className="rounded border px-4 py-2">Reload latest</button></div>
    </form>
    <section aria-label="Existing references" className="space-y-3">{references.map((reference) => <article key={reference.id} className="flex flex-wrap items-center justify-between gap-4 rounded border p-4">
      <div><h2 className="font-semibold">{reference.foodName}</h2><p>{reference.storageLocation} · {reference.days} days · {reference.active ? "Active" : "Inactive"}</p><p className="text-sm">{reference.sourceName} · accessed {reference.sourceAccessedOn}</p></div>
      <button type="button" disabled={pending} className="rounded border px-4 py-2" onClick={() => { const { id, version, ...editable } = reference; setEditing({ ...editable, id, version }); setFields(editable); setMessage(""); }}>Edit, deactivate, or restore<span className="sr-only"> {reference.foodName}</span></button>
    </article>)}</section>
  </main>;
}
