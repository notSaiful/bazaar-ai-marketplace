import { CATEGORIES } from "./catalog";
import { db, liveProducts } from "./store";
import { accountName, type Session } from "./session";
import { t } from "./i18n";
import type { SideNavData } from "@/components/side-nav";
import type { WorkspaceKind } from "./workspace";

/** `kind` is the workspace being shown; `real` supplies the signed-in account instead of the demo identity (real accounts never read the demo store). */
export function sideNavData(s: Session, kind: WorkspaceKind, real?: { name: string }): SideNavData {
  const name = real ? real.name : accountName(kind, s.sellerId);
  return {
    role: kind,
    account: { name, initials: name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() },
    labels: { orders: t("orders", s.lang), shop: t("shop", s.lang), categories: t("categories", s.lang), sellers: t("sellers", s.lang) },
    adminLabels: kind === "admin" ? { commissions: t("admin.nav.commissions", s.lang), settlements: t("admin.nav.settlements", s.lang) } : undefined,
    categories: CATEGORIES.map((c) => ({ slug: c.slug, name: s.lang === "hi" ? c.nameHi : c.name, emoji: c.emoji })),
    makers: real ? [] : db().sellers.filter((x) => x.status === "active").map((m) => ({ id: m.id, name: m.name, emoji: m.emoji, hue: m.hue })),
    real: !!real,
    live: real ? null : liveProducts().length,
  };
}
