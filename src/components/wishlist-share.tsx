"use client";
import { useState } from "react";
import { Check, Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { btn } from "./ui";
import { useWishlist } from "./wishlist";
import { useT } from "./lang";

/** Shared wishlist page: add every item in it to your own wishlist in one tap. */
export function SaveAllToWishlist({ ids }: { ids: string[] }) {
  const t = useT();
  const { has, toggle } = useWishlist();
  const [done, setDone] = useState(false);
  const all = ids.every((id) => has(id));
  const save = () => {
    ids.forEach((id) => { if (!has(id)) toggle(id); });
    setDone(true);
  };
  const saved = done || all;
  return (
    <button type="button" onClick={save} disabled={saved} className={cn(btn(saved ? "outline" : "primary", "md"), "h-10")}>
      {saved ? <Check className="size-4" aria-hidden /> : <Heart className="size-4" aria-hidden />}
      {saved ? t("browse.wish.savedAll") : t("browse.wish.saveAll")}
    </button>
  );
}
