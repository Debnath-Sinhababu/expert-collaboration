-- Client GST tax invoices (CalxMap -> institution / corporate client).
-- Separate from finance_invoices (the per-payment-record statements): these are formal,
-- GST-compliant invoices raised after a booking is `completed`, billed on delivered
-- (approved) quantity at the locked institution gross rate.
--
-- Invoice numbers: INV-<n>. To continue an existing external series, run once:
--   select setval('public.client_tax_invoice_number_seq', <last_used_number>);

create extension if not exists pgcrypto;

create sequence if not exists public.client_tax_invoice_number_seq start 1;

create or replace function public.next_client_tax_invoice_number()
returns text
language plpgsql
as $$
begin
  return 'INV-' || nextval('public.client_tax_invoice_number_seq')::text;
end;
$$;

create table if not exists public.client_tax_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  booking_id uuid not null references public.bookings(id) on delete restrict,
  project_id uuid null references public.projects(id) on delete set null,
  institution_id uuid null references public.institutions(id) on delete set null,

  status text not null default 'issued'
    check (status in ('issued', 'partial_paid', 'paid', 'cancelled')),

  invoice_date date not null,
  due_date date not null,
  po_number text null,
  sac_code text null,
  notes text null,

  -- Snapshots so an issued invoice never changes if the client profile is edited later.
  customer_snapshot jsonb not null default '{}'::jsonb,
  place_of_supply_code text not null,
  place_of_supply_name text not null,
  items jsonb not null default '[]'::jsonb,

  tax_type text not null check (tax_type in ('igst', 'cgst_sgst')),
  taxable_amount numeric(12,2) not null default 0,
  cgst_amount numeric(12,2) not null default 0,
  sgst_amount numeric(12,2) not null default 0,
  igst_amount numeric(12,2) not null default 0,
  total_amount numeric(12,2) not null default 0,

  -- Delivery the invoice was based on (approved attendance at issue time).
  delivered_quantity numeric(10,2) not null default 0,
  delivered_unit text null,
  approved_hours numeric(10,2) not null default 0,

  paid_amount numeric(12,2) not null default 0,
  paid_at timestamptz null,

  pdf_url text null,
  pdf_public_id text null,
  email_status text not null default 'not_sent',
  emailed_at timestamptz null,

  cancelled_at timestamptz null,
  cancel_reason text null,

  issued_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One live (non-cancelled) invoice per booking. Cancelling frees the booking for re-issue.
create unique index if not exists uq_client_tax_invoices_active_booking
  on public.client_tax_invoices (booking_id)
  where status <> 'cancelled';

create index if not exists idx_client_tax_invoices_institution
  on public.client_tax_invoices (institution_id, created_at desc);

create index if not exists idx_client_tax_invoices_status_due
  on public.client_tax_invoices (status, due_date);

create index if not exists idx_client_tax_invoices_created
  on public.client_tax_invoices (created_at desc);

-- Backend uses the service role (bypasses RLS). No policies = no direct anon/authenticated access.
alter table public.client_tax_invoices enable row level security;
