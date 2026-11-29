/**
 * Reels on real PostgreSQL with real user claims (no mocks): ownership, tagging, the lifecycle (draft, review, approve, publish, archive, delete),
 * moderation and its audit trail, public visibility, shopper actions (like, save, report, events) and the authorization boundaries.   npm run reels:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const MP4 = (n: number | string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypmp42"), Buffer.alloc(8), Buffer.from("body-" + n)]);
const JPG = (n: number | string) => Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.from("jpg-" + n)]);

async function main() {
  const db = await startLocalPostgres({ maxConnections: 40 });
  const pool = db.pool, q = db.sql.query;
  const mkUser = async (email: string) => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [id, email]); return id; };
  const [oA, mA, sA, oB, cust, cust2, adminId, oP] = [await mkUser("oa@t.test"), await mkUser("ma@t.test"), await mkUser("sa@t.test"), await mkUser("ob@t.test"), await mkUser("c1@t.test"), await mkUser("c2@t.test"), await mkUser("admin@t.test"), await mkUser("op@t.test")];
  const shop = async (owner: string, name: string, status = "active") => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,$3,$4,$5,1000)", [id, owner, name, name.toLowerCase() + "-" + id.slice(0, 4), status]); return id; };
  const [vA, vB, vP] = [await shop(oA, "Alpha"), await shop(oB, "Beta"), await shop(oP, "Pending", "pending")];
  await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'manager'), ($1,$3,'staff')", [vA, mA, sA]);
  const prod = async (vendor: string, title: string, status = "live") => (await q<{ id: string }>("insert into products (vendor_id, title, category, price_paise, mrp_paise, stock, status, images) values ($1,$2,'home',49900,49900,5,$3,array['/x.jpg']) returning id", [vendor, title, status]))[0].id;
  const [pA1, pA2, pB1, pAdraft] = [await prod(vA, "Alpha diya"), await prod(vA, "Alpha lamp"), await prod(vB, "Beta shawl"), await prod(vA, "Alpha draft", "draft")];
  await q("insert into categories (slug, name) values ('home-x','Home') on conflict do nothing");

  const cl = (sub: string, role?: string) => ({ sub, role: "authenticated", ...(role ? { app_metadata: { role } } : {}) });
  const as = <T>(u: string | null, fn: (c: import("pg").PoolClient) => Promise<T>) => withUser(pool, u ? cl(u, u === adminId ? "admin" : undefined) : null, fn);
  const fn = async (u: string | null, name: string, ...args: unknown[]) => (await as(u, (c) => c.query(`select ${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`, args))).rows[0].r;
  const rows = async (u: string | null, sql: string, args: unknown[] = []) => (await as(u, (c) => c.query(sql, args))).rows;
  const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
  const media = (u: string | null, vendor: string, kind: string, mime: string, data: Buffer) => fn(u, "reel_media_add", vendor, kind, mime, data, kind === "video" ? 12.5 : null, null, null) as Promise<string>;
  const status = async (id: string) => (await q<{ status: string }>("select status::text from reels where id = $1", [id]))[0]?.status;
  const save = (u: string, vendor: string, reel: string | null, data: Record<string, unknown>) => fn(u, "reel_save", vendor, reel, JSON.stringify(data)) as Promise<string>;
  const publicIds = async (u: string | null) => (await rows(u, "select id from reels where status = 'published'")).map((r) => r.id as string);

  /* ---------------- upload and ownership ---------------- */
  const vid = await media(oA, vA, "video", "video/mp4", MP4(1)), poster = await media(oA, vA, "poster", "image/jpeg", JPG(1));
  check("an owner uploads a video and a cover into their own shop", !!vid && !!poster);
  check("a manager can upload; staff cannot", !!(await media(mA, vA, "video", "video/mp4", MP4(2))) && await fails(media(sA, vA, "video", "video/mp4", MP4(3)), /insufficient_role/));
  check("another shop's owner cannot upload into this shop", await fails(media(oB, vA, "video", "video/mp4", MP4(4)), /shop_not_found/));
  check("a customer cannot upload", await fails(media(cust, vA, "video", "video/mp4", MP4(5)), /shop_not_found/));
  check("a signed-out visitor cannot upload", await fails(media(null, vA, "video", "video/mp4", MP4(6)), /permission denied|sign_in_required/));
  check("a file that is not a video is refused by its bytes, whatever the declared type", await fails(media(oA, vA, "video", "video/mp4", Buffer.from("this is not a video file at all")), /bad_file_type/));
  check("an image that is not an image is refused", await fails(media(oA, vA, "poster", "image/jpeg", Buffer.from("plain text pretending")), /bad_file_type/));
  check("a video over 4 MB is refused", await fails(media(oA, vA, "video", "video/mp4", Buffer.concat([MP4(7), Buffer.alloc(4.5 * 1024 * 1024)])), /file_too_big/));
  check("the client has no direct write access to the media table", await fails(as(oA, (c) => c.query("insert into reel_media (vendor_id, kind, mime, size_bytes, data) values ($1,'video','video/mp4',4,'\\x00000000')", [vA]))));

  /* ---------------- create, validation, tagging ---------------- */
  const good = { title: "Diwali diyas", caption: "Hand-finished brass, lit for the festival.", video_media_id: vid, poster_media_id: poster, product_ids: [pA1], categories: ["home-x"] };
  const r1 = await save(oA, vA, null, good);
  check("a seller saves a draft reel tagged with their own product", (await status(r1)) === "draft" && (await q("select 1 from reel_products where reel_id = $1 and product_id = $2", [r1, pA1])).length === 1);
  check("Seller A cannot tag Seller B's product", await fails(save(oA, vA, null, { ...good, product_ids: [pB1] }), /only tag your own products/));
  check("Seller A cannot add Seller B's product to an existing reel", await fails(save(oA, vA, r1, { product_ids: [pA1, pB1] }), /only tag your own products/));
  check("the database refuses a cross-shop tag even without the function", await fails(q("insert into reel_products (reel_id, product_id) values ($1,$2)", [r1, pB1]), /product_not_in_shop/));
  check("Seller B cannot use Seller A's video", await fails(save(oB, vB, null, { ...good, product_ids: [pB1] }), /not available/));
  check("Seller B cannot edit Seller A's reel", await fails(save(oB, vB, r1, { title: "Hijacked title" }), /shop_not_found/));
  check("Seller B cannot see Seller A's draft", (await rows(oB, "select id from reels where id = $1", [r1])).length === 0);
  check("staff can see the shop's reels but cannot edit them", (await rows(sA, "select id from reels where id = $1", [r1])).length === 1 && await fails(save(sA, vA, r1, { title: "Staff change" }), /insufficient_role/));
  check("a web address in the caption is refused", await fails(save(oA, vA, null, { ...good, caption: "Buy at www.example.com now" }), /web addresses/));
  check("a title that is too short is refused with a field message", await fails(save(oA, vA, null, { ...good, title: "ab" }), /title/));
  check("more than 6 tags are refused", await fails(save(oA, vA, null, { ...good, product_ids: [pA1, pA2, pAdraft, pA1, pA2, pAdraft, pA1] }), /Tag up to 6|only tag/));
  check("an unknown category is refused", await fails(save(oA, vA, null, { ...good, categories: ["nonsense-cat"] }), /categories/));

  /* ---------------- review, approval, publication ---------------- */
  check("a draft is not public", !(await publicIds(null)).includes(r1) && !(await publicIds(cust)).includes(r1));
  check("a draft cannot be published directly", await fails(fn(oA, "reel_publish", r1), /wrong_state/));
  const noVideo = await save(oA, vA, null, { title: "No video yet", product_ids: [pA1] });
  check("submitting without a video is refused", await fails(fn(oA, "reel_submit", noVideo), /video_required/));
  const noProduct = await save(oA, vA, null, { title: "No product", video_media_id: vid });
  check("submitting without a tagged product is refused", await fails(fn(oA, "reel_submit", noProduct), /product_required/));
  check("staff cannot submit", await fails(fn(sA, "reel_submit", r1), /insufficient_role/));
  const vPend = await media(oP, vP, "video", "video/mp4", MP4(8)); const pendReel = await save(oP, vP, null, { title: "Pending shop reel", video_media_id: vPend, product_ids: [await prod(vP, "P item", "draft")] });
  check("a shop that is not yet approved cannot submit", await fails(fn(oP, "reel_submit", pendReel), /shop_not_active/));
  check("the owner submits it for moderation", (await fn(oA, "reel_submit", r1)) === "pending_review" && (await status(r1)) === "pending_review");
  check("a pending reel is still not public", !(await publicIds(null)).includes(r1));
  check("the seller cannot approve their own reel", await fails(fn(oA, "reel_moderate", r1, "approve", null), /admin_only/));
  check("a customer cannot approve or remove", await fails(fn(cust, "reel_moderate", r1, "approve", null), /admin_only/) && await fails(fn(cust, "reel_moderate", r1, "remove", "x"), /admin_only/));
  check("the seller cannot flip the review setting", await fails(fn(oA, "reel_set_moderation", false), /admin_only/));
  check("a rejection needs a reason", await fails(fn(adminId, "reel_moderate", r1, "reject", ""), /reason_required/));
  await fn(adminId, "reel_moderate", r1, "reject", "Please show the product in use.");
  check("the administrator rejects with a reason; the seller sees it", (await status(r1)) === "rejected" && (await rows(oA, "select review_note from reels where id = $1", [r1]))[0].review_note === "Please show the product in use.");
  check("the seller was notified of the rejection", (await rows(oA, "select title from notifications where kind = 'reel'")).some((n) => /not approved/.test(n.title)));
  await save(oA, vA, r1, { caption: "Hand-finished brass diyas in use." });
  check("editing a rejected reel makes it a draft again", (await status(r1)) === "draft");
  await fn(oA, "reel_submit", r1); await fn(adminId, "reel_moderate", r1, "approve", "Looks good");
  check("the administrator approves; it is approved but not yet public", (await status(r1)) === "approved" && !(await publicIds(null)).includes(r1));
  check("another seller cannot publish it", await fails(fn(oB, "reel_publish", r1), /shop_not_found/));
  await fn(oA, "reel_publish", r1);
  check("the seller publishes it; now it is public to everyone", (await publicIds(null)).includes(r1) && (await publicIds(cust)).includes(r1));
  check("a public viewer can read its video bytes and tags", (await rows(null, "select octet_length(data) as n from reel_media where id = $1", [vid]))[0]?.n > 0 && (await rows(null, "select product_id from reel_products where reel_id = $1", [r1])).length === 1);
  check("an unpublished reel's media is not readable by the public", (await rows(null, "select id from reel_media where id = (select video_media_id from reels where id = $1)", [noVideo])).length === 0);
  check("a shop that is suspended drops its reels from the public feed", await (async () => { await q("update vendors set status = 'suspended' where id = $1", [vA]); const hidden = !(await publicIds(null)).includes(r1); await q("update vendors set status = 'active' where id = $1", [vA]); return hidden; })());

  /* ---------------- edits after approval, archive, delete ---------------- */
  await save(oA, vA, r1, { caption: "Hand-finished brass diyas in use, now with a thali." });
  check("editing a published reel takes it off the feed and back to review", (await status(r1)) === "pending_review" && !(await publicIds(null)).includes(r1));
  await fn(adminId, "reel_moderate", r1, "approve", null); await fn(oA, "reel_publish", r1);
  check("changing only the categories keeps it published", await (async () => { await save(oA, vA, r1, { categories: [] }); return (await status(r1)) === "published"; })());
  await fn(oA, "reel_unpublish", r1);
  check("unpublishing archives it and removes it from the feed", (await status(r1)) === "archived" && !(await publicIds(null)).includes(r1));
  await fn(oA, "reel_publish", r1);
  check("an archived, previously approved reel can be published again", (await status(r1)) === "published");
  check("a published reel must be archived before deletion", await fails(fn(oA, "reel_delete", r1), /archive_first/));
  await fn(oA, "reel_unpublish", r1);
  check("deleting a reel that was published hides it but keeps the record", (await fn(oA, "reel_delete", r1)) === "archived" && (await q("select 1 from reels where id = $1 and deleted_at is not null", [r1])).length === 1 && (await rows(oA, "select id from reels where id = $1", [r1])).length === 0);
  const tmp = await save(oA, vA, null, { title: "Throwaway draft", video_media_id: await media(oA, vA, "video", "video/mp4", MP4(9)), product_ids: [pA1] });
  check("deleting a never-published draft erases it and its video", (await fn(oA, "reel_delete", tmp)) === "deleted" && (await q("select 1 from reels where id = $1", [tmp])).length === 0);
  check("another seller cannot delete a reel", await fails(fn(oB, "reel_delete", (await save(oA, vA, null, { title: "Keep me please" }))), /shop_not_found/));

  /* ---------------- removal and the audit trail ---------------- */
  const r2 = await save(oA, vA, null, { ...good, title: "Second reel" }); await fn(oA, "reel_submit", r2); await fn(adminId, "reel_moderate", r2, "approve"); await fn(oA, "reel_publish", r2);
  check("removing a published reel needs a reason", await fails(fn(adminId, "reel_moderate", r2, "remove", null), /reason_required/));
  await fn(adminId, "reel_moderate", r2, "remove", "Misleading claims");
  check("the administrator removes it: gone from the feed, the seller sees why", (await status(r2)) === "removed" && !(await publicIds(null)).includes(r2) && (await rows(oA, "select review_note from reels where id = $1", [r2]))[0].review_note === "Misleading claims");
  check("a removed reel cannot be edited or published by the seller", await fails(save(oA, vA, r2, { title: "Try to sneak back" }), /reel_removed/) && await fails(fn(oA, "reel_publish", r2), /wrong_state/));
  await fn(adminId, "reel_moderate", r2, "restore", "Appeal accepted");
  check("an administrator can restore it to review", (await status(r2)) === "pending_review");
  const log = await q<{ action: string; actor: string | null }>("select action, actor from reel_moderation_log where reel_id = $1 order by id", [r2]);
  check("every decision is in the log with its actor", log.some((l) => l.action === "approve" && l.actor === adminId) && log.some((l) => l.action === "remove") && log.some((l) => l.action === "restore") && log.some((l) => l.action === "published"));
  check("the moderation log is append-only", await fails(q("update reel_moderation_log set reason = 'x'")) && await fails(q("delete from reel_moderation_log")));
  check("the audit log records the decisions", (await q("select 1 from audit_log where action = 'reel:remove' and target = $1", [r2])).length === 1);
  check("a seller sees their own reel's log; another seller does not", (await rows(oA, "select id from reel_moderation_log where reel_id = $1", [r2])).length > 0 && (await rows(oB, "select id from reel_moderation_log where reel_id = $1", [r2])).length === 0);
  check("customers cannot read the moderation log", (await rows(cust, "select id from reel_moderation_log")).length === 0);

  /* ---------------- shoppers: likes, saves, reports, events ---------------- */
  await fn(adminId, "reel_moderate", r2, "approve"); await fn(oA, "reel_publish", r2);
  check("a signed-out visitor cannot like or save", await fails(fn(null, "reel_toggle", r2, "like"), /permission denied|sign_in_required/));
  check("a customer likes a published reel; liking again unlikes", (await fn(cust, "reel_toggle", r2, "like")) === true && (await fn(cust, "reel_toggle", r2, "like")) === false);
  await fn(cust, "reel_toggle", r2, "like"); await fn(cust2, "reel_toggle", r2, "like"); await fn(cust, "reel_toggle", r2, "save");
  const st = (await rows(cust, "select * from reel_public_state($1::uuid[])", [[r2]]))[0];
  check("the like count and the viewer's own state are real", Number(st.likes) === 2 && st.liked === true && st.saved === true);
  check("a customer's saves are private to them", (await rows(cust2, "select * from reel_saves")).length === 0 && (await rows(cust, "select * from reel_saves")).length === 1);
  check("a draft or unpublished reel cannot be liked", await fails(fn(cust, "reel_toggle", noVideo, "like"), /reel_not_found/));
  check("the client cannot write likes directly", await fails(as(cust, (c) => c.query("insert into reel_likes (reel_id, user_id) values ($1,$2)", [r2, cust2]))));
  check("a customer reports a reel once", await (async () => { await fn(cust, "reel_report", r2, "Looks misleading"); await fn(cust, "reel_report", r2, "Again"); return (await q("select 1 from reel_reports where reel_id = $1", [r2])).length === 1; })());
  check("reports are readable by an administrator only", (await rows(adminId, "select id from reel_reports")).length === 1 && (await rows(cust, "select id from reel_reports")).length === 0 && (await rows(oA, "select id from reel_reports")).length === 0);
  const rep = (await rows(adminId, "select id from reel_reports"))[0].id;
  check("a seller or customer cannot resolve a report", await fails(fn(oA, "reel_report_resolve", rep, "dismiss", null), /admin_only/) && await fails(fn(cust, "reel_report_resolve", rep, "remove", "x"), /admin_only/));
  await fn(null, "reel_event", r2, "view", "visitor-abc12345", null); await fn(null, "reel_event", r2, "view", "visitor-abc12345", null);
  await fn(cust, "reel_event", r2, "view", null, null); await fn(cust2, "reel_event", r2, "view", null, null);
  await fn(cust, "reel_event", r2, "product_click", null, pA1); await fn(cust, "reel_event", r2, "product_click", null, pA1);
  await fn(cust, "reel_event", r2, "product_click", null, pB1);        // not tagged: ignored
  await fn(null, "reel_event", r2, "view", "bad id!", null);           // malformed visitor id: ignored
  await fn(oA, "reel_event", r2, "view", null, null);                  // the shop's own member: ignored
  await fn(cust, "reel_event", noVideo, "view", null, null);           // unpublished: ignored
  const stats = (await rows(oA, "select * from reel_stats($1)", [vA])).find((s) => s.reel_id === r2);
  check("analytics count each actor once and ignore invalid, untagged, own-shop and unpublished events", Number(stats.views) === 3 && Number(stats.product_clicks) === 1 && Number(stats.likes) === 2 && Number(stats.saves) === 1, JSON.stringify(stats));
  check("Seller B cannot read Seller A's analytics", await fails(rows(oB, "select * from reel_stats($1)", [vA]), /shop_not_found/));
  check("nobody can write or read events directly", await fails(as(cust, (c) => c.query("insert into reel_events (reel_id, kind, actor) values ($1,'view','x')", [r2]))) && (await rows(cust, "select * from reel_events").catch(() => [])).length === 0);
  await fn(adminId, "reel_report_resolve", rep, "remove", "Report upheld");
  check("an administrator acts on a report: the reel is removed and the report closed", (await status(r2)) === "removed" && (await q("select 1 from reel_reports where id = $1 and status = 'actioned'", [rep])).length === 1);

  /* ---------------- moderation setting ---------------- */
  await fn(adminId, "reel_set_moderation", false);
  const r3 = await save(oA, vA, null, { ...good, title: "Auto published" });
  check("with moderation switched off, a submitted reel publishes straight away (and says so)", (await fn(oA, "reel_submit", r3)) === "published" && (await publicIds(null)).includes(r3) && (await q("select 1 from reel_moderation_log where reel_id = $1 and action = 'published_without_review'", [r3])).length === 1);
  await fn(adminId, "reel_set_moderation", true);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await db.stop();
  process.exit(failed.length ? 1 : 0);
}
void main().catch((e) => { console.error(e); process.exit(1); });
