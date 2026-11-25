import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { ApiError } from "@/server/api/protocol";
import { listReferences } from "@/server/modules/references/service";
import { ReferenceAdmin } from "@/features/references/reference-admin";
import type { ShelfLifeReference } from "@/contracts/references";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shelf-life administration | FridgeFirst" };

export default async function ReferenceAdminPage() {
  await requireUser();
  let references: ShelfLifeReference[];
  try {
    ({ references } = await listReferences());
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) notFound();
    throw error;
  }
  return <ReferenceAdmin initialReferences={references} />;
}
