import Link from "next/link";
import { EmailForm } from "@/features/auth/email-form";
import { recoveryToken } from "@/features/auth/contracts";
import { AuthFrame } from "@/features/auth/auth-frame";
export const dynamic = "force-dynamic";
export const metadata = { title: "Recover account | FridgeFirst", referrer: "no-referrer" };
export default async function RecoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, entry);
  }
  const token = recoveryToken(query);
  return <AuthFrame title="Choose a new password" description="A fresh password, and you're back to making the most of your pantry.">{token ? <EmailForm mode="recovery" token={token} /> : <p role="alert">This recovery link is invalid. <Link href="/forgot-password">Request a new link</Link>.</p>}</AuthFrame>;
}
