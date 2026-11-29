# PROJECT BRIEF

**Product:** Bazaar AI, an AI-native multi-vendor marketplace: customer storefront, seller operating system, admin control centre, a correct multi-seller commerce engine, grounded AI features, and (planned) a Seller Growth Studio for campaigns, creatives, funnels and attribution.

**Origin documents:** `BRIEF.md` (hackathon build brief and the owner's "keep it MINIMALISTIC and EASY TO USE" feedback), `docs/PRD.pdf`, and the 2026 "master execution prompt" (full platform scope). Where they conflict, see `DECISIONS.md` D-09/D-10.

**Principles (from the master prompt, adopted):** AI grounded in real data with typed, authorized tools; server owns money, stock, prices; honest status for every integration (never fake a live connection); tests that actually ran; secrets never in git.

**What exists now:** a tested prototype (storefront, seller portal, admin, ledger, Hinglish search, guarded assistant, photo-to-listing, MCP/UCP endpoint, Samples video ads) running on a deterministic event-log store, plus a hardened and tested Postgres schema on Supabase that the app does not use for commerce yet.

**What does not exist yet:** real auth, Postgres-backed commerce, variants, shipments/returns/coupons/reviews tables, real payments, Growth Studio, observability stack, CI. See `IMPLEMENTATION_PLAN.md` and `PROGRESS.md`.
