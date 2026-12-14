'use strict';
const { connect } = require('../config/db');
const L = require('../utils/logic');
const messaging = require('../services/messaging');
const config = require('../config');
const { buildState } = require('../services/state');
const { bad } = require('../utils/security');
const ops = require('../models/operations');
const { isDemo } = require('./authController');

exports.health = async (req, res) => {
  await (await connect()).command({ ping: 1 });
  res.json({ ok: true });
};

exports.getConfig = async (req, res) => {
  res.json({
    demo: await isDemo(),
    messaging: messaging.live ? 'live' : 'simulated',
    autoAvailability: config.AUTO_AVAILABILITY_TIME,
    officePhone: config.OFFICE_PHONE,
    otAfter: L.OT_AFTER,
    otMult: L.OT_MULT,
  });
};

exports.getState = async (req, res) => {
  const state = await buildState(req.user);
  if (!state) throw bad('Please sign in again.', 401);
  res.json({ state });
};

exports.markAllRead = async (req, res) => {
  const ctx = { outbox: [], previews: [] };
  await ops.markAllRead(ctx, req.user.role === 'admin' ? 'admin' : req.user.workerId);
  const messaging2 = require('../services/messaging');
  messaging2.flush(ctx.outbox).catch(() => {});
  const state = await buildState(req.user);
  res.json({ ok: true, result: null, previews: [], state });
};
