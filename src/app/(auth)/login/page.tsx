import { AuthFrame } from "@/features/auth/auth-frame";
import { redirect } from "next/navigation";
import { GoogleSignIn } from "@/features/auth/google-sign-in";
import { EmailForm } from "@/features/auth/email-form";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { getUser } from "@/server/auth/session";

export const metadata = { title: "Log in | FridgeFirst" };
export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (await getUser()) redirect("/dashboard");
  const { error } = await searchParams;

  return (
    <AuthFrame title="Cook what you have." description="Sign in to access your pantry, rescue expiring groceries, and build smarter meals.">
        {error && (
          <p role="alert" className="mb-5 text-sm leading-6 text-red-700">
            Sign-in wasn’t completed. Please try again with Google.
          </p>
        )}
        <GoogleSignIn configured={Boolean(getSupabaseConfig())} />
        <div className="auth-separator">or use your email</div>
        <EmailForm mode="login" configured={Boolean(getSupabaseConfig())} />
        <p className="mt-6 text-center text-xs leading-5 text-slate-500">
          Use Google or create an account with your email.
        </p>
    </AuthFrame>
  );
}
