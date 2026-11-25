"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { accountScansSchema, deletedAccountSchema } from "@/server/modules/account/contracts";
import { inventoryErrorResponseSchema } from "@/contracts/inventory";
import type { Scan } from "@/contracts/scans";

async function checkedResponse(response: Response): Promise<unknown> {
  const body: unknown = await response.json();
  if (!response.ok) {
    const parsed = inventoryErrorResponseSchema.safeParse(body);
    throw new Error(parsed.success ? parsed.data.error.message : "The request failed. Try again.");
  }
  return body;
}

async function fetchScans() {
  return accountScansSchema.parse(await checkedResponse(await fetch("/api/account/scans", { cache: "no-store" }))).scans;
}

export function PrivacyControls() {
  const router = useRouter();
  const [scans, setScans] = useState<Scan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [reviewAccount, setReviewAccount] = useState(false);
  const [reviewScan, setReviewScan] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    try {
      setScans(await fetchScans());
      setLoaded(true);
      setError(null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Upload history could not be loaded."); }
  }
  useEffect(() => {
    let active = true;
    fetchScans().then((history) => {
      if (active) { setScans(history); setLoaded(true); }
    }).catch(() => { if (active) setError("Upload history could not be loaded. Refresh to try again."); });
    return () => { active = false; };
  }, []);

  async function removeScan(id: string) {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/scans/${encodeURIComponent(id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) await checkedResponse(response);
      setScans((current) => current.filter((scan) => scan.id !== id));
      setReviewScan(null);
      setNotice("Upload deleted. Pantry items already imported remain in your pantry.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Upload deletion failed. Try again."); }
    finally { setPending(false); }
  }

  async function removeAccount(event: React.FormEvent) {
    event.preventDefault();
    if (confirmation !== "DELETE MY ACCOUNT") return;
    setPending(true);
    setError(null);
    try {
      const checked = await createClient().auth.getUser();
      if (checked.error || !checked.data.user) throw new Error("Sign in again before deleting your account.");
      const owner = checked.data.user.id;
      deletedAccountSchema.parse(await checkedResponse(await fetch("/api/account", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmation }),
      })));
      try {
        for (const key of Object.keys(localStorage)) if (key.startsWith("ff_") && key.endsWith(`_${owner}`)) localStorage.removeItem(key);
      } catch { /* Navigation must still finish if browser storage is unavailable. */ }
      router.replace("/login");
      router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Account deletion failed. Try again."); setPending(false); }
  }

  return <section className="settings-section" aria-labelledby="privacy-heading">
    <h3 id="privacy-heading">Privacy and your data</h3>
    <p>Review and delete your uploaded photos and receipts.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <button type="button" className="button" disabled={pending} onClick={() => void load()}>Refresh upload history</button>
    {!loaded && !error && <p role="status">Loading uploads...</p>}
    {loaded && scans.length === 0 && <p>No uploaded photos or receipts.</p>}
    <ul>{scans.map((scan) => <li key={scan.id} className="my-3">
      <span>{scan.kind === "receipt" ? "Receipt" : "Photo"} uploaded {new Date(scan.createdAt).toLocaleDateString()} ({scan.status})</span>{" "}
      {reviewScan === scan.id ? <><p>Delete this upload permanently? Imported pantry items remain.</p><button type="button" disabled={pending} onClick={() => void removeScan(scan.id)}>Confirm delete upload</button>{" "}<button type="button" disabled={pending} onClick={() => setReviewScan(null)}>Cancel</button></> : <button type="button" disabled={pending} onClick={() => setReviewScan(scan.id)}>Delete upload</button>}
    </li>)}</ul>
    <button type="button" className="button" disabled={pending} onClick={() => setReviewAccount(!reviewAccount)}>Review account deletion</button>
    {reviewAccount && <form onSubmit={removeAccount} className="mt-4 space-y-3">
      <p>This permanently deletes your account, uploads, pantry, and history. Sessions are revoked before the account is removed. This cannot be undone.</p>
      <p>If cleanup fails, some photos may already be removed. Your account remains until the final step succeeds. Sign in again and retry if needed.</p>
      <label className="block">Type DELETE MY ACCOUNT to confirm<input className="block rounded border p-2" autoComplete="off" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></label>
      <button type="submit" className="button" disabled={pending || confirmation !== "DELETE MY ACCOUNT"}>{pending ? "Deleting..." : "Permanently delete my account"}</button>
    </form>}
  </section>;
}
