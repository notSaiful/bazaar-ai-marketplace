/** Catalogue over the in-memory demo store. Used only in demo mode (and as the reference in parity tests). */
import * as S from "@/lib/store";
import { search } from "@/lib/search";
import type { Catalogue } from "./port";

export const memoryCatalogue: Catalogue = {
  kind: "memory",
  async liveProducts() { return S.liveProducts(); },
  async sellers() { return S.db().sellers.filter((x) => x.status === "active"); },
  async getProduct(id) { return S.getProduct(id); },
  async getSeller(id) { return S.getSeller(id); },
  isVisible: S.isVisible,
  publicReviews: S.publicReviews,
  async search(q, opts) { return search(q, opts); },
  async stock(ids) { return Object.fromEntries(ids.map((id) => [id, S.getProduct(id)?.stock ?? 0])); },
  async priceCart(lines) { return S.priceCart(lines); },
};
