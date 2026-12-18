const ExpertInvoiceService = require('./expertInvoice.service');
const asyncHandler = require('../../shared/http/asyncHandler');
const { resolveExpertAccess } = require('../../../auth/expertAccess');
const superAdminAuth = require('../../../auth/superAdminAuth');

/** Super-admin endpoints, mounted on the /api/superadmin router. */
function registerExpertInvoiceRoutes(router, { requireSuperAdmin }) {
  const service = new ExpertInvoiceService();
  const read = requireSuperAdmin('finance:read');
  const confirm = requireSuperAdmin('finance:confirm');

  router.get('/finance/expert-invoices', read, asyncHandler(async (req, res) => {
    res.json(await service.list(req.query));
  }));
  router.get('/finance/expert-invoices/bookings/:bookingId', read, asyncHandler(async (req, res) => {
    res.json(await service.detail(req.params.bookingId));
  }));
  router.post('/finance/expert-invoices/bookings/:bookingId/preview', read, asyncHandler(async (req, res) => {
    const pdf = await service.preview(req.params.bookingId, req.body || {});
    res.setHeader('Content-Type', 'application/pdf');
    res.send(pdf);
  }));
  router.post('/finance/expert-invoices/bookings/:bookingId', confirm, asyncHandler(async (req, res) => {
    res.status(201).json(await service.issue(req.params.bookingId, req.body || {}, req.superAdmin));
  }));
  router.post('/finance/expert-invoices/:id/resend', confirm, asyncHandler(async (req, res) => {
    res.json(await service.resend(req.params.id, req.superAdmin));
  }));
  router.post('/finance/expert-invoices/:id/cancel', confirm, asyncHandler(async (req, res) => {
    res.json(await service.cancel(req.params.id, req.body || {}, req.superAdmin));
  }));
}

/** Expert's own invoice list, mounted on the app. */
function registerExpertOwnInvoiceRoute(app) {
  const service = new ExpertInvoiceService();
  app.get('/api/experts/:expertId/invoices', async (req, res) => {
    try {
      const access = await resolveExpertAccess(req, req.params.expertId);
      if (!access) return res.status(403).json({ error: 'You cannot view these invoices' });
      // These are finance figures: an admin looking at an expert needs finance access too.
      if (access.mode === 'super_admin') {
        const admin = await superAdminAuth.requireSuperAdminPermission(req, res, 'finance:read');
        if (!admin) return undefined;
      }
      return res.json(await service.listForExpert(req.params.expertId));
    } catch (error) {
      console.error('[expertInvoice] expert list failed:', error?.message || error);
      return res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to load invoices' });
    }
  });
}

module.exports = { registerExpertInvoiceRoutes, registerExpertOwnInvoiceRoute };
