-- ============================================================================
-- Campus Drugs Mart - ONE-TIME Supabase setup (run ONCE on a FRESH project)
-- ============================================================================
-- HOW: Supabase dashboard -> SQL Editor -> New query -> paste ALL of this
-- file -> Run. If you see any red error, stop and fix that part first.
-- This file was assembled from the project's migration files in this order:
--   000_app_state, 0002_app_state_rls, 0001_init,
--   200, 201, 202, 203, 204, 206, 207
-- Every table gets Row Level Security; only the server-side
-- service_role key can read/write. The anon key can never touch admin data.
-- NOTE: 0001_init is NOT re-runnable - run this once on an empty database.
-- ============================================================================

-- ============================================================================
-- FILE: 000_app_state.sql
-- ============================================================================
-- App state for the JSONB-backed adapter. A single row holds the whole state;
-- writes use optimistic compare-and-swap on `version` so multiple app instances
-- cannot overwrite each other's orders.
create table if not exists app_state (
  id boolean primary key default true check (id),
  data jsonb not null,
  version integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into app_state (id, data, version)
values (true, '{}'::jsonb, 0)
on conflict (id) do nothing;


-- ============================================================================
-- FILE: 0002_app_state_rls.sql
-- ============================================================================
-- ============================================================================
-- 0002_app_state_rls.sql
-- Row Level Security for public.app_state (D-037). 000_app_state.sql creates
-- the single-row JSONB state table with no RLS, no policies and no grant
-- restrictions, so its safety depended entirely on the live project's
-- grants. This migration closes that gap: RLS on, all access revoked from
-- anon/authenticated, service_role only (mirrors the 200/201 pattern).
--
-- FILE ONLY: never applied to a remote database by agents. Apply with the
-- owner/operator at staging as the postgres/service_role connection (see
-- BUILD/STAGING_SETUP.md section 1).
--
-- Ordering: runs BEFORE any app data/seed rows are inserted; the adapter's
-- first write happens only after this migration. Idempotent on re-run.
-- ============================================================================

alter table public.app_state enable row level security;

-- The app server uses service_role. No public/anon access: no policies are
-- created for anon/authenticated on purpose.
revoke all on table public.app_state from anon, authenticated;
grant all on table public.app_state to service_role;

drop policy if exists app_state_service_role_all on public.app_state;
create policy app_state_service_role_all
  on public.app_state
  for all
  to service_role
  using (true)
  with check (true);


-- ============================================================================
-- FILE: 0001_init.sql
-- ============================================================================
-- ============================================================================
-- Campus Drugs Mart - initial schema (M1)
-- Target: Supabase PostgreSQL 15+
--
-- NOT YET APPLIED. There are no Supabase credentials yet (see PROJECT_BRIEF.md
-- Part E). This file is the reviewed foundation; the Supabase adapter is wired
-- up in M2 and will be tested against a real project before anything claims to
-- work in production.
--
-- Design rules enforced here:
--   * money is integer paise, never numeric/float rupees
--   * order rows snapshot their own prices (order_items.unit_price)
--   * payment_mode can only be 'cod'
--   * tracking tokens are stored as sha256 hashes only
--   * the delivery OTP is stored as a scrypt hash plus an AES-GCM sealed copy
--     (sealed copy is only ever opened for the holder of the tracking token)
-- ============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------- enums -----
create type gender_t as enum ('boys', 'girls');
create type handoff_t as enum ('gate', 'room');
create type payment_mode_t as enum ('cod');
create type order_status_t as enum (
  'prescription_review',
  'placed',
  'accepted',
  'packing',
  'out_for_delivery',
  'arrived',
  'delivered',
  'cancelled',
  'rejected'
);
create type prescription_status_t as enum ('pending', 'approved', 'rejected');
create type role_t as enum ('admin', 'staff');
create type notification_channel_t as enum ('whatsapp', 'web_push', 'in_app');
create type notification_status_t as enum ('pending', 'sent', 'failed', 'skipped');
create type actor_t as enum ('customer', 'staff', 'admin', 'system');

-- ------------------------------------------------------------- profiles -----
-- One row per Supabase Auth user (staff and admin only; customers never sign in).
create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 2 and 80),
  role role_t not null default 'staff',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table employees (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references profiles (id) on delete set null,
  name text not null check (char_length(name) between 2 and 80),
  phone text not null check (phone ~ '^\+?[0-9]{10,15}$'),
  whatsapp_number text not null check (whatsapp_number ~ '^[0-9]{10,15}$'),
  email text,
  active boolean not null default true,
  -- staff sign in with phone + 6-digit PIN (owner decision); scrypt hash only
  pin_hash text not null,
  pin_updated_at timestamptz not null default now(),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  session_version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Admin is app-level: password + TOTP, not a customer/Supabase Auth session.
create table admin_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  totp_secret text not null,
  totp_enabled boolean not null default true,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  session_version integer not null default 0,
  created_at timestamptz not null default now()
);

create table employee_shifts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees (id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  device_note text
);
create index employee_shifts_employee_idx on employee_shifts (employee_id, started_at desc);

-- ----------------------------------------------------------- catalogue -----
create table categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  blurb text not null default '',
  image_url text,
  sort_order integer not null default 0,
  active boolean not null default true
);

create table products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null check (char_length(name) between 2 and 120),
  category_id uuid not null references categories (id) on delete restrict,
  description text not null default '',
  price integer not null check (price >= 0),          -- paise
  mrp integer not null check (mrp >= 0),              -- paise
  image_url text,
  unit text not null default '',
  in_stock boolean not null default true,
  stock_qty integer not null default 0 check (stock_qty >= 0),
  is_bestseller boolean not null default false,
  rx_required boolean not null default false,
  is_placeholder boolean not null default false,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_price_lte_mrp check (price <= mrp)
);
create index products_category_idx on products (category_id) where archived = false;
create index products_bestseller_idx on products (is_bestseller) where archived = false;
create index products_created_idx on products (created_at desc) where archived = false;

create table hostels (
  id text primary key check (id ~ '^[BG][1-4]$'),
  name text not null,
  gender gender_t not null,
  active boolean not null default true,
  room_delivery_enabled boolean not null default false,
  default_handoff handoff_t not null default 'gate',
  floors integer not null default 4 check (floors between 1 and 12),
  room_min integer not null default 101 check (room_min > 0),
  room_max integer not null default 520 check (room_max >= room_min),
  sort_order integer not null default 0
);

