#!/usr/bin/env python3
"""Regenerates docs/MEMORY_STORE_AUDIT.md: every import of the in-memory demo store, classified. Run: python3 scripts/audit-memory-store.py"""
import re, subprocess, datetime
files = subprocess.run(["grep", "-rlE", r'from "(@/lib/store|\./store|\.\./store|\.\./src/lib/store|@/lib/shared|\./shared)"|from "\.\./lib/store"', "src", "scripts"], capture_output=True, text=True).stdout.split()
def classify(f):
    try: src = open(f).read()
    except OSError: src = ""
    if f.startswith("src/app/") and "authMode()" in src and "supabase" in src: return ("dual", "real accounts run on PostgreSQL in this file; the demo store is only its demo-mode branch")
    if f.startswith("scripts/"): return ("isolated", "test/seed harness (uses the demo store as the reference or as seed source)")
    if f in ("src/components/header.tsx", "src/components/reviews.tsx"): return ("isolated", "reads the demo store only for demo-mode-only controls (role switcher, demo review form)")
    if f.startswith("src/lib/"): return ("isolated", "demo-store internals and demo-store features (demo adapter)")
    if f.startswith("src/modules/catalogue/memory"): return ("isolated", "the catalogue's demo adapter (selected only in demo/unconfigured mode)")
    if f.startswith("src/modules/"): return ("isolated", "module that deliberately wraps the demo store")
    if f.startswith("src/components/"): return ("unfinished", "component reads the demo store directly")
    if re.search(r'src/app/(seller/(products|orders|earnings|ads|onboarding|page|layout)|admin/(page|orders|ledger|sellers|layout)|checkout|pay|orders|compare|wishlist|samples|actions|api/(checkout|payments|claim|webhooks|mcp|agent|assistant|ai|seller|role|stock|cart))', f): return ("unfinished", "still on the demo store; fenced for real accounts in src/proxy.ts (MEMORY_PAGES / MEMORY_API) or demo-only")
    return ("unfinished", "needs review")
rows = sorted((f,) + classify(f) for f in files)
unf = [r for r in rows if r[1] == "unfinished"]; iso = [r for r in rows if r[1] == "isolated"]; dual = [r for r in rows if r[1] == "dual"]
out = f"""# MEMORY-STORE REFERENCE AUDIT

Generated {datetime.date.today()} by `python3 scripts/audit-memory-store.py` (scans imports of the in-memory demo store). Every reference is classified:
**isolated** = deliberately the demo adapter, demo-store internals, or a test/seed harness; **dual-mode** = application code whose real-account path is already PostgreSQL and which keeps the memory store only as its demo-mode branch; **unfinished** = application code not yet migrated to PostgreSQL.

**PostgreSQL adoption is NOT complete: {len(unf)} application files are still on the demo store.** While a path is listed in `MEMORY_PAGES` / `MEMORY_API` in `src/proxy.ts`, real accounts get a "being moved to the database" notice (or 503) instead of demo data.

Migrated so far: homepage, search, product page, shop page, cart pricing and stock APIs, `ProductCard`, Growth Studio, shop registration/approval, order history and tracking with cancellation, funnel checkout, real reviews, checkout and payment routes (dual-mode).

## Dual-mode: real accounts on PostgreSQL, demo branch on the demo store ({len(dual)})
| File | Note |
|---|---|
""" + "\n".join(f"| `{f}` | {w} |" for f, _, w in dual) + f"""

## Unfinished ({len(unf)})
| File | Why |
|---|---|
""" + "\n".join(f"| `{f}` | {w} |" for f, _, w in unf) + f"""

## Isolated demo adapter, internals and harnesses ({len(iso)})
| File | Role |
|---|---|
""" + "\n".join(f"| `{f}` | {w} |" for f, _, w in iso) + "\n"
open("docs/MEMORY_STORE_AUDIT.md", "w").write(out)
print(len(files), "files;", len(unf), "unfinished;", len(dual), "dual-mode;", len(iso), "isolated")
