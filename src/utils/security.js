'use strict';
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const config = require('../config');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg, status = 400) => new HttpError(status, msg);

/* ---- admin password (bcrypt) ---- */
const hashPassword = password => bcrypt.hash(password, 12);
const checkPassword = (password, hash) => bcrypt.compare(password, hash);

/* ---- one-time codes ---- */
const makeOTP = () => String(crypto.randomInt(100000, 1000000));
const hashOTP = (phone, code) => crypto.createHmac('sha256', config.JWT_SECRET).update(phone + ':' + code).digest('hex');

/* ---- bank details at rest (AES-256-GCM) ---- */
function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', config.DATA_KEY, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map(b => b.toString('base64')).join('.');
}
function decrypt(s) {
  try {
    const [iv, tag, data] = String(s).split('.').map(x => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', config.DATA_KEY, iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString('utf8'));
  } catch (e) { return null; }
}

/* ---- JWT tokens ---- */
const signAdmin = () => jwt.sign({ role: 'admin' }, config.JWT_SECRET, { expiresIn: '12h' });
const signWorker = id => jwt.sign({ role: 'worker', workerId: id }, config.JWT_SECRET, { expiresIn: '30d' });

function verifyToken(token) {
  return jwt.verify(token, config.JWT_SECRET);
}

module.exports = { HttpError, bad, hashPassword, checkPassword, makeOTP, hashOTP, encrypt, decrypt, signAdmin, signWorker, verifyToken };
