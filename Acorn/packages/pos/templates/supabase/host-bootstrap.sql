-- __APP_NAME__ host bootstrap — the host's first migration AFTER the Acorn POS baseline.
-- (Acorn POS template: rendered once by `npx acorn-pos render`; then it is yours.)
--
-- 1. The roles table the module's default RolesSource reads (profiles.id → role) and
--    the trigger that gives every invited account a profile. Public signup is disabled
--    in the Supabase dashboard; accounts are invited there and promoted to owner here:
--      update profiles set role = 'owner' where id = '<user uuid>';
-- 2. The module's settings row, so the SQL and lib/acorn-pos.ts agree on the business
--    zone and day mode. The TS config only drives copy; the row is what the functions read.

do $$ begin
  create type user_role as enum ('owner', 'cashier');
exception when duplicate_object then null;
end $$;

create table if not exists profiles (
  id           uuid primary key references auth.users on delete cascade,
  role         user_role   not null default 'cashier',   -- least privilege by default
  display_name text,
  created_at   timestamptz not null default now()
);
alter table profiles enable row level security;   -- no policies: read server-side only
-- Explicit, not default privileges (see the baseline's grants file): the server role reads
-- and writes roles; the browser roles never touch the table.
revoke select, insert, update, delete on table profiles from public, anon, authenticated;
grant select, insert, update, delete on table profiles to service_role;

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end $$;
revoke all on function handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- Accounts that already exist get a profile too (cashier until promoted).
insert into profiles (id) select id from auth.users on conflict (id) do nothing;

update acorn_pos_settings
   set time_zone = '__TIME_ZONE__', business_day_mode = '__BUSINESS_DAY_MODE__', updated_at = now()
 where id = 1;
