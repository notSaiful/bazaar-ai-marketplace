import { EmptyState } from "@/components/ui";
export const metadata = { title: "Sign-in not configured" };
export default function NotConfigured() {
  return <EmptyState emoji="🔐" title="Sign-in is not configured on this deployment" hint="Set AUTH_MODE=supabase with SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for real accounts, or AUTH_MODE=demo to run the clearly-labelled demo. Private areas stay closed until one is chosen." />;
}
