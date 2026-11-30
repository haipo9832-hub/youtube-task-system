const crypto = require('crypto');

const HASH_SALT = process.env.SESSION_SECRET || 'default-dev-salt-change-me';

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || '0.0.0.0';
}

function normalizeIp(ip) {
  if (!ip) return '0.0.0.0';
  return ip.replace(/^::ffff:/, '');
}

function getIpPrefix(ip) {
  const clean = normalizeIp(ip);
  if (clean.includes('.')) {
    // IPv4: giữ 3 octet đầu (/24) để cho phép sai lệch nhỏ IP di động
    const parts = clean.split('.');
    return parts.slice(0, 3).join('.');
  }
  if (clean.includes(':')) {
    // IPv6: giữ 4 nhóm đầu (/64)
    const parts = clean.split(':');
    return parts.slice(0, 4).join(':');
  }
  return clean;
}

function sha256(value) {
  return crypto
    .createHmac('sha256', HASH_SALT)
    .update(String(value || ''))
    .digest('hex');
}

function generateRandomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function getOrSetVisitorId(req, res) {
  let visitorId = req.signedCookies && req.signedCookies.yt_vid;
  if (!visitorId || typeof visitorId !== 'string' || visitorId.length < 16) {
    visitorId = generateRandomToken(24);
    res.cookie('yt_vid', visitorId, {
      httpOnly: true,
      signed: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 24 * 60 * 60 * 1000, // 24 giờ
    });
  }
  return visitorId;
}

function ensureCsrfToken(req, res) {
  let token = req.signedCookies && req.signedCookies._csrf_token;
  if (!token || typeof token !== 'string' || token.length < 16) {
    token = generateRandomToken(24);
    res.cookie('_csrf_token', token, {
      httpOnly: true,
      signed: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 24 * 60 * 60 * 1000,
    });
  }
  return token;
}

function verifyCsrf(req, res, next) {
  const cookieToken = req.signedCookies && req.signedCookies._csrf_token;
  const sentToken =
    (req.body && req.body._csrf) ||
    req.headers['x-csrf-token'] ||
    (req.query && req.query._csrf);

  if (!cookieToken || !sentToken || cookieToken !== sentToken) {
    if (req.xhr || (req.headers.accept && req.headers.accept.includes('application/json'))) {
      return res.status(403).json({
        ok: false,
        message: 'Phiên bảo mật không hợp lệ (CSRF). Vui lòng tải lại trang.',
      });
    }
    return res.status(403).send('Phiên bảo mật không hợp lệ (CSRF). Vui lòng quay lại và tải lại trang.');
  }
  next();
}

function parseCodes(raw) {
  if (Array.isArray(raw)) {
    return raw.map((c) => String(c).trim()).filter(Boolean);
  }
  return String(raw || '')
    .split(/[\r\n,;]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

function isValidHttpUrl(str) {
  try {
    const u = new URL(str);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

module.exports = {
  getClientIp,
  normalizeIp,
  getIpPrefix,
  sha256,
  generateRandomToken,
  getOrSetVisitorId,
  ensureCsrfToken,
  verifyCsrf,
  parseCodes,
  isValidHttpUrl,
};
