const crypto = require('node:crypto');

const COOKIE_NAME = 'admin_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_TTL_SECONDS = SESSION_TTL_MS / 1000;
const MAX_CLOCK_SKEW_MS = 60 * 1000;

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function createAdminAuth({ password, secureCookies = false } = {}) {
  function sign(timestamp) {
    return crypto.createHmac('sha256', password).update(timestamp).digest('hex');
  }

  function getCookie(req) {
    const cookieHeader = req.headers.cookie || '';
    const prefix = `${COOKIE_NAME}=`;
    const entry = cookieHeader.split(';').map(value => value.trim()).find(value => value.startsWith(prefix));
    return entry ? entry.slice(prefix.length) : '';
  }

  function isAuthenticated(req) {
    if (!password) return false;

    const token = getCookie(req);
    const separator = token.indexOf('.');
    if (separator < 1) return false;

    const timestamp = token.slice(0, separator);
    const issuedAt = Number(timestamp);
    const signature = token.slice(separator + 1);
    const age = Date.now() - issuedAt;

    if (!Number.isSafeInteger(issuedAt) || age < -MAX_CLOCK_SKEW_MS || age > SESSION_TTL_MS) {
      return false;
    }

    return safeEqual(signature, sign(timestamp));
  }

  function setSessionCookie(res, value, maxAge) {
    const attributes = [
      `${COOKIE_NAME}=${value}`,
      'HttpOnly',
      'SameSite=Strict',
      'Path=/',
      `Max-Age=${maxAge}`
    ];
    if (secureCookies) attributes.push('Secure');
    res.setHeader('Set-Cookie', attributes.join('; '));
    res.setHeader('Cache-Control', 'no-store');
  }

  function login(req, res) {
    if (!password) {
      return res.status(503).json({ error: 'Admin authentication is not configured.' });
    }

    const suppliedPassword = req.body && req.body.password;
    if (typeof suppliedPassword !== 'string' || !safeEqual(suppliedPassword, password)) {
      return res.status(401).json({ error: 'Invalid admin password.' });
    }

    const timestamp = Date.now().toString();
    setSessionCookie(res, `${timestamp}.${sign(timestamp)}`, SESSION_TTL_SECONDS);
    return res.json({ authenticated: true });
  }

  function logout(req, res) {
    setSessionCookie(res, '', 0);
    return res.json({ authenticated: false });
  }

  function requireAdmin(req, res, next) {
    if (!password) {
      return res.status(503).json({ error: 'Admin authentication is not configured.' });
    }
    if (!isAuthenticated(req)) {
      return res.status(401).json({ error: 'Admin authentication required.' });
    }
    return next();
  }

  function session(req, res) {
    if (!password) {
      return res.status(503).json({ error: 'Admin authentication is not configured.' });
    }
    if (!isAuthenticated(req)) {
      return res.status(401).json({ authenticated: false });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ authenticated: true });
  }

  return { login, logout, requireAdmin, session };
}

module.exports = { createAdminAuth };
