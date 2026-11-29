-- RLS, tenant-isolation and ledger-integrity regression test.
-- Run against a database that has migrations 0001-0006 applied (Supabase SQL editor, `supabase db query`,
-- or the Supabase MCP execute_sql). It seeds throwaway rows, checks behaviour as each role, and ALWAYS ends
-- by raising an exception, so every row it creates is rolled back. The first line of the error is the verdict:
--   RESULT: PASS (n checks)   or   RESULT: FAIL (k of n)
do $test$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid();
  ux uuid := gen_random_uuid(); us uuid := gen_random_uuid();
  va uuid := gen_random_uuid(); vb uuid := gen_random_uuid(); vs uuid := gen_random_uuid();
  pa uuid := gen_random_uuid(); pb uuid := gen_random_uuid(); pbd uuid := gen_random_uuid(); ps uuid := gen_random_uuid();
  g uuid := gen_random_uuid(); oa uuid := gen_random_uuid(); ob uuid := gen_random_uuid();
  rep text := ''; checks int := 0; fails int := 0; n int; r boolean;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data) values
    (ua,'authenticated','authenticated','a@t.test','{}'), (ub,'authenticated','authenticated','b@t.test','{}'),
    (uc,'authenticated','authenticated','c@t.test','{}'), (us,'authenticated','authenticated','s@t.test','{}'),
    (ux,'authenticated','authenticated','x@t.test','{"role":"admin"}');
  insert into vendors (id, owner_id, name, slug, status) values
    (va,ua,'A','a-t','active'), (vb,ub,'B','b-t','active'), (vs,us,'S','s-t','suspended');
  insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status) values
    (pa,va,'PA','x',10000,10000,5,'live'), (pb,vb,'PB','x',10000,10000,1,'live'),
    (pbd,vb,'PB-draft','x',10000,10000,1,'draft'), (ps,vs,'PS','x',10000,10000,5,'live');
  insert into order_groups (id, buyer_id, total_paise) values (g, uc, 20000);
  insert into orders (id, group_id, vendor_id, gross_paise, commission_paise, payout_paise) values
    (oa,g,va,10000,1000,9000), (ob,g,vb,10000,1000,9000);

  -- ---- commerce functions (privileged path) ----
  r := capture_payment(g,'pay_1','{}');
  checks := checks + 1; if not r then fails := fails + 1; rep := rep || E'FAIL capture#1 should return true\n'; end if;
  r := capture_payment(g,'pay_1','{}');
  checks := checks + 1; if r then fails := fails + 1; rep := rep || E'FAIL duplicate webhook must be a no-op\n'; end if;
  select count(*) into n from ledger_entries where order_id in (oa,ob);
  checks := checks + 1; if n <> 6 then fails := fails + 1; rep := rep || 'FAIL ledger rows after duplicate webhook = ' || n || E' (want 6)\n'; end if;
  select difference into n from ledger_reconciliation;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || 'FAIL ledger does not reconcile: ' || n || E'\n'; end if;

  -- ---- ledger integrity ----
  begin delete from ledger_entries where order_id = oa; fails := fails + 1; rep := rep || E'FAIL ledger DELETE allowed\n';
  exception when restrict_violation then null; end; checks := checks + 1;
  begin update ledger_entries set memo = 'x' where order_id = oa; fails := fails + 1; rep := rep || E'FAIL ledger UPDATE allowed\n';
  exception when restrict_violation then null; end; checks := checks + 1;
  set constraints all immediate;  -- flush deferred balance triggers; Postgres refuses TRUNCATE while any are pending
  begin truncate ledger_entries; fails := fails + 1; rep := rep || E'FAIL ledger TRUNCATE allowed\n';
  exception when restrict_violation then null; end; checks := checks + 1;
  begin
    insert into ledger_entries (event_id,event_type,account,debit_paise,credit_paise,order_id,vendor_id) values
      ('evt_pay_'||oa,'payment_captured','platform_commission',0,1000,oa,va),
      ('evt_pay_'||oa,'payment_captured','gateway_clearing',1000,0,oa,va);
    fails := fails + 1; rep := rep || E'FAIL duplicate posting for the same event+account allowed\n';
  exception when unique_violation then null; end; checks := checks + 1;
  begin
    insert into ledger_entries (event_id,event_type,account,debit_paise,credit_paise) values ('evt_unbal','payout','x',5,0);
    set constraints all immediate;
    fails := fails + 1; rep := rep || E'FAIL unbalanced ledger event allowed\n';
  exception when raise_exception then null; end; checks := checks + 1;

  -- ---- stock reservation ----
  begin perform reserve_stock(jsonb_build_array(jsonb_build_object('product_id',ps,'qty',1)));
    fails := fails + 1; rep := rep || E'FAIL suspended vendor stock reserved\n';
  exception when raise_exception then null; end; checks := checks + 1;
  begin perform reserve_stock(jsonb_build_array(jsonb_build_object('product_id',pb,'qty',1), jsonb_build_object('product_id',pa,'qty',99)));
    fails := fails + 1; rep := rep || E'FAIL reservation succeeded although one line is short\n';
  exception when raise_exception then null; end; checks := checks + 1;
  select stock into n from products where id = pb;
  checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || 'FAIL all-or-nothing: pb stock = ' || n || E' (want 1)\n'; end if;

  -- ---- seller A ----
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from products where vendor_id = vb and status = 'draft';
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL A can see B draft products\n'; end if;
  select count(*) into n from orders where vendor_id = vb;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL A can see B orders\n'; end if;
  select count(*) into n from ledger_entries where vendor_id = vb;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL A can see B ledger\n'; end if;
  update products set price_paise = 1 where id = pb; get diagnostics n = row_count;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL A updated B product\n'; end if;
  update vendors set name = 'A2' where id = va; get diagnostics n = row_count;
  checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || E'FAIL owner cannot rename own shop\n'; end if;
  update vendors set name = 'HACK' where id = vb; get diagnostics n = row_count;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL A renamed B shop\n'; end if;
  begin update vendors set commission_bps = 0 where id = va; fails := fails + 1; rep := rep || E'FAIL owner changed own commission\n';
  exception when insufficient_privilege then null; end; checks := checks + 1;
  begin update vendors set owner_id = ub where id = va; fails := fails + 1; rep := rep || E'FAIL owner reassigned shop\n';
  exception when insufficient_privilege then null; end; checks := checks + 1;
  begin insert into vendors (owner_id,name,slug,status,commission_bps) values (ua,'Mine','mine','active',1000);
    fails := fails + 1; rep := rep || E'FAIL self-registered as active\n';
  exception when insufficient_privilege then null; end; checks := checks + 1;
  begin insert into orders (group_id,vendor_id,gross_paise,commission_paise,payout_paise) values (g,va,1,0,1);
    fails := fails + 1; rep := rep || E'FAIL seller inserted an order\n';
  exception when insufficient_privilege then null; end; checks := checks + 1;
  begin perform advance_order(ob,'accepted'); fails := fails + 1; rep := rep || E'FAIL A advanced B order\n';
  exception when raise_exception then null; end; checks := checks + 1;
  begin perform advance_order(oa,'delivered'); fails := fails + 1; rep := rep || E'FAIL invalid order jump allowed\n';
  exception when raise_exception then null; end; checks := checks + 1;
  begin perform advance_order(oa,'accepted');
  exception when others then fails := fails + 1; rep := rep || 'FAIL A could not advance own order: ' || sqlerrm || E'\n'; end; checks := checks + 1;
  select count(*) into n from orders;
  checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || 'FAIL A sees ' || n || E' orders (want 1)\n'; end if;
  execute 'reset role';

  -- ---- customer ----
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from orders;
  checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL customer sees ' || n || E' orders (want 2: own group)\n'; end if;
  select count(*) into n from ledger_entries;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL customer can see ledger\n'; end if;
  begin perform refund_order(oa); fails := fails + 1; rep := rep || E'FAIL customer called refund_order\n';
  exception when insufficient_privilege then null; end; checks := checks + 1;
  execute 'reset role';

  -- ---- admin ----
  perform set_config('request.jwt.claims', json_build_object('sub',ux,'role','authenticated','app_metadata',json_build_object('role','admin'))::text, true);
  execute 'set local role authenticated';
  update vendors set status = 'suspended', commission_bps = 1500 where id = va; get diagnostics n = row_count;
  checks := checks + 1; if n <> 1 then fails := fails + 1; rep := rep || E'FAIL admin could not suspend / set commission\n'; end if;
  select count(*) into n from orders;
  checks := checks + 1; if n <> 2 then fails := fails + 1; rep := rep || 'FAIL admin sees ' || n || E' orders (want 2)\n'; end if;
  execute 'reset role';

  -- ---- anonymous (claims explicitly cleared) ----
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
  select count(*) into n from orders;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL anon can see orders\n'; end if;
  select count(*) into n from ledger_entries;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL anon can see ledger\n'; end if;
  select count(*) into n from products where status <> 'live';
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL anon can see non-live products\n'; end if;
  select count(*) into n from products where vendor_id = vs;
  checks := checks + 1; if n <> 0 then fails := fails + 1; rep := rep || E'FAIL anon can see products of a suspended vendor\n'; end if;
  execute 'reset role';

  raise exception E'RESULT: %\n%', case when fails = 0 then 'PASS (' || checks || ' checks)' else 'FAIL (' || fails || ' of ' || checks || ')' end, rep;
end $test$;
