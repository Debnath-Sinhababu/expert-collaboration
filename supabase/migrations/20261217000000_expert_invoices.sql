-- Expert invoices (one invoice = one payment) and the "deduct TDS" finance rule.

-- 1. Records whose invoice was already sent keep the old additive tax math.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'finance_payment_records' and column_name = 'tax_rule'
  ) then
    alter table public.finance_payment_records
      add column tax_rule text not null default 'deduct_tds'
      check (tax_rule in ('legacy', 'deduct_tds'));
    update public.finance_payment_records set tax_rule = 'legacy' where invoice_id is not null;
  end if;
end $$;

-- 2. Readable expert id: CXE-0001
create sequence if not exists public.expert_code_seq start 1;

create or replace function public.next_expert_code()
returns text
language plpgsql
as $$
declare
  n bigint := nextval('public.expert_code_seq');
begin
  return 'CXE-' || case when n < 10000 then lpad(n::text, 4, '0') else n::text end;
end;
$$;

alter table public.experts add column if not exists expert_code text;

do $$
declare
  r record;
begin
  for r in select id from public.experts where expert_code is null order by created_at, id loop
    update public.experts set expert_code = public.next_expert_code() where id = r.id;
  end loop;
end $$;

alter table public.experts alter column expert_code set default public.next_expert_code();
create unique index if not exists uq_experts_expert_code on public.experts (expert_code);

-- 3. Invoices
create sequence if not exists public.expert_invoice_number_seq start 1;

create or replace function public.next_expert_invoice_number()
returns text
language plpgsql
as $$
declare
  n bigint := nextval('public.expert_invoice_number_seq');
begin
  return 'EXP-' || case when n < 10000 then lpad(n::text, 4, '0') else n::text end;
end;
$$;

create table if not exists public.expert_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  booking_id uuid not null references public.bookings(id) on delete restrict,
  payment_record_id uuid null references public.finance_payment_records(id) on delete set null,
  expert_id uuid not null references public.experts(id) on delete restrict,
  project_id uuid null references public.projects(id) on delete set null,
  status text not null default 'issued' check (status in ('issued', 'cancelled')),
  invoice_date date not null default current_date,
  payment_date date not null,
  payment_reference text not null,
  -- false when the money was already counted in Finance before this invoice existed
  adds_to_paid boolean not null default true,
  gross_amount numeric(12,2) not null,
  tds_amount numeric(12,2) not null,
  net_amount numeric(12,2) not null check (net_amount > 0),
  extras_total numeric(12,2) not null default 0,
  snapshot jsonb not null,
  pdf_url text null,
  pdf_public_id text null,
  email_status text not null default 'pending',
  emailed_at timestamptz null,
  cancelled_at timestamptz null,
  cancel_reason text null,
  created_by uuid null,
  created_at timestamptz not null default now()
);

create index if not exists idx_expert_invoices_expert on public.expert_invoices (expert_id, created_at desc);
create index if not exists idx_expert_invoices_booking on public.expert_invoices (booking_id);

-- Accessed only through the backend service role.
alter table public.expert_invoices enable row level security;
