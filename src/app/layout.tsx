import type { Metadata, Viewport } from "next";
import { Mukta, Rozha_One } from "next/font/google";
import Link from "next/link";
import { LogoMark } from "@/components/logo";
import "./globals.css";
import { Header } from "@/components/header";
import { CartProvider, CartDrawer } from "@/components/cart";
import { AssistantLazy } from "@/components/assistant-lazy";
import { aiEnabled } from "@/lib/claude";
import { AssistantBoundary } from "@/components/assistant-boundary";
import { getSession } from "@/lib/session";
import { LangToggle } from "@/components/lang-toggle";
import { RevealObserver } from "@/components/reveal";
import { authMode } from "@/lib/auth/config";
import { SideNav } from "@/components/side-nav";
import { sideNavData } from "@/lib/nav";
import { workspaceKind } from "@/lib/workspace";
import { getAuth } from "@/lib/auth/session";
import { getWishlistIds } from "@/lib/wishlist";
import { WishlistProvider } from "@/components/wishlist";
import { BottomNav } from "@/components/bottom-nav";
import { DeferredClock, DeferredOffline, DeferredShopUI } from "@/components/deferred-ui";
import { TourStartButton } from "@/components/tour-start-button";
import { InstallAppButton } from "@/components/app-install";
import { Suspense } from "react";
import { LangProvider } from "@/components/lang";
import { clientMessages, t } from "@/lib/i18n";

// Only the Latin faces are preloaded (4 files). Devanagari is a separate, non-preloaded instance: the browser fetches it by unicode-range only when Hindi text is on the page, so English visitors never pay for it.
const display = Rozha_One({ weight: "400", subsets: ["latin"], variable: "--font-rozha", display: "swap" });
const displayHi = Rozha_One({ weight: "400", subsets: ["devanagari"], variable: "--font-rozha-hi", display: "swap", preload: false });
const sans = Mukta({ weight: ["400", "600", "700"], subsets: ["latin"], variable: "--font-mukta", display: "swap", preload: false });
const sansHi = Mukta({ weight: ["400", "600", "700"], subsets: ["devanagari"], variable: "--font-mukta-hi", display: "swap", preload: false });

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Bazaar: one cart, many makers", template: "%s · Bazaar" },
  description: "AI-first multi-vendor marketplace: photo-to-listing, Hinglish search, one checkout, transparent commission.",
};
export const viewport: Viewport = { themeColor: "#ffffff", width: "device-width", initialScale: 1 };

