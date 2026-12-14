'use strict';
require('dotenv').config();
const crypto = require('crypto');
const path = require('path');

const DEMO = process.env.DEMO_MODE === 'true';

const need = (name, demoDefault) => {
  if (process.env[name]) return process.env[name];
  if (DEMO) return demoDefault;
  throw new Error(`${name} must be set (see .env). Set DEMO_MODE=true to try the app with sample data.`);
};

module.exports = {
  DEMO,
  PORT: Number(process.env.PORT) || 3000,
  MONGODB_URL: process.env.MONGODB_URL || 'mongodb://localhost:27017/stanstead',
  JWT_SECRET: need('JWT_SECRET', crypto.randomBytes(32).toString('hex')),
  DATA_KEY: crypto.createHash('sha256').update(need('DATA_ENCRYPTION_KEY', 'stanstead-demo-data-key')).digest(),
  ADMIN_EMAIL: process.env.ADMIN_EMAIL || 'admin@stanstead.ca',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'Admin@2024',
  UPLOAD_DIR: process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads'),
  AUTO_AVAILABILITY_TIME: process.env.AUTO_AVAILABILITY_TIME || '',
  OFFICE_PHONE: process.env.OFFICE_PHONE || '(514) 555-0100',
  TWILIO: {
    sid: process.env.TWILIO_ACCOUNT_SID || '',
    token: process.env.TWILIO_AUTH_TOKEN || '',
    whatsappFrom: process.env.TWILIO_WHATSAPP_FROM || '',
    smsFrom: process.env.TWILIO_SMS_FROM || '',
  },
};
