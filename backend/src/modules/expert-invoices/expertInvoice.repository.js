const { createServiceClient } = require('../../config/supabase');
const {
  approvedHoursFromDays,
  approvedDaysFromDays,
} = require('../../../services/financeCalculationService');

const BOOKING_SELECT = `*,
  projects!inner(id,title,type,description,hourly_rate,total_budget,start_date,end_date,duration_hours,job_location,workplace_type,employment_type,status,call_status,compensation_unit,institution_gross_per_unit,institution_gross_total,unit_quantity),
  experts!inner(id,name,email,hourly_rate,expert_code,pan_number,address,city,state),
  institutions(id,name,email)`;

const LISTED_PROJECT_STATUSES = ['running', 'completed', 'closed'];
const PAGE = 1000;

function mapError(error) {
  const missing = ['42P01', '42703', 'PGRST205', 'PGRST204'].includes(error?.code);
  if (!missing) return error;
  const err = new Error('Expert invoices are not set up yet. Apply migration 20261217000000_expert_invoices.sql.');
  err.statusCode = 503;
  return err;
}

function chunk(values, size = 100) {
  const out = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

/** Supabase caps a response at 1000 rows; read every page. */
async function fetchAll(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw mapError(error);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

class ExpertInvoiceRepository {
  constructor(client = createServiceClient()) {
    this.client = client;
  }

  listBookings() {
    return fetchAll(() => this.client
      .from('bookings')
      .select(BOOKING_SELECT)
      .in('projects.status', LISTED_PROJECT_STATUSES)
      .order('created_at', { ascending: false })
      .order('id'));
  }

  async getBooking(bookingId) {
    const { data, error } = await this.client
      .from('bookings')
      .select(BOOKING_SELECT)
      .eq('id', bookingId)
      .maybeSingle();
    if (error) throw mapError(error);
    return data;
  }

  async attendanceMetrics(bookingIds) {
    const days = {};
    for (const ids of chunk(bookingIds)) {
      const rows = await fetchAll(() => this.client
        .from('training_attendance_days')
        .select('id,booking_id,status,effective_entry_at,effective_exit_at,expert_entry_at,expert_exit_at,credited_hours')
        .in('booking_id', ids)
        .order('id'));
      for (const day of rows) (days[day.booking_id] = days[day.booking_id] || []).push(day);
    }
    return Object.fromEntries(Object.entries(days).map(([id, list]) => [
      id,
      { approvedHours: approvedHoursFromDays(list), approvedDays: approvedDaysFromDays(list) },
    ]));
  }

  async expertRecords(bookingIds) {
    const out = {};
    for (const ids of chunk(bookingIds)) {
      const { data, error } = await this.client
        .from('finance_payment_records')
        .select('*')
        .eq('party_type', 'expert')
        .in('booking_id', ids);
      if (error) throw mapError(error);
      for (const record of data || []) out[record.booking_id] = record;
    }
    return out;
  }

  async invoicesByBooking(bookingIds) {
    const out = {};
    for (const ids of chunk(bookingIds)) {
      const rows = await fetchAll(() => this.client
        .from('expert_invoices')
        .select('*')
        .in('booking_id', ids)
        .order('created_at', { ascending: false })
        .order('id'));
      for (const row of rows) (out[row.booking_id] = out[row.booking_id] || []).push(row);
    }
    return out;
  }

  invoicesForExpert(expertId) {
    return fetchAll(() => this.client
      .from('expert_invoices')
      .select('*')
      .eq('expert_id', expertId)
      .order('created_at', { ascending: false })
      .order('id'));
  }

  async getInvoice(id) {
    const { data, error } = await this.client.from('expert_invoices').select('*').eq('id', id).maybeSingle();
    if (error) throw mapError(error);
    return data;
  }

  async nextInvoiceNumber() {
    const { data, error } = await this.client.rpc('next_expert_invoice_number');
    if (error) throw mapError(error.code === 'PGRST202' ? { code: 'PGRST205' } : error);
    return data;
  }

  async insertInvoice(payload) {
    const { data, error } = await this.client.from('expert_invoices').insert([payload]).select('*').single();
    if (error) throw mapError(error);
    return data;
  }

  async updateInvoice(id, payload, onlyIfStatus = null) {
    let query = this.client.from('expert_invoices').update(payload).eq('id', id);
    if (onlyIfStatus) query = query.eq('status', onlyIfStatus);
    const { data, error } = await query.select('*').maybeSingle();
    if (error) throw mapError(error);
    return data;
  }

  /** Writes only if nobody else changed paid_amount since it was read. Returns null otherwise. */
  async updateRecordIfPaidUnchanged(id, expectedPaid, payload) {
    const { data, error } = await this.client
      .from('finance_payment_records')
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('paid_amount', expectedPaid)
      .select('*')
      .maybeSingle();
    if (error) throw mapError(error);
    return data;
  }
}

module.exports = ExpertInvoiceRepository;
