/**
 * The storefront's read model behind one interface, so every customer-facing page runs unchanged on either source:
 * the in-memory demo store, or PostgreSQL (real accounts). Both return the same Product / Seller shapes.
 */
import type { Product, Review, Seller, CartLine } from "@/lib/types";
import type { PricedCart } from "@/lib/store";
import type { searchIn, SearchOpts } from "@/lib/search";

export type SearchResult = ReturnType<typeof searchIn>;
export interface Catalogue {
  readonly kind: "memory" | "postgres";
  /** Products a shopper may buy right now (live, shop approved). */
  liveProducts(): Promise<Product[]>;
  /** Approved shops, public fields only. */
  sellers(): Promise<Seller[]>;
  getProduct(id: string): Promise<Product | undefined>;
  getSeller(id: string): Promise<Seller | undefined>;
  isVisible(p: Product): boolean;
  publicReviews(p: Product): Review[];
  search(q: string, opts?: SearchOpts): Promise<SearchResult>;
  stock(ids: string[]): Promise<Record<string, number>>;
  priceCart(lines: CartLine[]): Promise<PricedCart>;
}
