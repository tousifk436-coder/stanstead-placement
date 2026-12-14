'use strict';
const fs = require('fs');
const { col } = require('../config/db');
const L = require('../utils/logic');
const S = require('../utils/security');
const ops = require('../models/operations');
const messaging = require('../services/messaging');
const { buildState } = require('../services/state');
const { verifyOtpHelper, consumeOtpHelper } = require('./authController');

async function run(req, res, op) {
  const ctx = { outbox: [], previews: [] };
  const result = await op(ctx);
  messaging.flush(ctx.outbox).catch(e => console.error('[messaging]', e.message));
  const state = await buildState(req.user);
  const names = Object.fromEntries((state?.workers || []).map(w => [w.id, w.name]));
  const previews = ctx.previews
    .filter(p => req.user.role === 'admin' || p.to === req.user.workerId)
    .map(p => ({ name: p.name || names[p.to] || 'Worker', body: p.body }));
  res.json({ ok: true, result: result ?? null, previews, state });
}

exports.respondAvailability = (req, res) => run(req, res, ctx => ops.respondAvailability(ctx, req.user.workerId, req.body));
exports.clearAvailability = (req, res) => run(req, res, ctx => ops.clearAvailability(ctx, req.user.workerId));
exports.acceptOffer = (req, res) => run(req, res, ctx => ops.acceptOffer(ctx, req.user.workerId, req.params.id));
exports.declineOffer = (req, res) => run(req, res, ctx => ops.declineOffer(ctx, req.user.workerId, req.params.id));

exports.register = async (req, res) => {
  const files = req.files || [];
  try {
    let body;
    try { body = JSON.parse(req.body.data || '{}'); } catch (e) { throw S.bad('Invalid registration data.'); }
    const phone = L.normPhone(body.phone);
    await verifyOtpHelper(phone, 'register', body.code);
    const ctx = { outbox: [], previews: [] };
    const id = await ops.registerWorker(ctx, body, files);
    await col('otps').deleteOne({ _id: phone + ':register' });
    messaging.flush(ctx.outbox).catch(() => {});
    res.json({ ok: true, token: S.signWorker(id), previews: ctx.previews.map(p => ({ name: body.name, body: p.body })) });
  } catch (e) {
    for (const f of files) fs.unlink(f.path, () => {});
    throw e;
  }
};