create table settings (
  id boolean primary key default true check (id),      -- single row
  shop_name text not null default 'Campus Drugs Mart',
  tagline text not null default '',
  address text not null default '',
  hours_label text not null default 'Open 24/7',
  phone text not null default '+918485828689',
  whatsapp text not null default '+918485828689',
  pharmacist_phone text not null default '+918485828689',
  support_note text not null default '',
  delivery_fee integer not null default 0 check (delivery_fee >= 0),
  delivery_fee_percent numeric not null default 0 check (delivery_fee_percent >= 0 and delivery_fee_percent <= 100),
  ordering_open boolean not null default true,
  maintenance_mode boolean not null default false,
  announcement text not null default '',
  eta_options integer[] not null default '{5,10,15,20}',
  prescription_sla_minutes integer not null default 15,
  updated_at timestamptz not null default now()
);

-- --------------------------------------------------------------- orders -----
create table orders (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  tracking_token_hash text not null unique check (char_length(tracking_token_hash) = 64),

  customer_name text not null check (char_length(customer_name) between 2 and 60),
  customer_phone text not null check (customer_phone ~ '^[6-9][0-9]{9}$'),

  hostel_id text not null references hostels (id) on delete restrict,
  handoff handoff_t not null,
  floor integer check (floor between 0 and 11),
  room text check (room ~ '^[0-9]{3,4}$'),

  status order_status_t not null default 'placed',
  subtotal integer not null check (subtotal >= 0),
  delivery_fee integer not null default 0 check (delivery_fee >= 0),
  total integer not null check (total >= 0),
  payment_mode payment_mode_t not null default 'cod',

  otp_hash text not null,
  otp_sealed text not null,
  otp_attempts integer not null default 0 check (otp_attempts >= 0),
  otp_locked_at timestamptz,
  otp_verified_at timestamptz,
  otp_override_by uuid references profiles (id),
  otp_override_reason text,

  prescription_id uuid,
  employee_id uuid references employees (id) on delete set null,

  eta_minutes integer check (eta_minutes between 1 and 240),
  eta_set_at timestamptz,
  eta_due_at timestamptz,

  cash_collected integer check (cash_collected >= 0),
  cash_collected_at timestamptz,

  idempotency_key text not null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  placed_at timestamptz,
  accepted_at timestamptz,
  packing_at timestamptz,
  out_for_delivery_at timestamptz,
  arrived_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,

  -- room handoff must carry a floor and a room; gate handoff must not
  constraint orders_handoff_shape check (
    (handoff = 'room' and floor is not null and room is not null)
    or (handoff = 'gate' and floor is null and room is null)
  ),
  -- an override always needs a reason
  constraint orders_override_reason check (
    otp_override_by is null or (otp_override_reason is not null and char_length(otp_override_reason) >= 3)
  ),
  -- delivered only with a verified OTP or a recorded override
  constraint orders_delivered_guard check (
    status <> 'delivered'
    or otp_verified_at is not null
    or otp_override_by is not null
  )
);
create index orders_status_idx on orders (status, created_at desc);
create index orders_employee_idx on orders (employee_id, status);
create index orders_phone_idx on orders (customer_phone);
create index orders_created_idx on orders (created_at desc);

create table order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders (id) on delete cascade,
  product_id uuid references products (id) on delete set null,
  name text not null,
  unit text not null default '',
  unit_price integer not null check (unit_price >= 0),
  mrp integer not null check (mrp >= 0),
  qty integer not null check (qty between 1 and 20),
  line_total integer not null check (line_total >= 0),
  rx_required boolean not null default false,
  unique (order_id, product_id)
);
create index order_items_order_idx on order_items (order_id);

create table order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders (id) on delete cascade,
  from_status order_status_t,
  to_status order_status_t not null,
  actor actor_t not null,
  actor_id text,
  note text,
  created_at timestamptz not null default now()
);
create index order_events_order_idx on order_events (order_id, created_at);

create table prescriptions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders (id) on delete set null,
  storage_path text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 5242880),
  status prescription_status_t not null default 'pending',
  reviewed_by uuid references profiles (id),
  review_notes text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index prescriptions_status_idx on prescriptions (status, created_at);

alter table orders
  add constraint orders_prescription_fk
  foreign key (prescription_id) references prescriptions (id) on delete set null;

create table cash_collections (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references orders (id) on delete cascade,
  employee_id uuid references employees (id) on delete set null,
  amount_due integer not null check (amount_due >= 0),
  amount_collected integer not null check (amount_collected >= 0),
  collected_at timestamptz not null default now()
);

create table notification_logs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders (id) on delete cascade,
  channel notification_channel_t not null,
  dedupe_key text not null unique,
  status notification_status_t not null default 'pending',
  attempts integer not null default 0,
  last_error text,
  payload text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references profiles (id),
  action text not null,
  target_table text,
  target_id text,
  detail jsonb not null default '{}'::jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index admin_audit_logs_created_idx on admin_audit_logs (created_at desc);

create table blocked_phones (
  phone text primary key check (phone ~ '^[6-9][0-9]{9}$'),
  reason text not null,
  blocked_by uuid references profiles (id),
  created_at timestamptz not null default now()
);

create table idempotency_keys (
  scope text not null,
  key text not null,
  request_hash text not null,
  order_id uuid references orders (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (scope, key)
);

-- ------------------------------------------------------------- triggers -----
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger products_touch before update on products
  for each row execute function set_updated_at();
create trigger orders_touch before update on orders
  for each row execute function set_updated_at();
create trigger employees_touch before update on employees
  for each row execute function set_updated_at();
create trigger settings_touch before update on settings
  for each row execute function set_updated_at();
create trigger notification_logs_touch before update on notification_logs
  for each row execute function set_updated_at();

-- ============================================================================
-- Row Level Security
--
-- Customers never authenticate. The browser may read the public catalogue, but
-- every order write and every private read goes through a Next.js route using
-- the service-role key. Staff/admin screens use their Supabase session and are
-- additionally checked server-side (never by hiding buttons).
-- ============================================================================
alter table profiles enable row level security;
alter table admin_users enable row level security;
alter table employees enable row level security;
alter table employee_shifts enable row level security;
alter table categories enable row level security;
alter table products enable row level security;
alter table hostels enable row level security;
alter table settings enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
alter table order_events enable row level security;
alter table prescriptions enable row level security;
alter table cash_collections enable row level security;
alter table notification_logs enable row level security;
alter table admin_audit_logs enable row level security;
alter table blocked_phones enable row level security;
alter table idempotency_keys enable row level security;

-- public catalogue (read-only, active rows only)
create policy "catalogue readable" on categories
  for select to anon, authenticated using (active = true);
create policy "products readable" on products
  for select to anon, authenticated using (archived = false);
create policy "hostels readable" on hostels
  for select to anon, authenticated using (active = true);
create policy "settings readable" on settings
  for select to anon, authenticated using (true);

-- own profile only
create policy "own profile" on profiles
  for select to authenticated using (id = auth.uid());

-- staff can see their own employee row
create policy "own employee row" on employees
  for select to authenticated using (profile_id = auth.uid());

-- staff can read orders assigned to them; admins read everything
create policy "staff orders" on orders
  for select to authenticated using (
    exists (
      select 1 from profiles p
      where p.id = auth.uid()
        and p.active = true
        and (
          p.role = 'admin'
          or exists (
            select 1 from employees e
            where e.profile_id = p.id and e.id = orders.employee_id
          )
        )
    )
  );

create policy "staff order items" on order_items
  for select to authenticated using (
    exists (
      select 1 from orders o
      join profiles p on p.id = auth.uid()
      where o.id = order_items.order_id
        and p.active = true
        and (
          p.role = 'admin'
          or exists (select 1 from employees e where e.profile_id = p.id and e.id = o.employee_id)
        )
    )
  );

create policy "staff order events" on order_events
  for select to authenticated using (
    exists (
      select 1 from orders o
      join profiles p on p.id = auth.uid()
      where o.id = order_events.order_id
        and p.active = true
        and (
          p.role = 'admin'
          or exists (select 1 from employees e where e.profile_id = p.id and e.id = o.employee_id)
        )
    )
  );

-- prescriptions: admins only. Staff never see prescription images.
create policy "admin prescriptions" on prescriptions
  for select to authenticated using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.active = true and p.role = 'admin')
  );

