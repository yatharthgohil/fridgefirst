import "server-only";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { SCAN_BUCKET } from "@/contracts/scans";
import { ApiError, rpcResult } from "@/server/api/protocol";
import { accountScansSchema, ownedStoragePath } from "./contracts";

const unavailable = () => new ApiError({ error: { code: "server", message: "Account deletion is unavailable. The app owner must configure SUPABASE_SERVICE_ROLE_KEY." } }, 503);

export async function accountScans() {
  const client = await createClient();
  const result = await client.rpc("account_scans");
  if (result.error) throw new Error("Upload history could not be loaded.");
  return rpcResult(result.data, accountScansSchema);
}

export async function deleteAccount() {
  const config = getSupabaseConfig();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!config || !key) throw unavailable();
  const client = await createClient();
  const checked = await client.auth.getUser();
  if (checked.error || !checked.data.user) throw new ApiError({ error: { code: "unauthorized", message: "Sign in to delete your account." } });
  const owner = checked.data.user.id;
  const prepared = await client.rpc("account_prepare_delete");
  if (prepared.error) throw new Error("Account deletion could not be prepared.");
  const { scans } = rpcResult(prepared.data, accountScansSchema);
  const admin = createAdminClient(config.url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const bucket = admin.storage.from(SCAN_BUCKET);
  try {
    const paths = scans.flatMap((scan) => scan.images.map((image) => image.path));
    if (paths.some((path) => !ownedStoragePath(owner, path))) throw new Error("Invalid owned upload path.");
    if (paths.length) {
      const removed = await bucket.remove(paths);
      if (removed.error) throw new ApiError({ error: { code: "server", message: "Photo cleanup failed. Your account still exists. Retry deletion to remove remaining data." } });
    }
    // Reconcile objects from interrupted uploads that no longer have a scan row.
    const folders = [owner];
    while (folders.length) {
      const folder = folders.pop();
      if (!folder) break;
      const listed = await bucket.list(folder, { limit: 1000, offset: 0, sortBy: { column: "name", order: "asc" } });
      if (listed.error || listed.data.length >= 1000) throw new Error("Upload cleanup could not be verified. Retry deletion.");
      const objects: string[] = [];
      for (const entry of listed.data) {
        if (!entry.name || entry.name.includes("/") || entry.name === "." || entry.name === "..") throw new Error("Invalid upload entry.");
        const path = `${folder}/${entry.name}`;
        if (!ownedStoragePath(owner, path)) throw new Error("Invalid upload owner.");
        if (entry.id === null) folders.push(path);
        else objects.push(path);
      }
      if (objects.length) {
        const removed = await bucket.remove(objects);
        if (removed.error) throw new Error("Upload cleanup failed. Retry deletion.");
      }
    }
  } catch {
    throw new ApiError({ error: { code: "server", message: "Photo cleanup could not be completed. Some photos may already be removed. Your account still exists. Retry account deletion." } });
  }
  try {
    const signedOut = await client.auth.signOut({ scope: "global" });
    if (signedOut.error) throw new Error("Session revocation failed");
  } catch {
    throw new ApiError({ error: { code: "server", message: "Photos were removed, but session revocation could not be confirmed. Your account still exists. Sign in again if needed and retry deletion." } });
  }
  try {
    const deleted = await admin.auth.admin.deleteUser(owner);
    if (deleted.error) throw new Error("Auth deletion failed");
  } catch {
    throw new ApiError({ error: { code: "server", message: "Photos were removed and sessions revoked, but account deletion could not be confirmed. If your account still exists, sign in again and retry deletion." } });
  }
  return { deleted: true };
}
