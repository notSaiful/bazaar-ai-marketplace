"use client";
import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useT } from "./lang";
import { readIsDark, subscribeTheme, writeThemePref } from "./theme-store";

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribeTheme, readIsDark, () => false);
  const t = useT();
  return (
    <button
      aria-label={t("theme.toggle")}
      className="grid size-10 place-items-center rounded-full border-2 border-ink bg-surface transition hover:bg-sun hover:text-sun-fg"
      onClick={() => writeThemePref(dark ? "light" : "dark")}
    >
      {dark ? <Sun className="size-5" /> : <Moon className="size-5" />}
    </button>
  );
}