create policy "admin audit" on admin_audit_logs
  for select to authenticated using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.active = true and p.role = 'admin')
  );

-- No INSERT/UPDATE/DELETE policies are defined on purpose: all writes go through
-- the service role inside Next.js route handlers, which validate every field.
-- admin_users intentionally has NO read policy either: password hashes and TOTP
-- secrets must never be readable by any browser session.

-- ============================================================================
-- Seed: hostels + settings (catalogue rows are inserted by the admin panel or
-- supabase/seed.sql once the owner supplies real products)
-- ============================================================================
insert into hostels (id, name, gender, room_delivery_enabled, default_handoff, floors, room_min, room_max, sort_order) values
  ('B1', 'Boys Hostel B1', 'boys',  true,  'room', 5, 101, 520, 1),
  ('B2', 'Boys Hostel B2', 'boys',  true,  'room', 5, 101, 520, 2),
  ('B3', 'Boys Hostel B3', 'boys',  true,  'room', 5, 101, 520, 3),
  ('B4', 'Boys Hostel B4', 'boys',  true,  'room', 5, 101, 520, 4),
  ('G1', 'Girls Hostel G1', 'girls', false, 'gate', 4, 101, 420, 5),
  ('G2', 'Girls Hostel G2', 'girls', false, 'gate', 4, 101, 420, 6),
  ('G3', 'Girls Hostel G3', 'girls', false, 'gate', 4, 101, 420, 7)
on conflict (id) do nothing;

insert into settings (id) values (true) on conflict (id) do nothing;


-- ============================================================================
-- FILE: 200_counter_inventory.sql
-- ============================================================================
-- ============================================================================
-- 200_counter_inventory.sql
-- Counter / stock ledger / billing schema for Campus Drugs Mart.
--
-- FILE ONLY: never applied to a remote database by agents. Apply with the CA
-- and pharmacist sign-off in docs/counter/GO-LIVE-CHECKLIST.md.
--
-- Conventions
--  - Money: integer paise (bigint). Never floats.
--  - Time: timestamptz (UTC); display in Asia/Kolkata at the edge.
--  - Ledger rows are append-only: no UPDATE/DELETE policies, corrections are
--    new reversing movements.
--  - All functions are SECURITY DEFINER with a pinned search_path and are
--    EXECUTE-revoked from anon/authenticated (service_role only) because the
--    app server is the only caller.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.counter_items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  category_id uuid null,
  hsn text not null check (hsn ~ '^[0-9]{4,8}$'),
  gst_rate_bps integer not null check (gst_rate_bps between 0 and 2800),
  mrp_paise bigint not null check (mrp_paise > 0),
  cost_paise bigint not null default 0 check (cost_paise >= 0),
  supplier_id uuid null,
  reorder_level integer not null default 10 check (reorder_level >= 0),
  shelf_life_days integer null check (shelf_life_days is null or shelf_life_days > 0),
  is_active boolean not null default true,
  is_prescription_required boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.counter_item_barcodes (
  code text primary key check (code ~ '^[0-9A-Za-z]{4,40}$'),
  item_id uuid not null references public.counter_items(id) on delete restrict,
  label text null
);
create index if not exists idx_counter_barcodes_item on public.counter_item_barcodes(item_id);

create table if not exists public.counter_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text null,
  email text null,
  address text null,
  lead_time_days integer not null default 1 check (lead_time_days >= 0),
  is_active boolean not null default true
);

create table if not exists public.counter_stock_movements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.counter_items(id) on delete restrict,
  movement_type text not null check (movement_type in
    ('sale','return','goods_received','adjustment','damage','stock_count','reserve','release','reserve_convert')),
  quantity_delta integer not null,
  reserved_delta integer not null default 0,
  ref_type text null,
  ref_id text null,
  batch_id uuid null,
  unit_cost_paise bigint null,
  reason text null,
  actor_id text not null,
  created_at timestamptz not null default now(),
  check (quantity_delta <> 0 or reserved_delta <> 0)
);
create index if not exists idx_movements_item_created on public.counter_stock_movements(item_id, created_at desc);
create index if not exists idx_movements_ref on public.counter_stock_movements(ref_type, ref_id);

create table if not exists public.counter_batches (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.counter_items(id) on delete restrict,
  batch_no text not null,
  expiry_date date not null,
  received_qty integer not null check (received_qty > 0),
  remaining_qty integer not null check (remaining_qty >= 0),
  cost_paise bigint not null default 0,
  supplier_id uuid null references public.counter_suppliers(id),
  received_at timestamptz not null default now()
);
create index if not exists idx_batches_item_expiry on public.counter_batches(item_id, expiry_date);

create table if not exists public.counter_cash_sessions (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  cashier_id text not null,
  opening_cash_paise bigint not null check (opening_cash_paise >= 0),
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz null,
  counted_cash_paise bigint null,
  expected_cash_paise bigint null,
  variance_paise bigint null,
  closed_by text null,
  notes text null
);
-- Only one open session per device, enforced by the database.
create unique index if not exists uq_cash_session_open_per_device
  on public.counter_cash_sessions(device_id) where status = 'open';

