'use strict';
const path = require('path');
const { col } = require('../config/db');
const config = require('../config');
const ops = require('../models/operations');
const messaging = require('../services/messaging');
const { buildState } = require('../services/state');
const { seedIfEmpty, resetDemo } = require('../services/seed');
const { bad } = require('../utils/security');
const { isDemo } = require('./authController');

/* Runs one operation, flushes messages, returns refreshed state */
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

exports.createWorker = (req, res) => run(req, res, ctx => ops.adminCreateWorker(ctx, req.body));
exports.updateWorkerNotes = (req, res) => run(req, res, ctx => ops.updateWorkerNotes(ctx, req.params.id, req.body));
exports.setWorkerStatus = (req, res) => run(req, res, ctx => ops.setWorkerStatus(ctx, req.params.id, req.body.status));

exports.downloadDocument = async (req, res) => {
  const w = await col('workers').findOne({ 'docs.id': String(req.params.id) });
  const d = w && w.docs.find(x => x.id === req.params.id);
  if (!d || !d.storedName) throw bad('No file is stored for this document.', 404);
  res.download(path.join(config.UPLOAD_DIR, path.basename(d.storedName)), d.name);
};

exports.sendAvailabilityRequest = (req, res) => run(req, res, ctx => ops.sendAvailabilityRequest(ctx));
exports.sendReminders = (req, res) => run(req, res, ctx => ops.sendShiftReminders(ctx));

exports.createJob = (req, res) => run(req, res, ctx => ops.createJob(ctx, req.body));
exports.sendOffers = (req, res) => run(req, res, ctx => ops.sendOffers(ctx, req.params.id, req.body.workerIds));
exports.completeJob = (req, res) => run(req, res, ctx => ops.completeJob(ctx, req.params.id));
exports.cancelJob = (req, res) => run(req, res, ctx => ops.cancelJob(ctx, req.params.id));
exports.setOfferStatus = (req, res) => run(req, res, ctx => ops.setOfferStatus(ctx, req.params.id, req.body.status));

exports.saveTimesheet = (req, res) => run(req, res, ctx => ops.saveTimesheet(ctx, req.params.id, req.body));
exports.generatePayouts = (req, res) => run(req, res, ctx => ops.generatePayouts(ctx));
exports.approvePayout = (req, res) => run(req, res, ctx => ops.approvePayout(ctx, req.params.id));
exports.markPaid = (req, res) => run(req, res, ctx => ops.markPaid(ctx, req.params.id, req.body));

exports.toggleDemoMode = async (req, res) => {
  const on = !!req.body.enabled;
  await col('settings').updateOne({ _id: 'demo_mode' }, { $set: { value: on } }, { upsert: true });
  if (on) await seedIfEmpty();
  res.json({ ok: true, demo: on });
};

exports.resetDemoData = async (req, res) => {
  if (!(await isDemo())) throw bad('Demo mode is off. Turn it on first in Settings.', 403);
  const req2 = { user: req.user };
  await run(req2, res, () => resetDemo());
};
