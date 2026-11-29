-- Privacy regression test (migration 0007): buyers and anonymous users must never read seller commission,
-- payout, bank, tax or other sellers' settlement data. Always ends in a deliberate exception (nothing persists);
-- the first line of the error is the verdict: "RESULT: PASS (n checks)" or "RESULT: FAIL (k of n)".
do $test$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid(); ux uuid := gen_random_uuid();
  va uuid := gen_random_uuid(); vb uuid := gen_random_uuid(); pa uuid := gen_random_uuid(); pb uuid := gen_random_uuid();
  g uuid := gen_random_uuid(); oa uuid := gen_random_uuid(); ob uuid := gen_random_uuid(); ia uuid := gen_random_uuid();
  rep text := ''; checks int := 0; fails int := 0; n int; r boolean; c bigint;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data) values
    (ua,'authenticated','authenticated','a@t.test','{}'),(ub,'authenticated','authenticated','b@t.test','{}'),
    (uc,'authenticated','authenticated','c@t.test','{}'),(ux,'authenticated','authenticated','x@t.test','{"role":"admin"}');
  insert into vendors (id, owner_id, name, slug, status, bank_last4, gstin) values
    (va,ua,'A','a-t','active','1234','27AAAAA0000A1Z5'),(vb,ub,'B','b-t','active','9999','29BBBBB1111B1Z5');
  insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status) values
    (pa,va,'PA','x',10000,10000,5,'live'),(pb,vb,'PB','x',10000,10000,5,'live');
  insert into order_groups (id, buyer_id, total_paise) values (g, uc, 20000);
  insert into orders (id, group_id, vendor_id, gross_paise, commission_paise, payout_paise) values
    (oa,g,va,10000,1000,9000),(ob,g,vb,10000,1000,9000);
  insert into order_items (id, order_id, product_id, title, qty, unit_price_paise, line_total_paise, commission_bps, commission_paise)
    values (ia,oa,pa,'PA',1,10000,10000,1000,1000);

  -- triggers keep the private tables in sync; commerce functions (definer) still work
  select count(*) into n from vendor_private;          checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL vendor_private sync rows=' || n || E'\n'; end if;
  select count(*) into n from order_settlements;       checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL order_settlements sync rows=' || n || E'\n'; end if;
  select count(*) into n from order_item_settlements;  checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || 'FAIL item settlements sync rows=' || n || E'\n'; end if;
  r := capture_payment(g,'pay_1','{}');                checks := checks + 1; if not r then fails := fails + 1; rep := rep || E'FAIL capture_payment broke\n'; end if;
  begin perform refund_order(oa);                      -- privileged path (server/service role, migration 0008)
    select refunded_paise into c from orders where id = oa; checks := checks + 1; if c <> 10000 then fails := fails + 1; rep := rep || E'FAIL refund_order did not refund\n'; end if;
  exception when others then checks := checks + 1; fails := fails + 1; rep := rep || 'FAIL refund_order on privileged path: ' || sqlerrm || E'\n'; end;
  select count(*) into n from ledger_entries where event_id = 'evt_refund_' || oa; checks := checks + 1; if n <> 3 then fails := fails + 1; rep := rep || 'FAIL refund ledger rows=' || n || E'\n'; end if;
  select difference into n from ledger_reconciliation; checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL ledger unbalanced after refund\n'; end if;
  begin perform refund_order(oa); checks := checks + 1; fails := fails + 1; rep := rep || E'FAIL double refund allowed\n'; exception when raise_exception then checks := checks + 1; end;
  update orders set settled = true where id = ob;
  select settled::int into n from order_settlements where order_id = ob; checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || E'FAIL settlement sync after update\n'; end if;
  update vendors set bank_last4 = '0000' where id = va;
  select count(*) into n from vendor_private where vendor_id = va and bank_last4 = '0000'; checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || E'FAIL vendor_private sync after update\n'; end if;

  -- buyer
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform commission_paise from orders; fails := fails + 1; rep := rep || E'FAIL buyer reads orders.commission_paise\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform payout_paise from orders; fails := fails + 1; rep := rep || E'FAIL buyer reads orders.payout_paise\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform settled from orders; fails := fails + 1; rep := rep || E'FAIL buyer reads orders.settled\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform * from orders; fails := fails + 1; rep := rep || E'FAIL buyer select * on orders\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform commission_paise from order_items; fails := fails + 1; rep := rep || E'FAIL buyer reads order_items.commission_paise\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform commission_bps from order_items; fails := fails + 1; rep := rep || E'FAIL buyer reads order_items.commission_bps\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  select count(*) into n from orders where id is not null; checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL buyer cannot read allowed order columns rows=' || n || E'\n'; end if;
  select count(*) into n from order_settlements;      checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL buyer sees settlements\n'; end if;
  select count(*) into n from order_item_settlements; checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL buyer sees item settlements\n'; end if;
  select count(*) into n from vendor_private;         checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL buyer sees vendor_private\n'; end if;
  select count(*) into n from ledger_entries;         checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL buyer sees ledger\n'; end if;
  begin perform bank_last4 from vendors; fails := fails + 1; rep := rep || E'FAIL buyer reads vendors.bank_last4\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform refund_order(oa); fails := fails + 1; rep := rep || E'FAIL buyer called refund_order\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  execute 'reset role';

  -- seller A: own settlements only
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from order_settlements;                        checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || 'FAIL A sees ' || n || E' settlements (want 1)\n'; end if;
  select count(*) into n from order_settlements where vendor_id = vb;   checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL A sees B settlements\n'; end if;
  select count(*) into n from order_item_settlements where vendor_id = vb; checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL A sees B item settlements\n'; end if;
  select count(*) into n from vendor_private;                           checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || 'FAIL A sees ' || n || E' vendor_private rows (want own 1)\n'; end if;
  select count(*) into n from vendor_private where vendor_id = vb;      checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL A sees B private data\n'; end if;
  select commission_paise into c from order_settlements where order_id = oa; checks := checks + 1; if c <> 1000 then fails := fails + 1; rep := rep || E'FAIL A cannot read own commission\n'; end if;
  update vendors set name = 'A2' where id = va; get diagnostics n = row_count; checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || E'FAIL owner cannot rename own shop after 0007\n'; end if;
  begin insert into order_settlements (order_id, vendor_id, commission_paise, payout_paise) values (oa, va, 0, 10000); fails := fails + 1; rep := rep || E'FAIL seller inserted a settlement\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin update order_settlements set commission_paise = 0; fails := fails + 1; rep := rep || E'FAIL seller edited settlements\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin update vendor_private set commission_bps = 0; fails := fails + 1; rep := rep || E'FAIL seller edited vendor_private\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  execute 'reset role';

  -- anonymous
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
  begin perform bank_last4 from vendors; fails := fails + 1; rep := rep || E'FAIL anon reads vendors.bank_last4\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform gstin from vendors; fails := fails + 1; rep := rep || E'FAIL anon reads vendors.gstin\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform commission_bps from vendors; fails := fails + 1; rep := rep || E'FAIL anon reads vendors.commission_bps\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform razorpay_account_id from vendors; fails := fails + 1; rep := rep || E'FAIL anon reads vendors.razorpay_account_id\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform 1 from vendor_private; fails := fails + 1; rep := rep || E'FAIL anon reads vendor_private\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform 1 from order_settlements; fails := fails + 1; rep := rep || E'FAIL anon reads order_settlements\n'; exception when insufficient_privilege then null; end; checks := checks + 1;
  select count(*) into n from vendors where status = 'active'; checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL anon cannot read public vendor columns rows=' || n || E'\n'; end if;
  select count(*) into n from products;                       checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL anon cannot read live products rows=' || n || E'\n'; end if;
  execute 'reset role';

  -- admin sees everything through RLS
  perform set_config('request.jwt.claims', json_build_object('sub',ux,'role','authenticated','app_metadata',json_build_object('role','admin'))::text, true);
  execute 'set local role authenticated';
  select count(*) into n from order_settlements; checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL admin sees ' || n || E' settlements (want 2)\n'; end if;
  select count(*) into n from vendor_private;    checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL admin sees ' || n || E' vendor_private rows (want 2)\n'; end if;
  execute 'reset role';

  raise exception E'RESULT: %\n%', case when fails = 0 then 'PASS (' || checks || ' checks)' else 'FAIL (' || fails || ' of ' || checks || ')' end, rep;
end $test$;
