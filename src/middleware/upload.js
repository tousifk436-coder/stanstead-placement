'use strict';
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');
const { bad } = require('../utils/security');

const DOC_TYPES = ['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx'];

const storage = multer.diskStorage({
  destination: config.UPLOAD_DIR,
  filename: (req, file, cb) => {
    cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname).toLowerCase());
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024, files: 8 },
  fileFilter: (req, file, cb) => {
    DOC_TYPES.includes(path.extname(file.originalname).toLowerCase())
      ? cb(null, true)
      : cb(bad('Documents must be PDF, JPG, PNG or Word files.'));
  },
});

module.exports = upload;
