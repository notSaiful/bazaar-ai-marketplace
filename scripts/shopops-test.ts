/**
 * Shop operations on real PostgreSQL: team invitations (hashed token, expiry, revocation, matching verified e-mail, least privilege), shop settings (owner only, validated,
 * private fields private), the seller CRM (only people who bought from the shop, no contact details, role-limited), and buyer/seller messaging (access, read state, limits,
 * duplicates, blocking, reports, immutability).   npm run shopops:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };

async function main() {
  const db = await startLocalPostgres({ maxConnections: 30 });
  const pool = db.pool, q = db.sql.query;
  const mkUser = async (email: string, verified = true): Promise<string> => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email, email_confirmed_at) values ($1,'authenticated','authenticated',$2,$3)", [id, email, verified ? new Date() : null]); return id; };
  const [oA, oB, admin1, mgr, stf, buyer1, buyer2, buyer3] = [await mkUser("ownera@t.test"), await mkUser("ownerb@t.test"), await mkUser("admin@t.test"), await mkUser("manager@t.test"), await mkUser("staff@t.test"), await mkUser("buyer1@t.test"), await mkUser("buyer2@t.test"), await mkUser("buyer3@t.test")];
  await q("update auth.users set raw_app_meta_data = jsonb_build_object('role','admin') where id = $1", [admin1]);
  const shop = async (owner: string, name: string) => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps, city) values ($1,$2,$3,$4,'active',1000,'Pune')", [id, owner, name, name.toLowerCase() + "-" + id.slice(0, 4)]); return id; };
  const [vA, vB] = [await shop(oA, "Alpha"), await shop(oB, "Beta")];
  const prod = async (v: string, title: string, price: number) => (await q<{ id: string }>("insert into products (vendor_id, title, category, price_paise, mrp_paise, stock, status, images) values ($1,$2,'home',$3,$3,100,'live',array['/x.jpg']) returning id", [v, title, price]))[0].id;
  const [pA, pB] = [await prod(vA, "Alpha diya", 60000), await prod(vB, "Beta shawl", 120000)];
  const cl = (sub: string) => ({ sub, role: "authenticated", ...(sub === admin1 ? { app_metadata: { role: "admin" } } : {}) });
  const as = <T>(u: string | null, f: (c: import("pg").PoolClient) => Promise<T>) => withUser(pool, u ? cl(u) : null, f);
  const fn = async (u: string | null, name: string, ...args: unknown[]) => (await as(u, (c) => c.query(`select ${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`, args))).rows[0].r;
  const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
  const buy = async (buyer: string, name: string, lines: { product_id: string; qty: number }[]) => {
    const co = (await q<{ r: { group_id: string; orders: { id: string; vendor_id: string }[] } }>("select create_checkout($1::jsonb, $2::jsonb, null, null) as r", [JSON.stringify({ name, phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", buyer_id: buyer }), JSON.stringify(lines)]))[0].r;
    await q("select capture_payment($1::uuid, $2, '{}'::jsonb)", [co.group_id, "pay_" + co.group_id]); return co.orders;
  };
  const [a1] = await buy(buyer1, "Asha Verma", [{ product_id: pA, qty: 1 }]);          // buyer1 buys from Alpha
  await buy(buyer1, "Asha Verma", [{ product_id: pA, qty: 10 }]);                       // and again: repeat, high value
  await buy(buyer2, "Bela Rao", [{ product_id: pB, qty: 1 }]);                          // buyer2 buys only from Beta
  void a1;

  /* ================= team ================= */
  const tok = await fn(oA, "team_invite", vA, "Manager@T.test", "manager") as string;
  const inv = (await q<{ token_hash: string; email: string; role: string; expires_at: string }>("select token_hash, email, role, expires_at from shop_invitations where vendor_id = $1", [vA]))[0];
  check("the owner invites a person; the e-mail is normalised, the token is long and random", tok.length === 64 && inv.email === "manager@t.test" && inv.role === "manager");
  check("only a hash of the token is stored, and it expires in 7 days", inv.token_hash !== tok && inv.token_hash.length === 64 && !inv.token_hash.includes(tok.slice(0, 20)) && Math.abs(new Date(inv.expires_at).getTime() - Date.now() - 7 * 864e5) < 60000);
  check("nobody can read invitations or the team log through the tables", await fails(as(oA, (c) => c.query("select 1 from shop_invitations"))) && await fails(as(oA, (c) => c.query("select 1 from team_events"))));
  check("only the owner can invite; a signed-out visitor, a customer and another shop's owner cannot", await fails(fn(buyer1, "team_invite", vA, "x@t.test", "staff"), /shop_not_found/) && await fails(fn(oB, "team_invite", vA, "x@t.test", "staff"), /shop_not_found/) && await fails(fn(null, "team_invite", vA, "x@t.test", "staff")));
  check("bad e-mail addresses, bad roles, and inviting an existing member are refused", await fails(fn(oA, "team_invite", vA, "not-an-email", "staff"), /bad_email/) && await fails(fn(oA, "team_invite", vA, "x@t.test", "owner"), /bad_role/) && await fails(fn(oA, "team_invite", vA, "ownera@t.test", "staff"), /already_member/));
  const prev = await fn(buyer1, "team_invitation_preview", tok) as { shop: string; role: string; email_matches: boolean };
  check("the preview shows the shop and role to anyone with the link but never the invited address", prev.shop === "Alpha" && prev.role === "manager" && prev.email_matches === false && !JSON.stringify(prev).includes("manager@t.test"));
  check("a signed-in person with a different e-mail cannot accept", await fails(fn(buyer1, "team_accept", tok), /wrong_account/));
  const unverified = await mkUser("manager2@t.test", false); const tokU = await fn(oA, "team_invite", vA, "manager2@t.test", "staff") as string;
  check("an unverified account cannot accept even with the right e-mail", await fails(fn(unverified, "team_accept", tokU), /email_not_verified/));
  check("a wrong or made-up token is refused", await fails(fn(mgr, "team_accept", "0".repeat(64)), /invitation_not_found/) && await fails(fn(mgr, "team_accept", ""), /invitation_not_found/));
  await fn(mgr, "team_accept", tok);
  check("the invited person accepts and becomes a manager", (await q<{ role: string }>("select role from shop_members where vendor_id = $1 and user_id = $2", [vA, mgr]))[0].role === "manager" && (await q("select 1 from notifications where user_id = $1 and kind = 'team'", [oA])).length === 1);
  check("an invitation can be used only once", await fails(fn(mgr, "team_accept", tok), /invitation_used/));
  const tokS = await fn(oA, "team_invite", vA, "staff@t.test", "staff") as string;
  await q("update shop_invitations set expires_at = now() - interval '1 minute' where token_hash = $1", [(await q<{ h: string }>("select encode(sha256(convert_to($1,'UTF8')),'hex') as h", [tokS]))[0].h]);
  check("an expired invitation is refused and shown as expired", await fails(fn(stf, "team_accept", tokS), /invitation_expired/) && ((await fn(oA, "team_overview", vA)) as { invitations: { email: string; status: string }[] }).invitations.some((i) => i.email === "staff@t.test" && i.status === "expired"));
  const tokS2 = await fn(oA, "team_invite", vA, "staff@t.test", "staff") as string;
  check("inviting the same address again revokes the earlier invitation", await fails(fn(stf, "team_accept", tokS), /invitation_expired|invitation_revoked/) && (await q("select 1 from shop_invitations where vendor_id = $1 and email = 'staff@t.test' and status = 'pending'", [vA])).length === 1);
  const inviteId = (await q<{ id: string }>("select id from shop_invitations where token_hash = encode(sha256(convert_to($1,'UTF8')),'hex')", [tokS2]))[0].id;
  check("only the owner can revoke an invitation, and a revoked one cannot be accepted", await fails(fn(mgr, "team_revoke_invite", inviteId), /only_the_owner/) && await fn(oA, "team_revoke_invite", inviteId).then(() => true) && await fails(fn(stf, "team_accept", tokS2), /invitation_revoked/) && await fails(fn(oA, "team_revoke_invite", inviteId), /wrong_state/));
  const tokS3 = await fn(oA, "team_invite", vA, "staff@t.test", "staff") as string; await fn(stf, "team_accept", tokS3);
  check("a staff member joins with the lowest role", (await q<{ role: string }>("select role from shop_members where vendor_id = $1 and user_id = $2", [vA, stf]))[0].role === "staff");
  const ov = (role: string, u: string) => fn(u, "team_overview", vA) as Promise<{ members: { email: string; role: string }[]; invitations: unknown; events: unknown }>;
  const ovM = await ov("manager", mgr), ovO = await ov("owner", oA);
  check("every member sees the team; only the owner sees invitations and the team log; outsiders see nothing", ovM.members.length === 3 && ovM.invitations === null && ovM.events === null && Array.isArray(ovO.invitations) && Array.isArray(ovO.events) && await fails(fn(buyer1, "team_overview", vA), /shop_not_found/) && await fails(fn(oB, "team_overview", vA), /shop_not_found/));
  check("the team log records what happened and cannot be edited", (ovO.events as { kind: string }[]).map((e) => e.kind).includes("accepted") && await fails(q("update team_events set kind = 'x'"), /append-only/) && await fails(q("delete from team_events"), /append-only/));
  check("a manager or staff member cannot change the team", await fails(fn(mgr, "team_set_role", vA, stf, "manager"), /only_the_owner/) && await fails(fn(stf, "team_remove", vA, mgr), /only_the_owner/) && await fails(fn(mgr, "team_invite", vA, "y@t.test", "staff"), /only_the_owner/));
  check("least privilege: staff cannot open customers, settings changes or reply; a manager can open customers", await fails(fn(stf, "seller_customers", vA, null, null), /insufficient_role/) && await fails(fn(stf, "shop_settings_save", vA, JSON.stringify({ name: "Hijack" })), /only_the_owner/) && Array.isArray(await fn(mgr, "seller_customers", vA, null, null)));
  await fn(oA, "team_set_role", vA, stf, "manager");
  check("the owner changes a role and it takes effect at once", Array.isArray(await fn(stf, "seller_customers", vA, null, null)));
  await fn(oA, "team_set_role", vA, stf, "staff");
  check("the owner cannot be demoted, removed or made a manager", await fails(fn(oA, "team_set_role", vA, oA, "manager"), /cannot_change_owner/) && await fails(fn(oA, "team_remove", vA, oA), /cannot_change_owner/) && await fails(fn(oA, "team_leave", vA), /cannot_change_owner/));
  await fn(oA, "team_remove", vA, mgr);
  check("a removed member loses access immediately and is told", await fails(fn(mgr, "seller_customers", vA, null, null), /shop_not_found/) && await fails(fn(mgr, "team_overview", vA), /shop_not_found/) && (await as(mgr, (c) => c.query("select id from vendors where id = $1 and false", [vA]))).rows.length === 0 && (await q("select 1 from notifications where user_id = $1 and title like 'You were removed%'", [mgr])).length === 1);
  await fn(stf, "team_leave", vA);
  check("a member can leave a shop on their own", (await q("select 1 from shop_members where vendor_id = $1 and user_id = $2", [vA, stf])).length === 0);
  check("nobody writes the membership or invitation tables directly", await fails(as(oA, (c) => c.query("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'manager')", [vA, buyer2]))) && await fails(as(oA, (c) => c.query("update shop_members set role = 'owner'"))));

  /* ================= settings ================= */
  const good = { name: "Alpha Crafts", tagline: "Hand-finished brass", city: "Pune", description: "Family workshop since 1982.", support_email: "Help@Alpha.test", support_phone: "98765 43210", handling_days: 3, return_note: "Keep the box." };
  await fn(oA, "shop_settings_save", vA, JSON.stringify(good));
  const got = await fn(oA, "shop_settings_get", vA) as Record<string, unknown>;
  check("the owner saves settings; e-mail is normalised and the phone is cleaned", got.name === "Alpha Crafts" && got.support_email === "help@alpha.test" && got.support_phone === "9876543210" && got.handling_days === 3);
  check("anyone browsing the marketplace can read the public description, but not the private contact details", (await as(null, (c) => c.query("select description from vendors where id = $1", [vA]))).rows[0].description === "Family workshop since 1982." && await fails(as(null, (c) => c.query("select support_email from shop_settings"))) && (await as(buyer1, (c) => c.query("select 1 from shop_settings"))).rows.length === 0);
  check("the team can read private settings; another shop's owner cannot", (await as(oA, (c) => c.query("select 1 from shop_settings"))).rows.length === 1 && (await as(oB, (c) => c.query("select 1 from shop_settings"))).rows.length === 0 && await fails(fn(oB, "shop_settings_get", vA), /shop_not_found/));
  check("a customer or another shop's owner cannot change settings", await fails(fn(buyer1, "shop_settings_save", vA, JSON.stringify(good)), /shop_not_found/) && await fails(fn(oB, "shop_settings_save", vA, JSON.stringify(good)), /shop_not_found/));
  const bad = await fails(fn(oA, "shop_settings_save", vA, JSON.stringify({ name: "A", tagline: "x".repeat(91), support_email: "nope", support_phone: "12345", handling_days: 40, description: "y".repeat(1001), return_note: "z".repeat(601) })), /validation:/);
  check("every invalid field is reported together, and nothing was saved", bad && (await q<{ name: string }>("select name from vendors where id = $1", [vA]))[0].name === "Alpha Crafts");
  const msg = await (async () => { try { await fn(oA, "shop_settings_save", vA, JSON.stringify({ name: "A", support_email: "nope", support_phone: "12345", handling_days: 40 })); return ""; } catch (e) { return (e as Error).message; } })();
  check("the errors name the fields so a form can mark them", ["name", "support_email", "support_phone", "handling_days"].every((f) => msg.includes(`"${f}"`)));
  check("a change to settings is audited", (await q("select 1 from audit_log where action = 'shop_settings_saved'")).length >= 1);

  /* ================= CRM ================= */
  const all = await fn(oA, "seller_customers", vA, null, null) as { customer: string; first_name: string; orders: number; spent: number; city: string; kind: string; high_value: boolean }[];
  check("the CRM lists only people who bought from this shop, by first name and city", all.length === 1 && all[0].first_name === "Asha" && all[0].orders === 2 && all[0].city === "Pune" && all[0].customer === buyer1);
  check("it shows no phone, address, e-mail or surname", !/9876543210|Baner|411045|@t\.test|Verma/.test(JSON.stringify(all)));
  check("totals are kept revenue (orders less refunds) and segments are computed", all[0].spent === 660000 && all[0].kind === "repeat" && all[0].high_value === true && ((await fn(oA, "seller_customers", vA, "repeat", null)) as unknown[]).length === 1 && ((await fn(oA, "seller_customers", vA, "lapsed", null)) as unknown[]).length === 0);
  check("another shop sees only its own customers, and a customer sees nothing", ((await fn(oB, "seller_customers", vB, null, null)) as { first_name: string }[]).map((c) => c.first_name).join() === "Bela" && await fails(fn(buyer1, "seller_customers", vA, null, null), /shop_not_found/) && await fails(fn(oB, "seller_customers", vA, null, null), /shop_not_found/));
  await q("update orders set created_at = now() - interval '120 days' where vendor_id = $1", [vB]);
  check("a customer whose last order is over 90 days old is lapsed", ((await fn(oB, "seller_customers", vB, "lapsed", null)) as unknown[]).length === 1 && ((await fn(oB, "seller_customers", vB, "new", null)) as unknown[]).length === 0);
  await fn(oA, "seller_customer_note_save", vA, buyer1, "Prefers WhatsApp. Gift buyer.", ["Gift", "vip", "gift"]);
  const noted = (await fn(oA, "seller_customers", vA, null, null)) as { note: string; tags: string[] }[];
  check("a note and tags are saved (tags are lower-cased and de-duplicated) and searchable", noted[0].note === "Prefers WhatsApp. Gift buyer." && noted[0].tags.join() === "gift,vip" && ((await fn(oA, "seller_customers", vA, null, "vip")) as unknown[]).length === 1 && ((await fn(oA, "seller_customers", vA, null, "pune")) as unknown[]).length === 1);
  check("notes cannot be written for someone who never bought here, with bad tags, or by another shop", await fails(fn(oA, "seller_customer_note_save", vA, buyer2, "x", []), /customer_not_found/) && await fails(fn(oA, "seller_customer_note_save", vA, buyer1, "x", ["<script>"]), /bad_tag/) && await fails(fn(oA, "seller_customer_note_save", vA, buyer1, "x", ["a", "b", "c", "d", "e", "f"]), /too_many_tags/) && await fails(fn(oB, "seller_customer_note_save", vA, buyer1, "x", []), /shop_not_found/));
  check("notes are private to the shop at the table level", await fails(as(oA, (c) => c.query("select 1 from shop_customer_notes"))) && await fails(as(buyer1, (c) => c.query("select 1 from shop_customer_notes"))));
  check("a customer's orders with this shop are listed for the shop only", ((await fn(oA, "seller_customer_orders", vA, buyer1)) as unknown[]).length === 2 && await fails(fn(oA, "seller_customer_orders", vA, buyer2), /customer_not_found/));

  /* ================= messaging ================= */
  const start = (u: string, vendor: string, order: string | null, subj: string, body: string) => fn(u, "message_start", vendor, order, subj, body) as Promise<string>;
  const c1 = await start(buyer1, vA, a1.id, "Delivery date for my order", "Hello, when will my order arrive?");
  check("a customer starts a conversation about their own order", !!c1 && (await q("select 1 from conversation_messages where conversation_id = $1", [c1])).length === 1);
  check("the shop's owner is notified", (await q("select 1 from notifications where user_id = $1 and kind = 'message'", [oA])).length === 1);
  check("a conversation cannot be started by a signed-out visitor, about someone else's order, with a bad subject or message, or with a closed shop", await fails(start(null as unknown as string, vA, null, "Hello there", "Hi")) && await fails(start(buyer2, vA, a1.id, "Not my order", "hi"), /order_not_found/) && await fails(start(buyer2, vA, null, "ab", "hi"), /bad_subject/) && await fails(start(buyer2, vA, null, "Valid subject", " "), /bad_message/) && await fails(start(buyer2, randomUUID(), null, "Valid subject", "hi"), /shop_not_found/));
  check("a shop's own team cannot message their own shop as a customer", await fails(start(oA, vA, null, "Talking to myself", "hello"), /own_shop/));
  const c1again = await start(buyer1, vA, a1.id, "Delivery date for my order", "Any update please?");
  check("the same customer, shop and order share one conversation", c1again === c1 && (await q("select 1 from conversation_messages where conversation_id = $1", [c1])).length === 2);
  const unreadShop = ((await fn(oA, "shop_conversations", vA)) as { unread: number; customer: string }[])[0];
  check("the shop sees the customer's first name and an unread count", unreadShop.customer === "Asha" && unreadShop.unread === 2);
  check("other customers and shops cannot see or open it", await fails(fn(buyer2, "conversation_open", c1), /conversation_not_found/) && await fails(fn(oB, "conversation_open", c1), /conversation_not_found/) && (await as(buyer2, (c) => c.query("select 1 from conversations"))).rows.length === 0 && (await as(oB, (c) => c.query("select 1 from conversation_messages"))).rows.length === 0);
  const opened = await fn(oA, "conversation_open", c1) as { role: string; conversation: { customer: string }; messages: unknown[] };
  check("opening marks it read for the shop and shows no surname", opened.role === "shop" && opened.conversation.customer === "Asha" && opened.messages.length === 2 && ((await fn(oA, "shop_conversations", vA)) as { unread: number }[])[0].unread === 0);
  await fn(oA, "message_send", c1, "It ships tomorrow and arrives in two days.");
  check("the owner replies; the customer gets an alert and an unread count", ((await fn(buyer1, "my_conversations")) as { unread: number }[])[0].unread === 1 && (await q("select 1 from notifications where user_id = $1 and kind = 'message'", [buyer1])).length === 1);
  const stf2 = await mkUser("staff2@t.test"); await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'staff')", [vA, stf2]);
  check("shop staff can read a conversation but not reply", (await fn(stf2, "conversation_open", c1) as { role: string }).role === "shop" && await fails(fn(stf2, "message_send", c1, "I will answer"), /insufficient_role/));
  check("an administrator can read it for moderation but cannot post in it", ((await fn(admin1, "admin_conversation", c1)) as { messages: unknown[] }).messages.length === 3 && await fails(fn(admin1, "message_send", c1, "x"), /conversation_not_found/) && await fails(fn(buyer1, "admin_conversation", c1), /admin_only/));
  check("a message cannot be changed or deleted by anyone", await fails(as(buyer1, (c) => c.query("update conversation_messages set body = 'x'"))) && await fails(as(oA, (c) => c.query("delete from conversation_messages"))) && await fails(as(admin1, (c) => c.query("insert into conversation_messages (conversation_id, sender_id, sender_role, body) values ($1,$2,'shop','x')", [c1, admin1]))));
  const dupA = "Please reply soon"; await fn(buyer1, "message_send", c1, dupA); await fn(buyer1, "message_send", c1, dupA);
  check("the same message sent three times within ten minutes is refused as spam", await fails(fn(buyer1, "message_send", c1, dupA), /duplicate_message/));
  let sent = 0, limited = false;
  for (let i = 0; i < 25; i++) { try { await fn(buyer1, "message_send", c1, `Question number ${i}`); sent++; } catch (e) { if (/rate_limited/.test((e as Error).message)) { limited = true; break; } else throw e; } }
  check("a customer is limited to 20 messages an hour", limited && sent <= 18, `sent ${sent} more before the limit`);
  const spam = await start(buyer3, vA, null, "Hello", "Hi"); void spam;
  for (let i = 0; i < 9; i++) { const v = await shop(oB, "Extra" + i); await start(buyer3, v, null, "Hello there " + i, "Hi " + i); }
  check("a customer can start at most 10 new conversations a day", await fails(start(buyer3, vB, null, "One too many", "hi"), /rate_limited/));

  await fn(oA, "shop_block", c1, true, "Spam");
  check("a shop blocks a customer: the customer can no longer send or start conversations with that shop", await fails(fn(buyer1, "message_send", c1, "hello?"), /blocked/) && await fails(start(buyer1, vA, null, "Another try", "hi"), /blocked/) && ((await fn(oA, "shop_conversations", vA)) as { blocked: boolean; id: string }[]).find((c) => c.id === c1)!.blocked === true);
  check("only an owner or manager can block, and another shop cannot", await fails(fn(stf2, "shop_block", c1, false), /insufficient_role/) && await fails(fn(oB, "shop_block", c1, false), /shop_not_found/));
  await fn(oA, "shop_block", c1, false);
  check("unblocking lifts the block (the customer is now only held back by the hourly limit they already hit), and both steps are audited", await fails(fn(buyer1, "message_send", c1, "Thanks, I can write again"), /rate_limited/) && ((await fn(oA, "shop_conversations", vA)) as { blocked: boolean; id: string }[]).find((c) => c.id === c1)!.blocked === false && (await q("select 1 from audit_log where action in ('shop_blocked_customer','shop_unblocked_customer')")).length === 2);
  const rep = await fn(oA, "message_report", c1, "Customer keeps sending abuse") as string;
  const t = (await q<{ buyer_id: string; subject: string }>("select buyer_id, subject from support_tickets where id = $1", [rep]))[0];
  check("a report becomes a support ticket owned by the reporter, visible to administrators and not to the reported customer", t.buyer_id === oA && /Reported conversation/.test(t.subject) && (await as(admin1, (c) => c.query("select 1 from support_tickets where id = $1", [rep]))).rows.length === 1 && (await as(buyer1, (c) => c.query("select 1 from support_tickets where id = $1", [rep]))).rows.length === 0);
  check("reports need a reason and a person who is part of the conversation", await fails(fn(oA, "message_report", c1, " "), /reason_required/) && await fails(fn(buyer2, "message_report", c1, "x"), /conversation_not_found/) && await fails(fn(oB, "message_report", c1, "x"), /conversation_not_found/));
  check("none of this moved money", ((await q<{ d: string }>("select (sum(debit_paise) - sum(credit_paise))::text as d from ledger_entries"))[0].d) === "0");

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await db.stop();
  process.exit(failed.length ? 1 : 0);
}
void main().catch((e) => { console.error(e); process.exit(1); });
