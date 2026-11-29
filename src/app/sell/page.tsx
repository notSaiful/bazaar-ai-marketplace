import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Clapperboard, Percent, Store } from "lucide-react";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { myShops } from "@/modules/seller-catalogue/pg";
import { SwitchRole } from "@/components/gate";
import { btn } from "@/components/ui";

export const metadata = { title: "Sell on Bazaar", description: "Open a shop on Bazaar: one cart for shoppers, your own orders, stock, Reels and earnings for you." };

/**
 * The public entry to the seller ecosystem (linked from the footer).
 * Real accounts: signed-out visitors see the pitch with Register and Sign in (both come back here); signed-in people are sent on
 * to the Seller Portal, or to onboarding when they have no shop yet. Shop status (pending, suspended) is explained inside the portal.
 */
export default async function Sell() {
  const mode = authMode();
  if (mode === "supabase") {
    const a = await getAuth(); const pool = getPool();
    if (a.user && a.claims && pool) {
      const shops = await myShops(pool, a.claims).catch(() => []);
      redirect(shops.length ? "/seller" : "/seller/onboarding");
    }
  }
  const real = mode === "supabase";
  return (
    <div className="space-y-12">
      <section className="field-peacock overflow-hidden rounded-xl border-2 border-ink p-6 sm:p-12">
        <p className="inline-block rounded-full bg-sun px-3 py-1 text-xs font-bold text-sun-fg">Sell on Bazaar</p>
        <h1 className="mt-5 max-w-3xl text-5xl leading-[0.98] sm:text-7xl">Your shop, one cart away from every shopper.</h1>
        <p className="mt-6 max-w-xl text-lg">List your products, take orders, pack and ship, and see exactly what you earn. Shoppers pay once across makers; you only handle your own parcels.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          {real ? (<>
            <Link href="/register?as=seller&next=/sell" className={btn("secondary", "lg")}>Register as a seller <ArrowRight className="size-4" aria-hidden /></Link>
            <Link href="/login?next=/sell" className="inline-flex h-12 items-center rounded-full border-2 border-white px-6 text-[15px] font-semibold hover:bg-white/10">I already have a shop: sign in</Link>
          </>) : (<>
            <SwitchRole role="seller" label="Open the demo Seller Portal" to="/seller" />
            <Link href="/seller/onboarding" className="inline-flex h-12 items-center rounded-full border-2 border-white px-6 text-[15px] font-semibold hover:bg-white/10">Register a demo shop</Link>
          </>)}
        </div>
        {!real && <p className="mt-4 text-sm">This is the labelled demo: no passwords, nothing real is stored.</p>}
      </section>
      <section aria-label="What you get" className="grid gap-4 sm:grid-cols-3">
        {[[Store, "Run the whole shop", "Products and variants, stock with a movement log, orders from accept to delivery, and your earnings statement in one Seller Portal.", "field-sun"],
          [Percent, "See the split on every order", "The platform fee and what you receive are shown on each order before and after it ships. No surprises.", "field-gulabi"],
          [Clapperboard, "Sell through Reels", "Upload short videos, tag your own products, and shoppers can buy straight from the video once it is approved.", "field-ink"]].map(([Icon, t, b, f]) => {
          const I = Icon as typeof Store;
          return <div key={t as string} className={`${f} rounded-xl border-2 border-ink p-6`}><I className="size-7" aria-hidden /><h2 className="font-display mt-4 text-2xl leading-tight">{t as string}</h2><p className="mt-2 text-sm">{b as string}</p></div>;
        })}
      </section>
      <section aria-label="How it works" className="rounded-xl border-2 border-ink p-6 sm:p-8">
        <h2 className="font-display text-3xl">How it works</h2>
        <ol className="mt-5 grid gap-4 sm:grid-cols-4">
          {["Create an account", "Register your shop", "We review it", "List products and sell"].map((s, i) => <li key={s} className="flex items-start gap-3"><span className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink bg-sun font-bold text-sun-fg tabular-nums">{i + 1}</span><span className="pt-1 font-semibold">{s}</span></li>)}
        </ol>
        <p className="mt-5 text-sm text-muted">Every new shop is reviewed before it goes live. You can sign in and prepare your catalogue while you wait; nothing is visible to shoppers until it is approved.</p>
      </section>
    </div>
  );
}
