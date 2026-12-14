'use strict';
const { Router } = require('express');
const auth = require('../middleware/auth');
const c = require('../controllers/adminController');

const h = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const router = Router();

router.use(auth('admin'));

// Workers
router.post('/workers', h(c.createWorker));
router.patch('/workers/:id', h(c.updateWorkerNotes));
router.post('/workers/:id/status', h(c.setWorkerStatus));
router.get('/documents/:id', h(c.downloadDocument));

// Availability
router.post('/availability/request', h(c.sendAvailabilityRequest));
router.post('/reminders', h(c.sendReminders));

// Jobs
router.post('/jobs', h(c.createJob));
router.post('/jobs/:id/offers', h(c.sendOffers));
router.post('/jobs/:id/complete', h(c.completeJob));
router.post('/jobs/:id/cancel', h(c.cancelJob));

// Offers
router.post('/offers/:id/status', h(c.setOfferStatus));

// Timesheets
router.put('/timesheets/:id', h(c.saveTimesheet));

// Payouts
router.post('/payouts/generate', h(c.generatePayouts));
router.post('/payouts/:id/approve', h(c.approvePayout));
router.post('/payouts/:id/pay', h(c.markPaid));

// Settings
router.post('/demo-mode', h(c.toggleDemoMode));
router.post('/reset-demo', h(c.resetDemoData));

module.exports = router;
