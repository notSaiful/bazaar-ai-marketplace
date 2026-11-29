/**
 * Parity harness: the same money scenarios run through the memory adapter and the Postgres adapter (PGlite, migrations
 * 0001-0009 applied) in lockstep. After every step the normalized state of both must be identical.
 *   npm run parity
 * Postgres is seeded from the memory store's own seed, so both start from the same sellers, prices, commission rates and stock.
 * Only orders and ledger rows created by a scenario are compared (memory also holds seeded demo history).
 */
import { randomUUID } from "node:crypto";
import * as S from "../src/lib/store";
import type { PGlite } from "@electric-sql/pglite";
import { bootDatabase } from "./db-test";
import { memoryCommerce } from "../src/lib/commerce/memory";
import { postgresCommerce } from "../src/lib/commerce/postgres";
import { isError, type CommerceStore, type CommerceSnapshot } from "../src/lib/commerce/port";
import type { OrderStatus } from "../src/lib/types";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
}

interface Env {
  store: CommerceStore;
  pid: (key: string) => string;   // product key -> native id
  sid: (key: string) => string;   // seller key -> native id
  pkey: (id: string) => string;
  skey: (id: string) => string;
  groups: Map<string, string>;    // label -> native group id
  orders: Map<string, string>;    // "label:sellerKey" -> native order id
  setStock: (productKey: string, n: number) => Promise<void>;
  setPrice: (productKey: string, paise: number) => Promise<void>;
  setSellerStatus: (sellerKey: string, status: "active" | "suspended") => Promise<void>;
}

