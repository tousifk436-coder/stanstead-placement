'use strict';
const { Router } = require('express');
const rateLimit = require('express-rate-limit');
const auth = require('../middleware/auth');
const c = require('../controllers/authController');

const h = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const router = Router();

const testing = process.env.NODE_ENV === 'test';
const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: testing ? 10000 : 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});

router.post('/admin', authLimiter, h(c.adminLogin));
router.post('/admin/change-password', authLimiter, auth('admin'), h(c.changePassword));
router.post('/admin/change-email', authLimiter, auth('admin'), h(c.changeEmail));
router.post('/phone-check', authLimiter, h(c.phoneCheck));
router.post('/otp/request', authLimiter, h(c.requestOtp));
router.post('/otp/verify', authLimiter, h(c.verifyOtp));

module.exports = router;
