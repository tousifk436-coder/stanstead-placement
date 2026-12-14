'use strict';
const { col } = require('../config/db');
const L = require('../utils/logic');
const S = require('../utils/security');
const messaging = require('../services/messaging');

const pinHash = async () => (await col('settings').findOne({ _id: 'admin_pin_hash' }))?.value;
const isDemo = async () => !!(await col('settings').findOne({ _id: 'demo_mode' }))?.value;

async function verifyOtp(phone, purpose, code) {
  const o = await col('otps').findOne({ _id: phone + ':' + purpose });
  if (!o || o.expiresAt < new Date() || o.attempts >= 5) throw S.bad('This code has expired. Go back and request a new one.');
  if (o.codeHash !== S.hashOTP(phone, String(code || '').trim())) {
    await col('otps').updateOne({ _id: o._id }, { $inc: { attempts: 1 } });
    throw S.bad("That code doesn't match.");
  }
}

async function consumeOtp(phone, purpose) {
  const r = await col('otps').deleteOne({ _id: phone + ':' + purpose });
  if (!r.deletedCount) throw S.bad('This code has expired. Go back and request a new one.');
}

/* POST /api/auth/admin — email + password login */
exports.adminLogin = async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) throw S.bad('Email and password are required.', 400);

  const admin = await col('settings').findOne({ _id: 'admin_credentials' });
  if (!admin) throw S.bad('Admin account not configured.', 500);

  if (String(email).trim().toLowerCase() !== admin.value.email) throw S.bad('Invalid email or password.', 401);
  if (!await S.checkPassword(String(password), admin.value.passwordHash)) throw S.bad('Invalid email or password.', 401);

  res.json({ token: S.signAdmin() });
};

/* POST /api/auth/admin/change-password */
exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const admin = await col('settings').findOne({ _id: 'admin_credentials' });
  if (!admin) throw S.bad('Admin account not configured.', 500);
  if (!await S.checkPassword(String(currentPassword || ''), admin.value.passwordHash)) throw S.bad('Current password is incorrect.', 403);
  if (!newPassword || newPassword.length < 6) throw S.bad('New password must be at least 6 characters.');

  const passwordHash = await S.hashPassword(newPassword);
  await col('settings').updateOne({ _id: 'admin_credentials' }, { $set: { 'value.passwordHash': passwordHash } });
  res.json({ ok: true });
};

/* POST /api/auth/admin/change-email */
exports.changeEmail = async (req, res) => {
  const { password, newEmail } = req.body;
  const admin = await col('settings').findOne({ _id: 'admin_credentials' });
  if (!admin) throw S.bad('Admin account not configured.', 500);
  if (!await S.checkPassword(String(password || ''), admin.value.passwordHash)) throw S.bad('Password is incorrect.', 403);
  if (!newEmail || !newEmail.includes('@')) throw S.bad('Enter a valid email address.');

  await col('settings').updateOne({ _id: 'admin_credentials' }, { $set: { 'value.email': newEmail.trim().toLowerCase() } });
  res.json({ ok: true });
};

/* POST /api/auth/phone-check */
exports.phoneCheck = async (req, res) => {
  const phone = L.normPhone(req.body.phone);
  res.json({ registered: !!(await col('workers').findOne({ phone })) });
};

/* POST /api/auth/otp/request */
exports.requestOtp = async (req, res) => {
  const phone = L.normPhone(req.body.phone);
  const purpose = req.body.purpose === 'register' ? 'register' : 'login';
  if (phone.length !== 10) throw S.bad('Enter a valid 10-digit Canadian mobile number.');
  const rows = await col('workers').find({ phone }).toArray();
  if (purpose === 'login' && !rows.length) throw S.bad('No worker profile found for this number. Register as a worker first.', 404);
  if (purpose === 'register' && rows.length) throw S.bad('This mobile number is already registered. Use Worker sign in.', 409);
  const code = S.makeOTP();
  await col('otps').updateOne({ _id: phone + ':' + purpose },
    { $set: { codeHash: S.hashOTP(phone, code), expiresAt: new Date(Date.now() + 10 * 60 * 1000), attempts: 0 } }, { upsert: true });
  const text = purpose === 'login' ? `Your Stanstead Placement sign-in code is ${code}. It expires in 10 minutes.` : `Your Stanstead Placement verification code is ${code}.`;
  await messaging.send(phone, text, 'otp');
  const demo = await isDemo();
  res.json({ ok: true, name: rows[0]?.name || '', text: demo ? text : '', demoCode: demo ? code : undefined });
};

/* POST /api/auth/otp/verify */
exports.verifyOtp = async (req, res) => {
  const phone = L.normPhone(req.body.phone);
  await verifyOtp(phone, 'login', req.body.code);
  const w = await col('workers').findOne({ phone });
  if (!w) throw S.bad('No worker profile found for this number.', 404);
  await consumeOtp(phone, 'login');
  res.json({ token: S.signWorker(w._id) });
};

/* Exported helpers for registration controller */
exports.verifyOtpHelper = verifyOtp;
exports.consumeOtpHelper = consumeOtp;
exports.isDemo = isDemo;