const themeScript = `try{var t=localStorage.getItem('theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}document.documentElement.classList.add('js-reveal');addEventListener('unhandledrejection',function(e){var m=e.reason&&e.reason.message;if(m&&/Transition was aborted/.test(m))e.preventDefault()});setTimeout(function(){if(!window.__rv)document.documentElement.classList.remove('js-reveal')},3000);`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const s = await getSession();
  // One shell per area, chosen by the URL: the public marketplace, the Seller Portal, or the Admin Control Centre.
  const ws = await workspaceKind();
  const shop = !ws;
  const real = authMode() === "supabase";
  const realUser = ws && real ? (await getAuth()).user : null;
  return (
    <html lang={s.lang} suppressHydrationWarning className={`${display.variable} ${displayHi.variable} ${sans.variable} ${sansHi.variable}`}>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className={`min-h-dvh antialiased ${shop ? "" : "counter"}`}>
        {process.env.PREVIEW_BANNER === "1" && (
          <div role="note" className="bg-fg px-4 py-1.5 text-center text-xs text-bg">Preview: demo data, test mode, no real money or accounts. <a href="/preview" className="font-medium underline">What works here</a></div>
        )}
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-accent-fg">{t("a11y.skip", s.lang)}</a>
        <LangProvider lang={s.lang} msgs={clientMessages(s.lang, shop ? "customer" : "seller")}>
        <CartProvider>
          <WishlistProvider initial={shop ? await getWishlistIds() : []}>
          <div className="flex min-h-dvh">
            {ws && <Suspense><SideNav d={sideNavData(s, ws, real ? { name: realUser?.displayName ?? realUser?.email ?? "Account" } : undefined)} /></Suspense>}
            <div className={`flex min-w-0 flex-1 flex-col ${shop ? "pb-16 md:pb-0" : ""}`}>
              <Header />
              <main id="main" className={`mx-auto w-full flex-1 px-4 py-8 sm:px-8 sm:py-10 ${shop ? "max-w-7xl" : "max-w-6xl"}`}>{children}</main>
              <footer className="mt-8 border-t border-line bg-surface2/50">
                <div className={`mx-auto grid w-full gap-10 ${shop ? "max-w-7xl" : "max-w-6xl"} px-4 py-14 sm:px-8 lg:grid-cols-[1.6fr_1fr_1fr_1fr]`}>
                  <div>
                    <Link href="/" className="inline-flex items-center gap-2.5"><LogoMark className="size-8" /><span className="font-display text-3xl font-medium leading-none tracking-tight">Bazaar</span></Link>
                    <p className="font-display mt-4 max-w-xs text-xl leading-snug text-fg/80">{authMode() === "demo" ? t("brand.tagline", s.lang) : "One cart, many makers."}</p>
                    <p className="mt-3 max-w-xs text-sm text-muted">{s.lang === "hi" ? "परीक्षण मोड: भुगतान नकली हैं, कोई असली पैसा नहीं चलता।" : "Test mode: payments are simulated and no real money moves."}</p>
                  </div>
                  <nav aria-label={t("nav.footer", s.lang)} className="flex flex-col gap-2.5 text-sm">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{t("nav.shop", s.lang)}</p>
                    <Link prefetch={false} className="hover:text-pop" href="/search">{t("nav.allProducts", s.lang)}</Link>
                    <Link prefetch={false} className="hover:text-pop" href="/#collections">{s.lang === "hi" ? "संग्रह" : "Collections"}</Link>
                    <Link prefetch={false} className="hover:text-pop" href="/#makers">{s.lang === "hi" ? "कारीगर" : "Makers"}</Link>
                    <Link prefetch={false} className="hover:text-pop" href="/gifts">{t("browse.gift.title", s.lang)}</Link>
                    <Link prefetch={false} className="hover:text-pop" href="/wishlist">{t("nav.wishlist", s.lang)}</Link>
                    <Link prefetch={false} className="hover:text-pop" href="/orders">{t("nav.orders", s.lang)}</Link>
                  </nav>
                  <nav aria-label={s.lang === "hi" ? "बेचें" : "Sell"} className="flex flex-col gap-2.5 text-sm">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{s.lang === "hi" ? "बेचें" : "Sell"}</p>
                    <Link prefetch={false} className="font-semibold hover:text-pop" href="/sell">{t("nav.sellOnBazaar", s.lang)}</Link>
                    <Link prefetch={false} className="hover:text-pop" href="/seller">{t("seller.nav.portal", s.lang)}</Link>
                  </nav>
                  <nav aria-label={t("nav.resources", s.lang)} className="flex flex-col gap-2.5 text-sm">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{t("nav.resources", s.lang)}</p>
                    {process.env.PREVIEW_BANNER === "1" && <Link prefetch={false} className="hover:text-pop" href="/preview">{s.lang === "hi" ? "प्रीव्यू गाइड" : "Preview guide"}</Link>}
                    <Link prefetch={false} className="hover:text-pop" href="/credits">{t("nav.photoCredits", s.lang)}</Link>
                    <a className="hover:text-pop" href="/.well-known/ucp">{t("nav.forAgents", s.lang)}</a>
                    <Link prefetch={false} className="hover:text-pop" href="/account">{t("nav.account", s.lang)}</Link>
                    {shop && <TourStartButton />}
                    {shop && <div className="h-5"><InstallAppButton /></div>}
                  </nav>
                </div>
                <div className="border-t border-line">
                  <div className={`mx-auto flex w-full flex-wrap items-center justify-between gap-3 ${shop ? "max-w-7xl" : "max-w-6xl"} px-4 py-4 text-xs text-muted sm:px-8`}>
                    <span>© Bazaar. {s.lang === "hi" ? "हाथ से बनी चीज़ें, एक चेकआउट।" : "Handmade goods, one checkout."}</span>
                    <span className="flex items-center gap-4"><LangToggle lang={s.lang} /><DeferredClock /></span>
                  </div>
                </div>
              </footer>
            </div>
          </div>
          {/* The assistant answers from the demo catalogue, so it is only offered in demo mode */}
          {shop && authMode() === "demo" && <AssistantBoundary><AssistantLazy aiLive={aiEnabled()} /></AssistantBoundary>}
          {shop && <BottomNav />}
          {shop && <DeferredShopUI />}
          <DeferredOffline />
          <CartDrawer />
          <RevealObserver />
          </WishlistProvider>
        </CartProvider>
        </LangProvider>
      </body>
    </html>
  );
}
