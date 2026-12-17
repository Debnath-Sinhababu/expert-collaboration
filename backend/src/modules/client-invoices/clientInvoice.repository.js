const { createServiceClient } = require('../../config/supabase');

const BOOKING_SELECT =
  '*, projects!inner(id,title,type,description,hourly_rate,total_budget,start_date,end_date,duration_hours,compensation_unit,institution_gross_per_unit,institution_gross_total,unit_quantity), experts(id,name,email), institutions(id,name,email,phone,type,address,city,state,pincode,gstin,pan,contact_person,requires_po)';

function tableMissing(error) {
  return error && (error.code === '42P01' || /relation .* does not exist/i.test(error.message || ''));
}

function guard(error) {
  if (!error) return;
  if (tableMissing(error)) {
    const err = new Error('Client invoices are not set up yet. Run the 20261215000000_client_tax_invoices migration.');
    err.statusCode = 503;
    throw err;
  }
  throw error;
}

class ClientInvoiceRepository {
  constructor(client = createServiceClient()) {
    this.client = client;
  }

  /** Booking ids that already have a live (non-cancelled) invoice. */
  async activeInvoiceBookingIds() {
    const { data, error } = await this.client
      .from('client_tax_invoices')
      .select('booking_id')
      .neq('status', 'cancelled');
    guard(error);
    return (data || []).map((row) => row.booking_id);
  }

  async listCompletedBookings({ offset, limit, excludeIds = [], search = '' }) {
    let query = this.client
      .from('bookings')
      .select(BOOKING_SELECT, { count: 'exact' })
      .eq('status', 'completed')
      .order('completion_decided_at', { ascending: false, nullsFirst: false })
      .range(offset, offset + limit - 1);
    if (excludeIds.length) query = query.not('id', 'in', `(${excludeIds.join(',')})`);
    if (search) query = query.ilike('projects.title', `%${String(search).trim()}%`);
    const { data, error, count } = await query;
    if (error) throw error;
    return { data: data || [], total: count || 0 };
  }

  async countCompletedBookings(excludeIds = []) {
    let query = this.client
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'completed');
    if (excludeIds.length) query = query.not('id', 'in', `(${excludeIds.join(',')})`);
    const { count, error } = await query;
    if (error) throw error;
    return count || 0;
  }

  async getBooking(id) {
    const { data, error } = await this.client
      .from('bookings')
      .select(BOOKING_SELECT)
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  /** Attendance days still waiting on a decision (they would change the billable quantity). */
  async unresolvedAttendanceCounts(bookingIds) {
    if (!bookingIds.length) return {};
    const { data, error } = await this.client
      .from('training_attendance_days')
      .select('booking_id,status')
      .in('booking_id', bookingIds)
      .in('status', ['pending_review', 'disputed']);
    if (error) {
      if (tableMissing(error)) return {};
      throw error;
    }
    const counts = {};
    for (const row of data || []) counts[row.booking_id] = (counts[row.booking_id] || 0) + 1;
    return counts;
  }

  async findActiveByBooking(bookingId) {
    const { data, error } = await this.client
      .from('client_tax_invoices')
      .select('*')
      .eq('booking_id', bookingId)
      .neq('status', 'cancelled')
      .maybeSingle();
    guard(error);
    return data || null;
  }

  async nextInvoiceNumber() {
    const { data, error } = await this.client.rpc('next_client_tax_invoice_number');
    if (error) guard(error);
    if (!data) throw new Error('Could not allocate an invoice number');
    return data;
  }

  async insert(row) {
    const { data, error } = await this.client
      .from('client_tax_invoices')
      .insert([row])
      .select('*')
      .single();
    if (error) {
      if (error.code === '23505') {
        const err = new Error('This booking already has an active invoice');
        err.statusCode = 409;
        throw err;
      }
      guard(error);
    }
    return data;
  }

  async getById(id) {
    const { data, error } = await this.client
      .from('client_tax_invoices')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    guard(error);
    return data || null;
  }

  async update(id, patch) {
    const { data, error } = await this.client
      .from('client_tax_invoices')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    guard(error);
    return data;
  }

  async list({ offset, limit, status = '', search = '' }) {
    let query = this.client
      .from('client_tax_invoices')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (status) query = query.eq('status', status);
    if (search) {
      const s = `%${String(search).trim().replace(/[,()]/g, ' ')}%`;
      query = query.or(`invoice_number.ilike.${s},po_number.ilike.${s},customer_snapshot->>name.ilike.${s}`);
    }
    const { data, error, count } = await query;
    guard(error);
    return { data: data || [], total: count || 0 };
  }

  async allForStats() {
    const { data, error } = await this.client
      .from('client_tax_invoices')
      .select('status,total_amount,paid_amount,due_date');
    guard(error);
    return data || [];
  }
}

module.exports = ClientInvoiceRepository;
