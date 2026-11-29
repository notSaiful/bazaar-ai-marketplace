import Link from "next/link";
import { CATEGORIES } from "@/lib/catalog";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

/** Category filter as quiet text pills (no icons): the photographs, not decoration, carry the visual weight. Scrolls sideways on phones. */
export function CategoryChips({ active, hrefFor, lang = "en" }: { active: string; hrefFor: (slug: string) => string; lang?: "en" | "hi" }) {
  const items = [{ slug: "", name: t("shop.all", lang) }, ...CATEGORIES.map((c) => ({ slug: c.slug as string, name: lang === "hi" ? c.nameHi : c.name }))];
  return (
    <nav aria-label={t("nav.categories", lang)} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
      {items.map((c) => {
        const on = c.slug === active;
        return (
          <Link key={c.slug || "all"} href={hrefFor(c.slug)} prefetch={false} aria-current={on ? "page" : undefined}
            className={cn("whitespace-nowrap rounded-full border-2 px-4 py-2 text-sm font-semibold transition", on ? "border-ink bg-sun text-sun-fg" : "border-line bg-surface text-fg hover:border-ink")}>
            {c.name}
          </Link>
        );
      })}
    </nav>
  );
}