create table if not exists public.counter_invoice_blocks (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  prefix text not null check (prefix ~ '^[A-Z0-9]{1,8}$'),
  fy_label text not null check (fy_label ~ '^[0-9]{4}-[0-9]{2}$'),
  start_seq integer not null check (start_seq > 0),
  end_seq integer not null check (end_seq >= start_seq),
  next_seq integer not null,
  created_at timestamptz not null default now(),
  unique (device_id, fy_label, start_seq),
  check (next_seq between start_seq and end_seq + 1)
);
create index if not exists idx_invoice_blocks_lookup on public.counter_invoice_blocks(device_id, fy_label, start_seq desc);

create table if not exists public.counter_sales (
  id uuid primary key default gen_random_uuid(),
  client_uuid text not null unique,
  invoice_number text not null unique,
  device_id text not null,
  cashier_id text not null,
  subtotal_paise bigint not null,
  line_discount_paise bigint not null default 0,
  bill_discount_paise bigint not null default 0,
  taxable_paise bigint not null,
  cgst_paise bigint not null,
  sgst_paise bigint not null,
  round_off_paise bigint not null,
  total_paise bigint not null check (total_paise >= 0),
  payment_mode text not null check (payment_mode in ('cash','upi_manual')),
  cash_received_paise bigint null,
  change_paise bigint null,
  customer_name text null,
  customer_phone text null,
  notes text null,
  status text not null default 'finalized' check (status in ('finalized','voided')),
  voided_by text null,
  void_reason text null,
  synced_from_offline boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_sales_created on public.counter_sales(created_at desc);
create index if not exists idx_sales_device on public.counter_sales(device_id, created_at desc);

create table if not exists public.counter_sale_lines (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.counter_sales(id) on delete restrict,
  item_id uuid not null references public.counter_items(id) on delete restrict,
  name_snapshot text not null,
  hsn_snapshot text not null,
  quantity integer not null check (quantity > 0),
  mrp_paise bigint not null,
  unit_price_paise bigint not null,
  discount_paise bigint not null default 0,
  gst_rate_bps integer not null,
  taxable_paise bigint not null,
  cgst_paise bigint not null,
  sgst_paise bigint not null,
  line_total_paise bigint not null,
  batch_id uuid null references public.counter_batches(id)
);
create index if not exists idx_sale_lines_sale on public.counter_sale_lines(sale_id);

create table if not exists public.counter_credit_notes (
  id uuid primary key default gen_random_uuid(),
  credit_note_number text not null unique,
  sale_id uuid not null references public.counter_sales(id) on delete restrict,
  invoice_number text not null,
  amount_paise bigint not null check (amount_paise > 0),
  reason text not null,
  actor_id text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.counter_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id text not null,
  actor_role text not null check (actor_role in ('owner','manager','cashier')),
  action text not null,
  entity_type text not null,
  entity_id text not null,
  summary text not null,
  metadata jsonb null,
  ip_address text null,
  created_at timestamptz not null default now()
);
create index if not exists idx_counter_audit_created on public.counter_audit_logs(created_at desc);

create table if not exists public.counter_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_number text not null unique,
  supplier_id uuid not null references public.counter_suppliers(id),
  status text not null default 'draft' check (status in ('draft','approved','sent','received','cancelled')),
  lines jsonb not null,
  total_cost_paise bigint not null default 0,
  created_by text not null,
  approved_by text null,
  notes text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Derived stock view (current stock = sum of movements, never stored)
-- ---------------------------------------------------------------------------

create or replace view public.counter_stock_levels as
select
  i.id as item_id,
  coalesce(sum(m.quantity_delta), 0)::integer as on_hand,
  coalesce(sum(m.reserved_delta), 0)::integer as reserved,
  (coalesce(sum(m.quantity_delta), 0) - coalesce(sum(m.reserved_delta), 0))::integer as available
from public.counter_items i
left join public.counter_stock_movements m on m.item_id = i.id
group by i.id;

-- ---------------------------------------------------------------------------
-- Atomic functions (service_role only)
-- ---------------------------------------------------------------------------

-- Applies one ledger movement after validating stock invariants.
create or replace function public.apply_stock_movement(
  p_item_id uuid,
  p_movement_type text,
  p_quantity_delta integer,
  p_reserved_delta integer,
  p_ref_type text,
  p_ref_id text,
  p_batch_id uuid,
  p_reason text,
  p_actor_id text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_on_hand integer;
  v_reserved integer;
  v_id uuid;
begin
  -- Lock the item row so concurrent movements serialise per item.
  perform 1 from counter_items where id = p_item_id for update;
  if not found then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;

  select coalesce(sum(quantity_delta),0), coalesce(sum(reserved_delta),0)
    into v_on_hand, v_reserved
    from counter_stock_movements where item_id = p_item_id;

  if v_on_hand + p_quantity_delta < 0 then
    raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001';
  end if;
  if v_reserved + p_reserved_delta < 0 then
    raise exception 'RESERVATION_CONFLICT' using errcode = 'P0001';
  end if;
  if p_reserved_delta > 0 and (v_on_hand - v_reserved) < p_reserved_delta then
    raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001';
  end if;
  if p_movement_type in ('adjustment','damage','stock_count') and coalesce(trim(p_reason),'') = '' then
    raise exception 'REASON_REQUIRED' using errcode = 'P0001';
  end if;

  insert into counter_stock_movements
    (item_id, movement_type, quantity_delta, reserved_delta, ref_type, ref_id, batch_id, reason, actor_id)
  values
    (p_item_id, p_movement_type, p_quantity_delta, p_reserved_delta, p_ref_type, p_ref_id, p_batch_id, p_reason, p_actor_id)
  returning id into v_id;

  return v_id;
end;
$$;

-- Reserves stock for an online order (all-or-nothing across items).
create or replace function public.reserve_stock(
  p_order_id text,
  p_lines jsonb,
  p_actor_id text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_line jsonb;
  v_item uuid;
  v_qty integer;
begin
  if exists (
    select 1 from counter_stock_movements
     where ref_type = 'online_order' and ref_id = p_order_id and reserved_delta > 0
  ) then
    raise exception 'RESERVATION_CONFLICT' using errcode = 'P0001';
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_item := (v_line->>'itemId')::uuid;
    v_qty := (v_line->>'quantity')::integer;
    if v_qty is null or v_qty <= 0 then
      raise exception 'INVALID_QUANTITY' using errcode = 'P0001';
    end if;
    perform public.apply_stock_movement(v_item, 'reserve', 0, v_qty, 'online_order', p_order_id, null, null, p_actor_id);
  end loop;
end;
$$;

-- Converts a reservation into a sale (order delivered): reduces on-hand and reserved.
create or replace function public.complete_reservation(
  p_order_id text,
  p_actor_id text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row record;
begin
  for v_row in
    select item_id, sum(reserved_delta)::integer as qty
      from counter_stock_movements
     where ref_type = 'online_order' and ref_id = p_order_id
     group by item_id
    having sum(reserved_delta) > 0
  loop
    perform public.apply_stock_movement(v_row.item_id, 'reserve_convert', -v_row.qty, -v_row.qty, 'online_order', p_order_id, null, null, p_actor_id);
  end loop;
end;
$$;

-- Reserves a continuous invoice-number block for a device.
create or replace function public.allocate_invoice_block(
  p_device_id text,
  p_prefix text,
  p_fy_label text,
  p_size integer
) returns table(start_seq integer, end_seq integer)
language plpgsql security definer set search_path = public as $$
declare
  v_last integer;
begin
  if p_size is null or p_size < 1 or p_size > 10000 then
    raise exception 'INVALID_BLOCK_SIZE' using errcode = 'P0001';
  end if;
  -- Serialise block allocation per device/FY.
  perform pg_advisory_xact_lock(hashtext(p_device_id || ':' || p_fy_label));
  select coalesce(max(end_seq), 0) into v_last
    from counter_invoice_blocks where device_id = p_device_id and fy_label = p_fy_label;
  insert into counter_invoice_blocks(device_id, prefix, fy_label, start_seq, end_seq, next_seq)
  values (p_device_id, p_prefix, p_fy_label, v_last + 1, v_last + p_size, v_last + 1);
  return query select v_last + 1, v_last + p_size;
end;
$$;

-- Completes a sale atomically: stock check + deduction + sale rows in one tx.
-- Offline clients pass their pre-reserved invoice number and client UUID; a
-- repeated UUID returns the existing sale (idempotent), and a reused invoice
-- number raises an error (unique constraint).
create or replace function public.complete_sale(
  p_client_uuid text,
  p_invoice_number text,
  p_device_id text,
  p_cashier_id text,
  p_lines jsonb,
  p_payment_mode text,
  p_cash_received_paise bigint,
  p_customer_name text,
  p_customer_phone text,
  p_notes text,
  p_sale jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_existing uuid;
  v_sale_id uuid;
  v_line jsonb;
  v_item uuid;
  v_qty integer;
begin
  select id into v_existing from counter_sales where client_uuid = p_client_uuid;
  if v_existing is not null then
    return v_existing; -- idempotent replay
  end if;

  -- Serialise per item in a stable order to avoid deadlocks.
  for v_item in
    select distinct (l->>'itemId')::uuid from jsonb_array_elements(p_lines) l order by 1
  loop
    perform 1 from counter_items where id = v_item for update;
  end loop;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_item := (v_line->>'itemId')::uuid;
    v_qty := (v_line->>'quantity')::integer;
    if v_qty is null or v_qty <= 0 then
      raise exception 'INVALID_QUANTITY' using errcode = 'P0001';
    end if;
    if (select available from counter_stock_levels where item_id = v_item) < v_qty then
      raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001';
    end if;
  end loop;

  insert into counter_sales (
    client_uuid, invoice_number, device_id, cashier_id,
    subtotal_paise, line_discount_paise, bill_discount_paise,
    taxable_paise, cgst_paise, sgst_paise, round_off_paise, total_paise,
    payment_mode, cash_received_paise, change_paise,
    customer_name, customer_phone, notes, synced_from_offline
  ) values (
    p_client_uuid, p_invoice_number, p_device_id, p_cashier_id,
    (p_sale->>'subtotalPaise')::bigint, (p_sale->>'lineDiscountPaise')::bigint,
    (p_sale->>'billDiscountPaise')::bigint, (p_sale->>'taxablePaise')::bigint,
    (p_sale->>'cgstPaise')::bigint, (p_sale->>'sgstPaise')::bigint,
    (p_sale->>'roundOffPaise')::bigint, (p_sale->>'totalPaise')::bigint,
    p_payment_mode, p_cash_received_paise, (p_sale->>'changePaise')::bigint,
    p_customer_name, p_customer_phone, p_notes,
    coalesce((p_sale->>'syncedFromOffline')::boolean, false)
  ) returning id into v_sale_id;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_item := (v_line->>'itemId')::uuid;
    v_qty := (v_line->>'quantity')::integer;
    perform public.apply_stock_movement(v_item, 'sale', -v_qty, 0, 'sale', v_sale_id::text, null, null, p_cashier_id);
  end loop;

  return v_sale_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.counter_items            enable row level security;
alter table public.counter_item_barcodes    enable row level security;
alter table public.counter_suppliers        enable row level security;
alter table public.counter_stock_movements  enable row level security;
alter table public.counter_batches          enable row level security;
alter table public.counter_cash_sessions    enable row level security;
alter table public.counter_invoice_blocks   enable row level security;
alter table public.counter_sales            enable row level security;
alter table public.counter_sale_lines       enable row level security;
alter table public.counter_credit_notes     enable row level security;
alter table public.counter_audit_logs       enable row level security;
alter table public.counter_purchase_orders  enable row level security;

-- The app server uses service_role (bypasses RLS). No public/anon access:
-- no policies are created for anon/authenticated on purpose.
revoke all on table
  public.counter_items, public.counter_item_barcodes, public.counter_suppliers,
  public.counter_stock_movements, public.counter_batches, public.counter_cash_sessions,
  public.counter_invoice_blocks, public.counter_sales, public.counter_sale_lines,
  public.counter_credit_notes, public.counter_audit_logs, public.counter_purchase_orders
  from anon, authenticated;
grant all on table
  public.counter_items, public.counter_item_barcodes, public.counter_suppliers,
  public.counter_stock_movements, public.counter_batches, public.counter_cash_sessions,
  public.counter_invoice_blocks, public.counter_sales, public.counter_sale_lines,
  public.counter_credit_notes, public.counter_audit_logs, public.counter_purchase_orders
  to service_role;
grant select on public.counter_stock_levels to service_role;

revoke execute on function public.apply_stock_movement(uuid,text,integer,integer,text,text,uuid,text,text) from public, anon, authenticated;
revoke execute on function public.reserve_stock(text,jsonb,text) from public, anon, authenticated;
revoke execute on function public.complete_reservation(text,text) from public, anon, authenticated;
revoke execute on function public.allocate_invoice_block(text,text,text,integer) from public, anon, authenticated;
revoke execute on function public.complete_sale(text,text,text,text,jsonb,text,bigint,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.apply_stock_movement(uuid,text,integer,integer,text,text,uuid,text,text) to service_role;
grant execute on function public.reserve_stock(text,jsonb,text) to service_role;
grant execute on function public.complete_reservation(text,text) to service_role;
grant execute on function public.allocate_invoice_block(text,text,text,integer) to service_role;
grant execute on function public.complete_sale(text,text,text,text,jsonb,text,bigint,text,text,text,jsonb) to service_role;


-- ============================================================================
-- FILE: 201_counter_fixes.sql
-- ============================================================================
-- ============================================================================
-- 201_counter_fixes.sql
-- Fixes for bugs proven by executing 200_counter_inventory.sql against an
-- embedded Postgres (PGlite harness, tests/db). 200 is NOT edited (frozen);
-- every change below is a create-or-replace / additive change.
-- Evidence: BUILD/mailbox/B1.md.
--
-- BUG-1  complete_sale() never inserts counter_sale_lines rows (sale lines
--        were silently lost).
-- BUG-2  complete_sale() checks availability per line, not per item total:
--        two lines of 2 against available=2 both pass and drive available
--        to -2, eating reserved stock.
-- BUG-3  complete_sale() idempotency is check-then-insert: concurrent
--        retries with the same client_uuid race into the unique constraint
--        (23505) instead of returning the existing sale.
-- BUG-4  No release path for online-order reservations and
--        complete_reservation() silently succeeds when nothing is reserved
--        (memory repo raises RESERVATION_CONFLICT).
-- BUG-5  counter_credit_notes has nowhere to store its lines.
-- BUG-6  No held-bills table exists although the repository contract and
--        memory repo implement hold/resume/discard.
-- BUG-7  complete_sale() ignores the client's occurredAt (offline sale
--        time) always stamping now().
-- BUG-8  allocate_invoice_block() is uncallable: RETURNS TABLE(start_seq,
--        end_seq) OUT parameters shadow the table columns, so
--        max(end_seq) fails with "column reference end_seq is ambiguous".
-- ============================================================================

-- BUG-6: held bills ------------------------------------------------------------
create table if not exists public.counter_held_bills (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  label text not null default '',
  lines jsonb not null default '[]'::jsonb,
  customer_name text null,
  customer_phone text null,
  created_at timestamptz not null default now()
);
create index if not exists idx_held_bills_device on public.counter_held_bills(device_id, created_at);

-- BUG-5: credit-note lines ------------------------------------------------------
alter table public.counter_credit_notes
  add column if not exists lines jsonb not null default '[]'::jsonb;

-- BUG-8: allocate_invoice_block with table-qualified column references ----------
create or replace function public.allocate_invoice_block(
  p_device_id text,
  p_prefix text,
  p_fy_label text,
  p_size integer
) returns table(start_seq integer, end_seq integer)
language plpgsql security definer set search_path = public as $$
declare
  v_last integer;
begin
  if p_size is null or p_size < 1 or p_size > 10000 then
    raise exception 'INVALID_BLOCK_SIZE' using errcode = 'P0001';
  end if;
  -- Serialise block allocation per device/FY.
  perform pg_advisory_xact_lock(hashtext(p_device_id || ':' || p_fy_label));
  select coalesce(max(b.end_seq), 0) into v_last
    from counter_invoice_blocks b
   where b.device_id = p_device_id and b.fy_label = p_fy_label;
  insert into counter_invoice_blocks(device_id, prefix, fy_label, start_seq, end_seq, next_seq)
  values (p_device_id, p_prefix, p_fy_label, v_last + 1, v_last + p_size, v_last + 1);
  return query select v_last + 1, v_last + p_size;
end;
$$;

-- BUG-4: release_stock + strict complete_reservation ----------------------------
create or replace function public.release_stock(
  p_order_id text,
  p_actor_id text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row record;
  v_found boolean := false;
begin
  for v_row in
    select item_id, sum(reserved_delta)::integer as qty
      from counter_stock_movements
     where ref_type = 'online_order' and ref_id = p_order_id
     group by item_id
    having sum(reserved_delta) > 0
  loop
    v_found := true;
    perform public.apply_stock_movement(v_row.item_id, 'release', 0, -v_row.qty, 'online_order', p_order_id, null, null, p_actor_id);
  end loop;
  if not v_found then
    raise exception 'RESERVATION_CONFLICT' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.complete_reservation(
  p_order_id text,
  p_actor_id text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row record;
  v_found boolean := false;
begin
  for v_row in
    select item_id, sum(reserved_delta)::integer as qty
      from counter_stock_movements
     where ref_type = 'online_order' and ref_id = p_order_id
     group by item_id
    having sum(reserved_delta) > 0
  loop
    v_found := true;
    perform public.apply_stock_movement(v_row.item_id, 'reserve_convert', -v_row.qty, -v_row.qty, 'online_order', p_order_id, null, null, p_actor_id);
  end loop;
  if not v_found then
    raise exception 'RESERVATION_CONFLICT' using errcode = 'P0001';
  end if;
end;
$$;

-- BUG-1/2/3/7: complete_sale ------------------------------------------------------
create or replace function public.complete_sale(
  p_client_uuid text,
  p_invoice_number text,
  p_device_id text,
  p_cashier_id text,
  p_lines jsonb,
  p_payment_mode text,
  p_cash_received_paise bigint,
  p_customer_name text,
  p_customer_phone text,
  p_notes text,
  p_sale jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_existing uuid;
  v_sale_id uuid;
  v_line jsonb;
  v_item uuid;
  v_qty integer;
  v_agg record;
begin
  select id into v_existing from counter_sales where client_uuid = p_client_uuid;
  if v_existing is not null then
    return v_existing; -- idempotent replay
  end if;

  -- Serialise per item in a stable order to avoid deadlocks.
  for v_item in
    select distinct (l->>'itemId')::uuid from jsonb_array_elements(p_lines) l order by 1
  loop
    perform 1 from counter_items where id = v_item for update;
    if not found then
      raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
    end if;
  end loop;

  -- BUG-2 fix: aggregate quantity per item BEFORE the availability check, so
  -- duplicate lines for one item cannot each pass against the same stock.
  for v_agg in
    select (l->>'itemId')::uuid as item_id, sum((l->>'quantity')::integer)::integer as qty
      from jsonb_array_elements(p_lines) l
     group by (l->>'itemId')::uuid
  loop
    if v_agg.qty is null or v_agg.qty <= 0 then
      raise exception 'INVALID_QUANTITY' using errcode = 'P0001';
    end if;
    if (select available from counter_stock_levels where item_id = v_agg.item_id) < v_agg.qty then
      raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001';
    end if;
  end loop;

  -- BUG-3 fix: insert ... on conflict do nothing; a concurrent retry with the
  -- same client_uuid then returns the winner's sale instead of erroring.
  insert into counter_sales (
    client_uuid, invoice_number, device_id, cashier_id,
    subtotal_paise, line_discount_paise, bill_discount_paise,
    taxable_paise, cgst_paise, sgst_paise, round_off_paise, total_paise,
    payment_mode, cash_received_paise, change_paise,
    customer_name, customer_phone, notes, synced_from_offline, created_at
  ) values (
    p_client_uuid, p_invoice_number, p_device_id, p_cashier_id,
    (p_sale->>'subtotalPaise')::bigint, (p_sale->>'lineDiscountPaise')::bigint,
    (p_sale->>'billDiscountPaise')::bigint, (p_sale->>'taxablePaise')::bigint,
    (p_sale->>'cgstPaise')::bigint, (p_sale->>'sgstPaise')::bigint,
    (p_sale->>'roundOffPaise')::bigint, (p_sale->>'totalPaise')::bigint,
    p_payment_mode, p_cash_received_paise, (p_sale->>'changePaise')::bigint,
    p_customer_name, p_customer_phone, p_notes,
    coalesce((p_sale->>'syncedFromOffline')::boolean, false),
    coalesce((p_sale->>'occurredAt')::timestamptz, now())
  ) on conflict (client_uuid) do nothing
  returning id into v_sale_id;

  if v_sale_id is null then
    select id into v_existing from counter_sales where client_uuid = p_client_uuid;
    return v_existing; -- concurrent duplicate won the race; replay its sale
  end if;

  -- BUG-1 fix: persist the sale lines. Snapshot fields come from the line
  -- JSON when present (the app computes GST), else from the item master.
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_item := (v_line->>'itemId')::uuid;
    insert into counter_sale_lines (
      sale_id, item_id, name_snapshot, hsn_snapshot, quantity,
      mrp_paise, unit_price_paise, discount_paise, gst_rate_bps,
      taxable_paise, cgst_paise, sgst_paise, line_total_paise, batch_id
    )
    select
      v_sale_id, v_item,
      coalesce(v_line->>'nameSnapshot', i.name),
      coalesce(v_line->>'hsnSnapshot', i.hsn),
      (v_line->>'quantity')::integer,
      coalesce((v_line->>'mrpPaise')::bigint, i.mrp_paise),
      coalesce((v_line->>'unitPricePaise')::bigint, i.mrp_paise),
      coalesce((v_line->>'discountPaise')::bigint, 0),
      coalesce((v_line->>'gstRateBps')::integer, i.gst_rate_bps),
      coalesce((v_line->>'taxablePaise')::bigint, 0),
      coalesce((v_line->>'cgstPaise')::bigint, 0),
      coalesce((v_line->>'sgstPaise')::bigint, 0),
      coalesce((v_line->>'lineTotalPaise')::bigint, 0),
      case when coalesce(v_line->>'batchId','') = '' then null
           else (v_line->>'batchId')::uuid end
    from counter_items i where i.id = v_item;
  end loop;

  -- One aggregated sale movement per item (mirrors the memory repository).
  for v_agg in
    select (l->>'itemId')::uuid as item_id, sum((l->>'quantity')::integer)::integer as qty
      from jsonb_array_elements(p_lines) l
     group by (l->>'itemId')::uuid
  loop
    perform public.apply_stock_movement(v_agg.item_id, 'sale', -v_agg.qty, 0, 'sale', v_sale_id::text, null, null, p_cashier_id);
  end loop;

  return v_sale_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security / grants for the new objects (mirrors 200)
-- ---------------------------------------------------------------------------
alter table public.counter_held_bills enable row level security;
revoke all on table public.counter_held_bills from anon, authenticated;
grant all on table public.counter_held_bills to service_role;

revoke execute on function public.allocate_invoice_block(text,text,text,integer) from public, anon, authenticated;
grant execute on function public.allocate_invoice_block(text,text,text,integer) to service_role;
revoke execute on function public.release_stock(text,text) from public, anon, authenticated;
grant execute on function public.release_stock(text,text) to service_role;
revoke execute on function public.complete_reservation(text,text) from public, anon, authenticated;
grant execute on function public.complete_reservation(text,text) to service_role;
revoke execute on function public.complete_sale(text,text,text,text,jsonb,text,bigint,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.complete_sale(text,text,text,text,jsonb,text,bigint,text,text,text,jsonb) to service_role;


-- ============================================================================
-- FILE: 202_counter_bridge.sql
-- ============================================================================
-- ============================================================================
-- 202_counter_bridge.sql
-- Website bridge (B3): link storefront products to counter items.
--
-- FILE ONLY: never applied to a remote database by agents. Apply with the
-- rest of the counter migrations (200 + 201) at go-live.
--
-- What this adds
--  - counter_items.source_product_id: the storefront Product.id that this
--    counter item was created from / linked to (catalog sync, B7). Nullable:
--    counter-only items (created at the counter, never on the website) have
--    NULL. Partial unique index: at most one counter item per storefront
--    product, but unlimited NULLs.
--
-- What this deliberately does NOT add
--  - No price columns: storefront prices stay authoritative for the website.
--    A stale counter MRP must never silently change a storefront price
--    (lib/inventory/bridge.ts ignores counter prices entirely).
--  - No barcode column: barcodes already live in counter_item_barcodes
--    (200). The barcode fallback mapping is application-level
--    (lib/inventory/bridge.ts: sourceProductId first, then barcode).
--
-- RLS / grants mirror 200 (service_role only, no anon/authenticated access);
-- the new column inherits the table grants, re-stated here for clarity.
-- ============================================================================

alter table public.counter_items
  add column if not exists source_product_id text null
    check (source_product_id is null or char_length(source_product_id) between 1 and 80);

create unique index if not exists uq_counter_items_source_product
  on public.counter_items(source_product_id)
  where source_product_id is not null;

create index if not exists idx_counter_items_source_product
  on public.counter_items(source_product_id);

comment on column public.counter_items.source_product_id is
  'Storefront Product.id this counter item maps to (website bridge, migration 202). Null for counter-only items.';

-- ---------------------------------------------------------------------------
-- Row Level Security / grants (consistent with 200)
-- ---------------------------------------------------------------------------
alter table public.counter_items enable row level security;
revoke all on table public.counter_items from anon, authenticated;
grant all on table public.counter_items to service_role;


-- ============================================================================
-- FILE: 203_counter_stock_count_zero.sql
-- ============================================================================
-- ============================================================================
-- 203_counter_stock_count_zero.sql
-- Allow a zero-delta stock_count movement: it is the verification marker
-- that clears `unverified` when the counted quantity matches the ledger
-- (no stock changes, but the item becomes verified). All other movement
-- types still require a non-zero delta (constraint from 200).
-- File only; never applied remotely by agents.
-- ============================================================================

alter table public.counter_stock_movements
  drop constraint if exists counter_stock_movements_check;

alter table public.counter_stock_movements
  add constraint counter_stock_movements_check
  check (quantity_delta <> 0 or reserved_delta <> 0 or movement_type = 'stock_count');


-- ============================================================================
-- FILE: 204_counter_persistence.sql
-- ============================================================================
-- ============================================================================
-- 204_counter_persistence.sql
-- Postgres persistence for the counter identity stores (D-033): cashiers,
-- enrolled devices and the singleton hub owner, plus a generic counter
-- settings KV table. Backs lib/security/counter/pg-stores.ts
-- (PostgresCashierStore / PostgresDeviceStore) and
-- lib/security/business/hub-owner.ts (PostgresHubOwnerStore).
--
-- FILE ONLY: never applied to a remote database by agents. Apply with the
-- rest of the counter migrations (200-203) at go-live, when DATABASE_URL
-- points at this database; without DATABASE_URL the app keeps using the
-- in-memory stores (dev/tests/demo).
--
-- Conventions mirror 200/201:
--  - ids are app-generated uuids (crypto.randomUUID in pin.ts/device.ts);
--    the gen_random_uuid() default is a backstop, Postgres 13+ core.
--  - timestamptz (UTC) everywhere; ISO strings at the TS edge.
--  - RLS enabled, anon/authenticated revoked, service_role only (201).
-- Column names are snake_case forms of the TS record fields:
--  CashierRecord.pinHash -> pin_hash, lockedUntil -> locked_until, ...
--  CounterDeviceRecord.invoicePrefix -> invoice_prefix,
--    secretHash -> secret_hash, enrolledAt -> enrolled_at.
--  HubOwnerRecord.createdAt/lockedUntil are ms epochs in TS and are
--    stored as timestamptz here (converted at the store edge).
-- ============================================================================

create table if not exists public.counter_cashiers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  role text not null check (role in ('manager', 'cashier')),
  pin_hash text not null,
  is_active boolean not null default true,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz null,
  created_at timestamptz not null default now()
);

create table if not exists public.counter_devices (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  invoice_prefix text not null check (invoice_prefix ~ '^[A-Z0-9]{1,8}$'),
  secret_hash text not null,
  is_active boolean not null default true,
  enrolled_at timestamptz not null default now()
);
-- Device enrollment already refuses a reused prefix in app code
-- (device.ts findByPrefix); the unique index makes that race-safe.
create unique index if not exists uq_counter_devices_invoice_prefix
  on public.counter_devices(invoice_prefix);

-- Singleton hub owner (D-019): exactly one row, id = 1, when set up.
create table if not exists public.counter_hub_owner (
  id integer primary key check (id = 1),
  phone_digits text not null check (phone_digits ~ '^[6-9][0-9]{9}$'),
  password_hash text not null,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz null,
  created_at timestamptz not null default now()
);

-- Generic counter settings KV (D-033): values are JSON owned by the
-- callers that write them; updated_at tracks the last write.
create table if not exists public.counter_settings_kv (
  key text primary key check (char_length(key) between 1 and 200),
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row Level Security / grants (mirrors 200/201: service_role only)
-- ---------------------------------------------------------------------------
alter table public.counter_cashiers     enable row level security;
alter table public.counter_devices      enable row level security;
alter table public.counter_hub_owner    enable row level security;
alter table public.counter_settings_kv  enable row level security;

revoke all on table public.counter_cashiers     from anon, authenticated;
revoke all on table public.counter_devices      from anon, authenticated;
revoke all on table public.counter_hub_owner    from anon, authenticated;
revoke all on table public.counter_settings_kv  from anon, authenticated;

grant all on table public.counter_cashiers     to service_role;
grant all on table public.counter_devices      to service_role;
grant all on table public.counter_hub_owner    to service_role;
grant all on table public.counter_settings_kv  to service_role;


-- ============================================================================
-- FILE: 206_counter_tax_unverified.sql
-- ============================================================================
-- ============================================================================
-- 206_counter_tax_unverified.sql
-- D-038: block counter sales of items whose GST is unverified.
--
-- FILE ONLY: never applied to a remote database by agents. Apply with the
-- rest of the counter migrations at go-live.
--
-- What this adds
--  - counter_items.tax_unverified: true while the item's GST rate was never
--    explicitly set (catalogue-synced items carry the placeholder GST 0 and
--    are created with this flag set). Existing rows default to false
--    (their GST was set through the normal item forms) and are unaffected.
--
-- RLS untouched: the table posture from 200 already governs every column,
-- so the new column inherits it.
-- ============================================================================

alter table public.counter_items
  add column if not exists tax_unverified boolean not null default false;

comment on column public.counter_items.tax_unverified is
  'True while GST was never explicitly verified for this item (catalogue placeholder). Counter sales are blocked while the owner setting blockTaxUnverifiedSales is on (default) - migration 206, D-038.';


-- ============================================================================
-- FILE: 207_counter_remembered_devices.sql
-- ============================================================================
-- ============================================================================
-- 207_counter_remembered_devices.sql
-- Postgres persistence for the remember-device registry (D-039): one row per
-- issued remembered device (30-day token), with revocation stamped in
-- revoked_at. Backs lib/security/business/remembered-device-pg.ts
-- (PostgresRememberedDeviceRegistry, selected by getDefaultRememberedDeviceRegistry
-- when DATABASE_URL is set; without it the in-memory registry is used).
--
-- FILE ONLY: never applied to a remote database by agents. Apply with the
-- rest of the counter migrations at go-live, when DATABASE_URL points at
-- this database.
--
-- Conventions mirror 201/204:
--  - device_id is the app-issued id from the remember-device token claims
--    (text, not uuid: shop/counter device ids are app-generated strings).
--  - issued_at / expires_at / revoked_at are timestamptz (UTC); the TS
--    registry holds ms epochs and converts at this edge.
--  - RLS enabled, anon/authenticated revoked, service_role only (201/204).
-- ============================================================================

create table if not exists public.remembered_devices (
  device_id text primary key,
  actor_id text not null,
  role text not null,
  device_kind text not null,
  label text null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz null
);

-- ---------------------------------------------------------------------------
-- Row Level Security / grants (mirrors 201/204: service_role only)
-- ---------------------------------------------------------------------------
alter table public.remembered_devices enable row level security;
revoke all on table public.remembered_devices from anon, authenticated;
grant all on table public.remembered_devices to service_role;


-- ============================================================================
-- SECTION: Product photo storage bucket (added for hosted deployment)
-- Uploaded product photos go here instead of local disk. The public URL
-- pattern is: <SUPABASE_URL>/storage/v1/object/public/product-images/<file>
-- Only the server (service_role key) may write; everyone may read photos.
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do nothing;

drop policy if exists "product-images public read" on storage.objects;
create policy "product-images public read"
  on storage.objects for select
  to public
  using (bucket_id = 'product-images');