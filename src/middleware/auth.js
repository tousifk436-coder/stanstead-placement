'use strict';
const { bad, verifyToken } = require('../utils/security');

/**
 * JWT authentication middleware.
 * @param {string} [role] - Optional role to restrict access ('admin' or 'worker')
 */
function auth(role) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    try {
      req.user = verifyToken(token);
    } catch (e) {
      return next(bad('Please sign in again.', 401));
    }
    if (role && req.user.role !== role) return next(bad('Not allowed.', 403));
    next();
  };
}

module.exports = auth;
