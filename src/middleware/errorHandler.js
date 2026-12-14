'use strict';

/**
 * Centralized error handler — catches HttpError and multer errors.
 */
function errorHandler(err, req, res, _next) {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 400 : 500);
  if (status >= 500) console.error(err);
  const msg =
    err.code === 'LIMIT_FILE_SIZE' ? 'Each document must be under 8 MB.' :
    status >= 500 ? 'Something went wrong on the server. Please try again.' :
    err.message;
  res.status(status).json({ error: msg });
}

module.exports = errorHandler;
