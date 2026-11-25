import { EmailForm } from "@/features/auth/email-form";
import { getSupabaseConfig } from "@/lib/supabase/config";
export const dynamic = "force-dynamic";
export default function ForgotPasswordPage() {
  return <main className="mx-auto max-w-sm px-6 py-12"><h1 className="text-2xl">Reset your password</h1><EmailForm mode="forgot" configured={Boolean(getSupabaseConfig())} /></main>;
}
