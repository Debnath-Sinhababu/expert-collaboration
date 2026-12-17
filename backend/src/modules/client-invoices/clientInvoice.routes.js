const ClientInvoiceService = require('./clientInvoice.service');
const { parsePage } = require('../super-admin/superAdmin.dto');

/**
 * Registers client GST tax-invoice routes on the super-admin router, so they share its
 * auth gate, permission middleware and /api/superadmin mount.
 */
function registerClientInvoiceRoutes(router, { requireSuperAdmin, asyncHandler }) {
  const service = new ClientInvoiceService();
  const base = '/finance/client-invoices';

  router.get(`${base}/stats`, requireSuperAdmin('finance:read'), asyncHandler(async (_req, res) => {
    res.json(await service.stats());
  }));

  router.get(`${base}/ready`, requireSuperAdmin('finance:read'), asyncHandler(async (req, res) => {
    res.json(await service.listReady({ ...parsePage(req.query), search: req.query.search || '' }));
  }));

  router.get(`${base}/draft/:bookingId`, requireSuperAdmin('finance:read'), asyncHandler(async (req, res) => {
    res.json(await service.getDraft(req.params.bookingId));
  }));

  router.get(base, requireSuperAdmin('finance:read'), asyncHandler(async (req, res) => {
    res.json(await service.list({
      ...parsePage(req.query),
      status: req.query.status || '',
      search: req.query.search || '',
    }));
  }));

  router.post(base, requireSuperAdmin('finance:confirm'), asyncHandler(async (req, res) => {
    res.status(201).json(await service.issue(req.body || {}, req.superAdmin));
  }));

  router.post(`${base}/:id/resend`, requireSuperAdmin('finance:confirm'), asyncHandler(async (req, res) => {
    res.json(await service.resend(req.params.id, req.superAdmin));
  }));

  router.patch(`${base}/:id/mark-paid`, requireSuperAdmin('finance:confirm'), asyncHandler(async (req, res) => {
    res.json(await service.markPaid(req.params.id, req.body || {}, req.superAdmin));
  }));

  router.post(`${base}/:id/cancel`, requireSuperAdmin('finance:confirm'), asyncHandler(async (req, res) => {
    res.json(await service.cancel(req.params.id, req.body || {}, req.superAdmin));
  }));
}

module.exports = { registerClientInvoiceRoutes };
