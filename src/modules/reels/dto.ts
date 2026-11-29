/** What the feed component renders. Plain module (no "use client") so server pages can build items; the component imports the same types. */
export interface FeedProduct { id: string; title: string; price: string; image: string; stock: number }
export interface FeedItem {
  id: string;
  video: string;
  poster: string;
  caption: string;
  durationSec: number;
  /** The main tagged product (the panel and the phone bar show this one). */
  product: FeedProduct & { lowStock: number; category: string; description: string; rating: number; ratingCount: number };
  /** Other products tagged in the same reel. */
  more?: FeedProduct[];
  shop: { id: string; name: string; emoji?: string; hue?: number; city?: string };
  /** Present only for database-backed reels (real accounts): real like count and this viewer's own state. Absent in the labelled demo. */
  real?: { likes: number; liked: boolean; saved: boolean; publishedAt: string };
}

/** The server's reel shape (modules/reels/pg `FeedReel`) to a feed item. */
export function toItem(r: {
  id: string; title?: string; caption: string; durationSec: number; publishedAt: string; video: string; poster: string;
  shop: { id: string; name: string; city?: string };
  products: (FeedProduct & { lowStock?: number; category?: string; description?: string; rating?: number; ratingCount?: number })[];
  likes: number; liked: boolean; saved: boolean;
}): FeedItem {
  const [p, ...rest] = r.products;
  return {
    id: r.id, video: r.video, poster: r.poster, caption: r.caption || r.title || "", durationSec: r.durationSec,
    product: { id: p.id, title: p.title, price: p.price, image: p.image, stock: p.stock, lowStock: p.lowStock ?? 5, category: p.category ?? "", description: p.description ?? "", rating: p.rating ?? 0, ratingCount: p.ratingCount ?? 0 },
    more: rest.map(({ id, title, price, image, stock }) => ({ id, title, price, image, stock })),
    shop: r.shop,
    real: { likes: r.likes, liked: r.liked, saved: r.saved, publishedAt: r.publishedAt },
  };
}
