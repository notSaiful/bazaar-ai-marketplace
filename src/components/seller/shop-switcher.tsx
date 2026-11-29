"use client";
import { useRef } from "react";
import { usePathname } from "next/navigation";
import { switchShopAction } from "@/app/seller/products/editor-actions";
import { inputCls } from "@/components/ui";

/** Shown only to people who work in more than one shop. */
export function ShopSwitcher({ shops, current }: { shops: { id: string; name: string }[]; current: string }) {
  const form = useRef<HTMLFormElement>(null); const path = usePathname();
  return (
    <form ref={form} action={switchShopAction} className="flex items-center gap-2 text-sm">
      <input type="hidden" name="back" value={path.startsWith("/seller/products/") && path !== "/seller/products/new" ? "/seller/products" : path} />
      <label className="text-muted" htmlFor="shop-switch">Shop</label>
      <select id="shop-switch" name="shop" defaultValue={current} onChange={() => form.current?.requestSubmit()} className={`${inputCls} h-8 w-auto`}>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <noscript><button className="text-sm underline">Switch</button></noscript>
    </form>
  );
}
