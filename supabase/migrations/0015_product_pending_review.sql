-- 0015: the "waiting for marketplace approval" product state (LOCAL/DEV ONLY until the hosted environment is confirmed).
-- A new enum value cannot be used in the transaction that adds it, so it lives in its own migration; 0016 uses it.
alter type product_status add value if not exists 'pending_review';
