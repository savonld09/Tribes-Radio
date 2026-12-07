-- Tribes Radio: database QA checks (Supabase / PostgreSQL)
-- Author: Savon "Chaama" Davis   Run: Dec 7, 2026 in Supabase SQL Editor
-- All checks are read-only (SELECT). Result on Dec 7: 8 of 8 PASS.

-- 1. Every subscription belongs to a real user (no orphans). Expect 0 rows. PASS
select s.user_id
from subscriptions s
left join auth.users u on u.id = s.user_id
where u.id is null;

-- 2. No duplicate subscriptions per user. Expect 0 rows. PASS
select user_id, count(*)
from subscriptions
group by user_id
having count(*) > 1;

-- 3. No Stripe customer linked to two subscriptions. Expect 0 rows. PASS
select stripe_customer_id, count(*)
from subscriptions
where stripe_customer_id is not null
group by stripe_customer_id
having count(*) > 1;

-- 4. Only valid statuses. Expect known values only. PASS (active 2, canceled 2)
select status, count(*) from subscriptions group by status;

-- 5. Row Level Security is enabled on every public table. Expect all true. PASS
--    (subscriptions, now_playing, feedback, active_streams)
select tablename, rowsecurity as rls_enabled
from pg_tables where schemaname = 'public';

-- 6. Review RLS policies. PASS
--    subscriptions: SELECT only where auth.uid() = user_id (listeners see only their own row;
--      confirmed by the Postman "Subscriber - own row only" test returning exactly 1 row).
--    feedback: INSERT only (anyone can send, nobody can read others' feedback).
--    active_streams, now_playing: no client policies = deny-all from the browser;
--      only the Cloudflare Worker (service role) reads/writes them.
select tablename, policyname, cmd, qual
from pg_policies where schemaname = 'public';

-- 7. One-stream limit: at most one active stream per user. Expect 0 rows. PASS
select user_id, count(*)
from active_streams
group by user_id
having count(*) > 1;

-- 8. Every active subscriber has a Stripe customer ID. Expect 0 rows. PASS
select user_id from subscriptions
where status = 'active' and stripe_customer_id is null;
