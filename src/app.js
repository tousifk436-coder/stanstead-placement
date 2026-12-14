'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const config = require('./config');
const createApiRouter = require('./routes');
const errorHandler = require('./middleware/errorHandler');

fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // CORS — allow any origin in dev, configure for production
  app.use(cors({
    origin: process.env.CORS_ORIGIN || '*',
    credentials: true,
  }));

  app.use(helmet({
    contentSecurityPolicy: false,         // admin is a separate static site
    crossOriginEmbedderPolicy: false,
  }));

  app.use(express.json({ limit: '200kb' }));

  // API routes
  app.use('/api', createApiRouter());

  // Serve admin panel (when deployed together)
  const adminDir = path.join(__dirname, '..', '..', 'admin');
  if (fs.existsSync(adminDir)) {
    app.use(express.static(adminDir, {
      setHeaders: (res, file) => {
        if (/\.(html|webmanifest)$|sw\.js$/.test(file)) res.set('Cache-Control', 'no-cache');
      },
    }));
    app.get('*', (req, res) => res.sendFile(path.join(adminDir, 'index.html')));
  }

  // Error handler
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
