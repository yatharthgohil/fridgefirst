import { EmailForm } from "@/features/auth/email-form";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { AuthFrame } from "@/features/auth/auth-frame";
export const dynamic = "force-dynamic";
export default function SignupPage() {
  return <AuthFrame title="A fresh start." description="Create your FridgeFirst account and turn the food you have into meals you love."><EmailForm mode="signup" configured={Boolean(getSupabaseConfig())} /></AuthFrame>;
}
