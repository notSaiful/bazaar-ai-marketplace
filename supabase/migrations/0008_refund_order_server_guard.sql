-- 0008: refund_order could never succeed for its only permitted callers.
-- 0002 guarded it with app_role() = 'admin' (a claim in an end-user JWT); 0005 then revoked EXECUTE from anon and
-- authenticated, leaving only server roles (service_role, postgres), which carry no such claim, so every call raised admin_only.
-- Guard now: a call made with an end-user JWT must be an admin; a server/service-role call (no end-user JWT) is allowed.
-- Application code is still responsible for authorizing the human admin before calling it with the service role.
create or replace function refund_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; ev text;
begin
  if coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role' and app_role() <> 'admin' then
    raise exception 'admin_only';
  end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'order_not_found'; end if;
  if o.status not in ('placed','accepted','packed','shipped','delivered') then raise exception 'not_refundable'; end if;
  ev := 'evt_refund_' || o.id;
  insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values
    (ev, 'refund', 'seller_payable:' || o.vendor_id, o.payout_paise, 0, o.id, o.vendor_id, 'refund'),
    (ev, 'refund', 'platform_commission', o.commission_paise, 0, o.id, o.vendor_id, 'refund'),
    (ev, 'refund', 'gateway_clearing', 0, o.gross_paise, o.id, o.vendor_id, 'refund');
  if o.status in ('placed','accepted','packed') then
    update products p set stock = p.stock + i.qty from order_items i where i.order_id = o.id and i.product_id = p.id;
  end if;
  update orders set status = 'refunded', refunded_paise = gross_paise where id = o.id;
  insert into order_events (order_id, status, note) values (o.id, 'refunded', 'Refunded; commission and payout reversed');
end $$;
-- Server-only, as set in 0005 (create or replace keeps the existing grants; stated again for clarity).
revoke execute on function refund_order(uuid) from public, anon, authenticated;
