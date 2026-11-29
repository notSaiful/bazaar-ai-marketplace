import Link from "next/link";
import { LogoMark } from "./logo";
import { Suspense } from "react";
import { accountName, getSession } from "@/lib/session";
import { workspaceKind } from "@/lib/workspace";
import { getAuth } from "@/lib/auth/session";
import { t } from "@/lib/i18n";
import { sideNavData } from "@/lib/nav";
import { CartButton } from "./cart";
import { AuthStatus } from "./auth-status";
import { authMode } from "@/lib/auth/config";
import { HeaderSearch } from "./header-search";
import { ThemeToggle } from "./theme-toggle";
import { AccountMenu } from "./account-menu";
import { MobileNav } from "./side-nav";
import { WishlistCount } from "./wishlist";
import { Clapperboard, Heart } from "lucide-react";
import { LangToggle } from "./lang-toggle";

export async function Header() {
  const s = await getSession();
  const ws = await workspaceKind();
  const shop = !ws;
  const real = authMode() === "supabase";
  const me = ws && real ? (await getAuth()).user : null;
  return (
    <header className="sticky top-0 z-30 border-b-2 border-ink bg-bg/95 backdrop-blur-xl" style={{ viewTransitionName: "site-header" }}>
      {shop && <div className="awning h-2" aria-hidden />}
      <div className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6">
        {ws && <Suspense><MobileNav d={sideNavData(s, ws, real ? { name: me?.displayName ?? me?.email ?? "Account" } : undefined)} /></Suspense>}
        <Link href="/" prefetch={false} aria-label="Bazaar, home" className={`flex items-center gap-2.5 ${shop ? "" : "lg:hidden"}`}>
          {shop && <LogoMark className="size-8" />}<span className="font-display text-[28px] leading-none">Bazaar</span>
        </Link>
        {shop && (
          <nav aria-label="Primary" className="ml-2 hidden items-center gap-1 text-[15px] font-semibold lg:flex">
            {[["/search", "Shop", "Shop"], ["/#collections", "Collections", "संग्रह"], ["/#makers", "Makers", "कारीगर"]].map(([href, en, hin]) => <Link key={href} href={href} className="rounded-full px-3.5 py-1.5 transition hover:bg-sun hover:text-sun-fg">{s.lang === "hi" ? hin : en}</Link>)}
          </nav>
        )}
        {shop ? (
          <HeaderSearch placeholder={t("search_ph", s.lang)} />
        ) : (
          <p className="hidden text-sm font-semibold sm:block">{t(ws === "seller" ? "seller.nav.portal" : "admin.nav.centre", s.lang)}</p>
        )}
        <div className="ml-auto flex items-center gap-2">
          {!shop && <Link href="/" className="hidden h-10 items-center rounded-full border-2 border-ink px-3.5 text-sm font-semibold transition hover:bg-sun hover:text-sun-fg sm:flex">{t("nav.backToMarketplace", s.lang)}</Link>}
          {real && <AuthStatus workspace={!shop} />}
          <LangToggle lang={s.lang} compact />
          <ThemeToggle />
          {!real && <div className={shop ? "hidden md:block" : undefined}>
            <AccountMenu name={accountName(ws ?? "customer", s.sellerId)} role={ws ?? "customer"} ordersLabel={t("nav.myOrders", s.lang)} />
          </div>}
          {shop && (
            <Link href="/reels" data-tour="samples" className="hidden h-9 items-center gap-1.5 rounded-full border-2 border-ink bg-surface px-3 text-sm font-semibold transition hover:bg-sun hover:text-sun-fg md:flex">
              <Clapperboard className="size-4" aria-hidden />{t("samples.tab", s.lang)}
            </Link>
          )}
          {shop && (
            <Link href="/wishlist" aria-label={t("nav.wishlist", s.lang)} className="relative hidden size-10 place-items-center rounded-full border-2 border-ink bg-surface transition hover:bg-sun hover:text-sun-fg md:grid">
              <Heart className="size-4" /><WishlistCount />
            </Link>
          )}
          {shop && <div className="hidden md:block"><CartButton /></div>}
        </div>
      </div>
    </header>
  );
}
