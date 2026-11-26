import { EmailForm } from "@/features/auth/email-form";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { AuthFrame } from "@/features/auth/auth-frame";
export const dynamic = "force-dynamic";
export default function ForgotPasswordPage() {
  return <AuthFrame title="Back to good food." description="Reset your password. We'll email you a link to get back to your pantry."><EmailForm mode="forgot" configured={Boolean(getSupabaseConfig())} /></AuthFrame>;
}
