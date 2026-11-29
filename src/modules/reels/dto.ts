/** What the feed component renders. Plain module (no "use client") so server pages can build items; the component imports the same types. */
export interface FeedProduct { id: string; title: string; price: string; image: string; stock: number }
export interface FeedItem {
  id: string;
  video: string;
  poster: string;
  caption: string;
  durationSec: number;
  /** The first product is the main one; the rest are listed under it. */
  products: FeedProduct[];
  shop: { id: string; name: string; emoji?: string; hue?: number };
  /** Present only for database-backed reels (real accounts): real like count and this viewer's own state. Absent in the labelled demo. */
  real?: { likes: number; liked: boolean; saved: boolean; publishedAt: string };
}

/** The server's reel shape to a feed item. */
export function toItem(r: { id: string; title?: string; caption: string; durationSec: number; publishedAt: string; video: string; poster: string; shop: { id: string; name: string }; products: FeedProduct[]; likes: number; liked: boolean; saved: boolean }): FeedItem {
  return { id: r.id, video: r.video, poster: r.poster, caption: r.caption || r.title || "", durationSec: r.durationSec, products: r.products, shop: r.shop, real: { likes: r.likes, liked: r.liked, saved: r.saved, publishedAt: r.publishedAt } };
}
