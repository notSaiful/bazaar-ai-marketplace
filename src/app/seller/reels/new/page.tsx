import { redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { categoryList, shopProducts } from "@/modules/reels/pg";
import { ReelEditor } from "@/components/seller/reel-editor";
import { EmptyState, PageHeader } from "@/components/ui";
import { MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS, MIN_VIDEO_SECONDS } from "@/lib/video";

export const metadata = { title: "New reel" };
export default async function NewReel() {
  if (authMode() !== "supabase") redirect("/seller/reels");
  const ctx = await getShopCtx("/seller/reels/new");
  if (!ctx.canEdit) return <EmptyState emoji="🔒" title="Owners and managers create reels" hint="Your role in this shop can view reels but not create them." />;
  const [products, categories] = await Promise.all([shopProducts(ctx.pool, ctx.claims, ctx.shop.id), categoryList(ctx.pool, ctx.claims)]);
  return <div className="space-y-6"><PageHeader title="New reel" sub={ctx.shop.name} /><ReelEditor shop={ctx.shop.id} products={products} categories={categories} warnReview={false} limits={{ maxMb: MAX_VIDEO_BYTES / 1024 / 1024, minSec: MIN_VIDEO_SECONDS, maxSec: MAX_VIDEO_SECONDS, maxCaption: 300 }} /></div>;
}