/* ---------- seed Postgres from the memory seed ---------- */
async function seedPostgres(db: PGlite) {
  const d = S.db();
  const sellerIds = new Map<string, string>();
  const productIds = new Map<string, string>();
  for (const s of d.sellers) {
    const owner = randomUUID(), vid = randomUUID();
    await db.query("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [owner, `${s.id}@seed.test`]);
    await db.query("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,$3,$4,$5::seller_status,$6)", [vid, owner, s.name, s.slug, s.status, s.commissionBps]);
    sellerIds.set(s.id, vid);
  }
  for (const p of d.products) {
    const id = randomUUID();
    await db.query("insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status, low_stock_threshold) values ($1,$2,$3,$4,$5,$6,$7,$8::product_status,$9)",
      [id, sellerIds.get(p.sellerId), p.title, p.category, p.price, Math.max(p.mrp, p.price), p.stock, p.status, p.lowStockThreshold]);
    productIds.set(p.id, id);
  }
  return { sellerIds, productIds };
}

const rev = (m: Map<string, string>) => new Map([...m].map(([k, v]) => [v, k]));

/* ---------- normalization: native ids -> stable keys, only scenario-created rows ---------- */
async function normalize(env: Env) {
  const snap: CommerceSnapshot = await env.store.snapshot();
  const orderKey = rev(env.orders);
  const groupKey = rev(env.groups);
  const acct = (a: string) => (a.startsWith("seller_payable:") ? "seller_payable:" + env.skey(a.slice("seller_payable:".length)) : a);
  return {
    stock: Object.fromEntries(Object.entries(snap.stock).map(([id, n]) => [env.pkey(id), n]).sort()),
    groups: Object.fromEntries(snap.groups.filter((g) => groupKey.has(g.id)).map((g) => [groupKey.get(g.id)!, { total: g.total, status: g.status }]).sort()),
    orders: Object.fromEntries(snap.orders.filter((o) => orderKey.has(o.id)).map((o) => [orderKey.get(o.id)!, { status: o.status, gross: o.gross, commission: o.commission, payout: o.payout, refunded: o.refunded }]).sort()),
    ledger: snap.ledger.filter((e) => e.orderId && orderKey.has(e.orderId))
      .map((e) => `${orderKey.get(e.orderId!)}|${e.eventType}|${acct(e.account)}|D${e.debit}|C${e.credit}`).sort(),
    reconciliationDiff: snap.reconciliationDiff,
  };
}

type Outcome = { ok: boolean; note?: string };
const outcome = (r: object): Outcome => (isError(r as never) ? { ok: false } : { ok: true });

/** A scenario step: runs against one env and returns a comparable outcome. */
type Step = (env: Env) => Promise<Record<string, Outcome | unknown>>;
const buyer = { customerName: "Parity Buyer", phone: "9999999999", address: "1 Test Road", city: "Pune", pincode: "411001" };

async function checkout(env: Env, label: string, lines: [string, number][], extra: Record<string, unknown> = {}) {
  const r = await env.store.createCheckout({ ...buyer, lines: lines.map(([k, qty]) => ({ productId: env.pid(k), qty })), ...extra });
  if (isError(r)) return { ok: false as const };
  env.groups.set(label, r.group.id);
  for (const o of r.orders) env.orders.set(`${label}:${env.skey(o.sellerId)}`, o.id);
  return { ok: true as const, total: r.group.total, orders: r.orders.length, replayed: r.replayed === true };
}
const adv = async (env: Env, ord: string, to: OrderStatus, sellerKey?: string) =>
  outcome(await env.store.advanceOrder(env.orders.get(ord)!, to, sellerKey ? env.sid(sellerKey) : null));

export async function main() {
  // ----- memory side -----
  S.resetDemo();
  const seedProducts = S.db().products.filter((p) => p.status === "live").map((p) => ({ id: p.id, sellerId: p.sellerId, stock: p.stock }));
  const pick = (sid: string, minStock = 4, skip = 0) => seedProducts.filter((p) => p.sellerId === sid && p.stock >= minStock)[skip].id;
  const A = "s_rangrez", B = "s_ghar", C = "s_volt";

  const mem: Env = {
    store: memoryCommerce(), pid: (k) => k, sid: (k) => k, pkey: (k) => k, skey: (k) => k,
    groups: new Map(), orders: new Map(),
    setStock: async (k, n) => { S.db().products.find((p) => p.id === k)!.stock = n; },
    setPrice: async (k, n) => { const p = S.db().products.find((x) => x.id === k)!; p.price = n; p.mrp = Math.max(p.mrp, n); },
    setSellerStatus: async (k, st) => { S.db().sellers.find((s) => s.id === k)!.status = st; },
  };

  // ----- postgres side -----
  const t0 = Date.now();
  const db = await bootDatabase();
  const { sellerIds, productIds } = await seedPostgres(db);
  console.log(`postgres ready in ${Date.now() - t0} ms: ${sellerIds.size} vendors, ${productIds.size} products seeded from the memory store\n`);
  const pgSeller = rev(sellerIds), pgProduct = rev(productIds);
  const pg: Env = {
    store: postgresCommerce({ query: async <T,>(sql: string, params?: unknown[]) => (await db.query<T>(sql, params)).rows }),
    pid: (k) => productIds.get(k)!, sid: (k) => sellerIds.get(k)!, pkey: (id) => pgProduct.get(id)!, skey: (id) => pgSeller.get(id)!,
    groups: new Map(), orders: new Map(),
    setStock: async (k, n) => { await db.query("update products set stock = $1 where id = $2", [n, productIds.get(k)]); },
    setPrice: async (k, n) => { await db.query("update products set price_paise = $1, mrp_paise = greatest(mrp_paise, $1) where id = $2", [n, productIds.get(k)]); },
    setSellerStatus: async (k, st) => { await db.query("update vendors set status = $1::seller_status where id = $2", [st, sellerIds.get(k)]); },
  };

  const p1 = pick(A), p2 = pick(B), p3 = pick(C), p4 = pick(A, 4, 1), p5 = pick(B, 4, 1);
  const steps: [string, Step][] = [
    ["three-seller checkout reserves stock and snapshots commission", async (e) => ({ r: await checkout(e, "g1", [[p1, 1], [p2, 2], [p3, 1]]) })],
    ["payment capture posts the ledger; a replayed payment id is a no-op", async (e) => ({
      cap: outcome(await e.store.capturePayment(e.groups.get("g1")!, "pay_parity_1")),
      replay: await e.store.capturePayment(e.groups.get("g1")!, "pay_parity_1"),
    })],
    ["fulfilment: accept, pack, ship; a skipped step and another seller's order are rejected", async (e) => ({
      acc: await adv(e, `g1:${A}`, "accepted", A), pack: await adv(e, `g1:${A}`, "packed", A), ship: await adv(e, `g1:${A}`, "shipped", A),
      jump: await adv(e, `g1:${B}`, "delivered", B), wrong: await adv(e, `g1:${B}`, "accepted", A), ok: await adv(e, `g1:${B}`, "accepted", B),
    })],
    ["refund before shipping restocks and reverses commission and payout; a second refund is rejected", async (e) => ({
      r1: outcome(await e.store.refundOrder(e.orders.get(`g1:${B}`)!, "admin")), r2: outcome(await e.store.refundOrder(e.orders.get(`g1:${B}`)!, "admin")),
    })],
    ["refund after shipping does not restock", async (e) => ({ r: outcome(await e.store.refundOrder(e.orders.get(`g1:${A}`)!, "admin")) })],
    ["failed payment releases stock; a late capture on the failed group is refused", async (e) => {
      const c = await checkout(e, "g2", [[p4, 2], [p5, 1]]);
      return { c, fail: outcome(await e.store.failPayment(e.groups.get("g2")!)), late: outcome(await e.store.capturePayment(e.groups.get("g2")!, "pay_parity_late")) };
    }],
    ["last unit goes to exactly one of two buyers", async (e) => {
      await e.setStock(p3, 1);
      return { first: await checkout(e, "g3", [[p3, 1]]), second: await checkout(e, "g3b", [[p3, 1]]) };
    }],
    ["a quantity above stock is clamped to what is left", async (e) => {
      await e.setStock(p2, 2);
      return { r: await checkout(e, "g4", [[p2, 5]]) };
    }],
    ["a suspended seller's product is skipped; the rest of the cart still sells", async (e) => {
      await e.setSellerStatus(C, "suspended");
      const r = await checkout(e, "g5", [[p1, 1], [p3, 1]]);
      await e.setSellerStatus(C, "active");
      return { r };
    }],
    ["a retried checkout with the same idempotency key creates one order and reserves stock once", async (e) => {
      const lines: [string, number][] = [[p5, 1]];
      const first = await checkout(e, "g6", lines, { idempotencyKey: "idem-parity-1" });
      const gid = e.groups.get("g6");
      const again = await checkout(e, "g6dup", lines, { idempotencyKey: "idem-parity-1" });
      return { first, replayedSameGroup: again.ok && e.groups.get("g6dup") === gid, again: { ok: again.ok } };
    }],
    ["commission rounds half-up exactly on the half-paise boundary (single line, then a multi-line order)", async (e) => {
      const bps = S.db().sellers.find((x) => x.id === A)!.commissionBps;
      // smallest price above 10000 paise where price x bps leaves exactly 5000 (a .5 paise commission), for qty 1 and for qty 3
      const boundary = (qty: number) => { for (let pr = 10001; ; pr++) if ((pr * qty * bps) % 10000 === 5000) return pr; };
      await e.setStock(p1, 20); await e.setStock(p4, 20);
      await e.setPrice(p1, boundary(1)); await e.setPrice(p4, boundary(3));
      return { single: await checkout(e, "g7", [[p1, 1]]), multi: await checkout(e, "g7b", [[p4, 3], [p1, 1]]) };
    }],
    ["bad pincode, empty name and unknown products are rejected without touching stock", async (e) => ({
      pin: await checkout(e, "x1", [[p1, 1]], { pincode: "123" }),
      blocked: await checkout(e, "x2", [[p1, 1]], { pincode: "190001" }),
      name: await checkout(e, "x3", [[p1, 1]], { customerName: "  " }),
      unknown: await checkout(e, "x4", [["p_does_not_exist", 1]]),
      empty: await checkout(e, "x5", []),
    })],
  ];
  // The Postgres side addresses unknown product keys by a random uuid; the memory side by the missing key.
  const origPid = pg.pid; pg.pid = (k) => origPid(k) ?? randomUUID();

  for (const [name, step] of steps) {
    const [rm, rp] = [await step(mem), await step(pg)];
    const [nm, np] = [await normalize(mem), await normalize(pg)];
    const strip = (x: unknown) => JSON.stringify(x, (k, v) => (k === "replay" && v && typeof v === "object" ? { ok: (v as { ok?: boolean }).ok, duplicate: (v as { duplicate?: boolean }).duplicate === true } : v));
    const sameResult = strip(rm) === strip(rp);
    const sameState = JSON.stringify(nm) === JSON.stringify(np);
    check(name, sameResult && sameState && nm.reconciliationDiff === 0 && np.reconciliationDiff === 0,
      sameResult ? (sameState ? undefined : "state differs") : `results differ: memory=${strip(rm)} postgres=${strip(rp)}`);
    if (sameResult && !sameState) {
      for (const k of Object.keys(nm) as (keyof typeof nm)[]) if (JSON.stringify(nm[k]) !== JSON.stringify(np[k])) console.log(`      ${k}\n        memory   ${JSON.stringify(nm[k]).slice(0, 400)}\n        postgres ${JSON.stringify(np[k]).slice(0, 400)}`);
    }
  }

  /* ---- Postgres-only guarantees ---- */
  const g = await pg.store.createCheckout({ ...buyer, lines: [{ productId: pg.pid(pick(B, 4, 2)), qty: 1 }] });
  if (isError(g)) throw new Error(g.error);
  const before = (await db.query<{ stock: number }>("select stock from products where id = $1", [pg.pid(pick(B, 4, 2))])).rows[0].stock;
  await db.query("update order_groups set expires_at = now() - interval '1 minute' where id = $1", [g.group.id]);
  const released = (await db.query<{ n: number }>("select expire_stale_groups() as n")).rows[0].n;
  const after = (await db.query<{ stock: number }>("select stock from products where id = $1", [pg.pid(pick(B, 4, 2))])).rows[0].stock;
  const st = (await db.query<{ status: string }>("select status from order_groups where id = $1", [g.group.id])).rows[0].status;
  check("postgres: an unpaid group past its window is expired, stock restored", Number(released) >= 1 && st === "expired" && Number(after) === Number(before) + 1);
  check("postgres: capturing an expired group is refused", isError(await pg.store.capturePayment(g.group.id, "pay_after_expiry")));
  const audits = (await db.query<{ n: number }>("select count(*)::int as n from audit_log where action = 'order_refunded'")).rows[0].n;
  check("postgres: every refund left an audit row automatically", Number(audits) === 2, `audit rows=${audits}`);
  const idem = (await db.query<{ n: number }>("select count(*)::int as n from idempotency_keys")).rows[0].n;
  check("postgres: the idempotency key was stored once", Number(idem) === 1);

  await db.close();
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} parity checks passed`);
  process.exit(failed.length ? 1 : 0);
}
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) void main();
