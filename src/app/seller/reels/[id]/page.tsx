import { notFound, redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { categoryList, mediaUrl, reelForEdit, shopProducts } from "@/modules/reels/pg";
import { ReelEditor } from "@/components/seller/reel-editor";
import { EmptyState, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";
import { MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS, MIN_VIDEO_SECONDS } from "@/lib/video";

export const metadata = { title: "Edit reel" };
export default async function EditReel({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  if (authMode() !== "supabase") redirect("/seller/reels");
  const { id } = await params; const sp = await searchParams;
  const ctx = await getShopCtx(`/seller/reels/${id}`);
  const reel = await reelForEdit(ctx.pool, ctx.claims, id);
  if (!reel || reel.vendor_id !== ctx.shop.id) notFound();   // another shop's reel looks exactly like one that does not exist
  if (reel.status === "removed") return <EmptyState emoji="🚫" title="This reel was removed" hint={reel.review_note ? `A moderator removed it: ${reel.review_note}` : "A moderator removed it. Contact support to appeal."} />;
  if (!ctx.canEdit) return <EmptyState emoji="🔒" title="Owners and managers edit reels" hint="Your role in this shop can view reels but not change them." />;
  const [products, categories] = await Promise.all([shopProducts(ctx.pool, ctx.claims, ctx.shop.id), categoryList(ctx.pool, ctx.claims)]);
  return (
    <div className="space-y-6">
      <PageHeader title="Edit reel" sub={reel.title} />
      <Flash sp={sp} />
      <ReelEditor shop={ctx.shop.id} warnReview={["approved", "published", "archived"].includes(reel.status)} products={products} categories={categories}
        reel={{ id: reel.id, title: reel.title, caption: reel.caption, status: reel.status, video: reel.video_media_id ? mediaUrl(reel.video_media_id) : null, poster: reel.poster_media_id ? mediaUrl(reel.poster_media_id) : null, products: reel.products, categories: reel.categories, durationSec: reel.duration_sec, reviewNote: reel.review_note }}
        limits={{ maxMb: MAX_VIDEO_BYTES / 1024 / 1024, minSec: MIN_VIDEO_SECONDS, maxSec: MAX_VIDEO_SECONDS, maxCaption: 300 }} />
    </div>
  );
}
