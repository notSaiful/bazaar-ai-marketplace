import type { Metadata } from "next";
import { authMode } from "@/lib/auth/config";
import { DemoReels } from "./demo";
import { RealReels } from "./real";

export const metadata: Metadata = { title: "Reels" };
/** One Reels Studio for sellers. Real accounts use the database-backed studio; the labelled demo keeps its in-memory version. */
export default async function SellerReelsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  if (authMode() === "supabase") return <RealReels sp={await searchParams} />;
  return <DemoReels searchParams={searchParams} />;
}
