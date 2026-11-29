import Link from "next/link";
import { LogoMark } from "./logo";
import { Suspense } from "react";
import { accountName, getSession } from "@/lib/session";
import { db } from "@/lib/store";
import { t } from "@/lib/i18n";
import { sideNavData } from "@/lib/nav";
import { CartButton } from "./cart";
import { RoleSwitcher } from "./role-switcher";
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
  const shop = s.role === "customer";
  const sellers = db().sellers.map((x) => ({ id: x.id, name: x.name }));
  return (
    <header className="sticky top-0 z-30 border-b-2 border-ink bg-bg/95 backdrop-blur-xl">
      {shop && <div className="awning h-2" aria-hidden />}
      <div className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6">
        {!shop && <Suspense><MobileNav d={sideNavData(s)} /></Suspense>}
        <Link href="/" aria-label="Bazaar, home" className={`flex items-center gap-2.5 ${shop ? "" : "lg:hidden"}`}>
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
          <p className="hidden text-sm text-muted sm:block">{t(s.role === "seller" ? "role.sellerWorkspace" : "role.marketplaceAdmin", s.lang)}</p>
        )}
        <div className="ml-auto flex items-center gap-2">
          {authMode() === "demo" ? <RoleSwitcher role={s.role} sellerId={s.sellerId} sellers={sellers} lang={s.lang} /> : <AuthStatus />}
          <LangToggle lang={s.lang} compact />
          <ThemeToggle />
          <div className={shop ? "hidden md:block" : undefined}>
            <AccountMenu name={accountName(s.role, s.sellerId)} role={s.role} ordersLabel={t("nav.myOrders", s.lang)} />
          </div>
          {shop && (
            <Link href="/samples" data-tour="samples" className="hidden h-9 items-center gap-1.5 rounded-full border-2 border-ink bg-surface px-3 text-sm font-semibold transition hover:bg-sun hover:text-sun-fg md:flex">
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
