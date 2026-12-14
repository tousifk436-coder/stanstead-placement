'use strict';
const config = require('../config');
const { col } = require('../config/db');
const { normPhone } = require('../utils/logic');

const T = config.TWILIO;
const live = !!(T.sid && T.token && (T.whatsappFrom || T.smsFrom));

function channelFor(kind) {
  if (!live) return 'simulated';
  if (kind === 'otp') return T.smsFrom ? 'sms' : 'whatsapp';
  return T.whatsappFrom ? 'whatsapp' : 'sms';
}

async function send(phone, body, kind = 'notice') {
  const to = '+1' + normPhone(phone);
  const channel = channelFor(kind);
  let status = 'simulated', providerId = '', error = '';
  if (channel !== 'simulated') {
    try {
      const form = new URLSearchParams({
        To: channel === 'whatsapp' ? 'whatsapp:' + to : to,
        From: channel === 'whatsapp' ? T.whatsappFrom : T.smsFrom,
        Body: body,
      });
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${T.sid}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(T.sid + ':' + T.token).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { status = 'sent'; providerId = j.sid || ''; }
      else { status = 'failed'; error = j.message || ('HTTP ' + r.status); }
    } catch (e) { status = 'failed'; error = e.message; }
  } else if (kind === 'otp' && !config.DEMO) {
    console.log(`[otp] no SMS provider configured - code for ${to}: ${body}`);
  }
  await col('messageLog').insertOne({ to, channel, body: kind === 'otp' ? '(one-time code)' : body, status, providerId, error, at: new Date() }).catch(() => {});
  return status;
}

async function flush(outbox) {
  if (!outbox.length) return;
  const ids = [...new Set(outbox.map(m => m.workerId))];
  const rows = await col('workers').find({ _id: { $in: ids } }).toArray();
  const phone = Object.fromEntries(rows.map(r => [r._id, r.phone]));
  for (const m of outbox) if (phone[m.workerId]) await send(phone[m.workerId], m.body).catch(() => {});
}

module.exports = { live, send, flush, channelFor };
