const express = require('express');
const rateLimit = require('express-rate-limit');
const pool = require('../db/pool');
const {
  getClientIp,
  getIpPrefix,
  sha256,
  generateRandomToken,
  getOrSetVisitorId,
  ensureCsrfToken,
  verifyCsrf,
} = require('../utils/security');
const {
  getSetting,
  logEvent,
  assignTask,
  getOrCreateAssignment,
  countRecentCodeFails,
} = require('../services/taskService');

const router = express.Router();

const verifyLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.' },
});

router.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(500).json({ ok: false });
  }
});

router.get('/img/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(404).end();
  const { rows } = await pool.query('SELECT mime_type, data FROM uploaded_images WHERE id = $1 LIMIT 1', [id]);
  if (rows.length === 0) return res.status(404).end();
  res.setHeader('Content-Type', rows[0].mime_type);
  res.setHeader('Cache-Control', 'public, max-age=604800');
  res.send(rows[0].data);
});

router.get('/', async (req, res) => {
  const siteTitle = await getSetting('site_title', 'HỆ THỐNG SEO YOUTUBE');
  res.render('home', { siteTitle });
});

router.get('/go/:slug', async (req, res) => {
  const { slug } = req.params;
  const siteTitle = await getSetting('site_title', 'HỆ THỐNG SEO YOUTUBE');

  const linkRes = await pool.query(
    'SELECT id, slug, title, wait_seconds, is_active FROM links WHERE slug = $1 AND is_active = TRUE LIMIT 1',
    [slug]
  );

  if (linkRes.rows.length === 0) {
    return res.status(404).render('error', {
      siteTitle,
      title: 'Không tìm thấy liên kết',
      message: 'Liên kết nhiệm vụ này không tồn tại hoặc đã tạm ngưng.',
      backUrl: '/',
    });
  }

  const link = linkRes.rows[0];
  const visitorId = getOrSetVisitorId(req, res);
  const csrfToken = ensureCsrfToken(req, res);
  const ip = getClientIp(req);
  const ipHash = sha256(ip);
  const ipPrefix = getIpPrefix(ip);
  const uaHash = sha256(req.headers['user-agent'] || '');

  const result = await getOrCreateAssignment({
    link,
    visitorId,
    ipHash,
    ipPrefix,
    uaHash,
  });

  if (!result) {
    return res.status(503).render('error', {
      siteTitle,
      title: 'Chưa có nhiệm vụ khả dụng',
      message: 'Hiện tại kho nhiệm vụ cho liên kết này đã tạm hết hoặc đang bảo trì. Vui lòng quay lại sau.',
      backUrl: '/',
    });
  }

  await logEvent({
    eventType: 'visit',
    linkId: link.id,
    channelId: result.task.channel_id,
    taskId: result.task.id,
    visitorId,
    ipHash,
  });

  const elapsedSeconds = Math.floor(
    (Date.now() - new Date(result.assignment.assigned_at).getTime()) / 1000
  );
  const remainingWaitSeconds = Math.max(0, Number(link.wait_seconds) - elapsedSeconds);
  const rerollsLeft = Math.max(0, 2 - Number(result.assignment.reroll_count || 0));

  let bannerMessage = '';
  if (req.query.err === 'invalid_return') {
    bannerMessage = 'Phiên vượt link không hợp lệ, đã hết hạn hoặc bạn quay lại quá sớm. Vui lòng thực hiện lại nhiệm vụ.';
  }

  // Tuyệt đối không truyền valid_codes, video_id, target_url ra HTML/JS
  res.render('go', {
    siteTitle,
    csrfToken,
    link: {
      slug: link.slug,
      title: link.title,
      waitSeconds: Number(link.wait_seconds),
    },
    task: {
      keyword: result.task.keyword,
      imageUrl: result.task.image_url,
      hintTimestamp: result.task.hint_timestamp,
      channelName: result.task.channel_name,
      channelUrl: result.task.channel_url,
    },
    remainingWaitSeconds,
    rerollsLeft,
    bannerMessage,
  });
});

router.post('/go/:slug/reroll', verifyCsrf, async (req, res) => {
  const { slug } = req.params;
  const visitorId = req.signedCookies && req.signedCookies.yt_vid;
  if (!visitorId) {
    return res.status(400).json({ ok: false, message: 'Phiên truy cập hết hạn. Vui lòng tải lại trang.' });
  }

  const linkRes = await pool.query(
    'SELECT id, slug, wait_seconds FROM links WHERE slug = $1 AND is_active = TRUE LIMIT 1',
    [slug]
  );
  if (linkRes.rows.length === 0) {
    return res.status(404).json({ ok: false, message: 'Liên kết không tồn tại.' });
  }
  const link = linkRes.rows[0];

  const assignRes = await pool.query(
    'SELECT * FROM assignments WHERE visitor_id = $1 AND link_id = $2 AND expires_at > NOW() LIMIT 1',
    [visitorId, link.id]
  );
  if (assignRes.rows.length === 0) {
    return res.status(400).json({ ok: false, message: 'Chưa có nhiệm vụ. Vui lòng tải lại trang.' });
  }
  const current = assignRes.rows[0];

  if (Number(current.reroll_count) >= 2) {
    return res.status(400).json({ ok: false, message: 'Bạn đã hết lượt đổi từ khoá (tối đa 2 lần).' });
  }

  const ip = getClientIp(req);
  const ipHash = sha256(ip);
  const ipPrefix = getIpPrefix(ip);
  const uaHash = sha256(req.headers['user-agent'] || '');

  const next = await assignTask({
    linkId: link.id,
    visitorId,
    ipHash,
    ipPrefix,
    uaHash,
    isReroll: true,
    excludeTaskId: current.task_id,
  });

  if (!next || next.task.id === current.task_id) {
    return res.status(400).json({
      ok: false,
      message: 'Hiện không còn từ khoá khác trong kho nhiệm vụ để đổi.',
    });
  }

  return res.json({
    ok: true,
    keyword: next.task.keyword,
    imageUrl: next.task.image_url,
    hintTimestamp: next.task.hint_timestamp,
    channelName: next.task.channel_name,
    channelUrl: next.task.channel_url,
    waitSeconds: Number(link.wait_seconds),
    rerollsLeft: Math.max(0, 2 - Number(next.assignment.reroll_count)),
  });
});

router.post('/go/:slug/event', verifyCsrf, async (req, res) => {
  const { slug } = req.params;
  const { type } = req.body || {};
  const allowed = ['guide_click', 'download'];
  if (!allowed.includes(type)) {
    return res.status(400).json({ ok: false });
  }

  const visitorId = (req.signedCookies && req.signedCookies.yt_vid) || '';
  const ipHash = sha256(getClientIp(req));

  const linkRes = await pool.query('SELECT id FROM links WHERE slug = $1 LIMIT 1', [slug]);
  if (linkRes.rows.length === 0) {
    return res.status(404).json({ ok: false });
  }
  const linkId = linkRes.rows[0].id;

  let taskId = null;
  let channelId = null;
  if (visitorId) {
    const aRes = await pool.query(
      `SELECT a.task_id, t.channel_id
       FROM assignments a
       INNER JOIN tasks_pool t ON t.id = a.task_id
       WHERE a.visitor_id = $1 AND a.link_id = $2
       LIMIT 1`,
      [visitorId, linkId]
    );
    if (aRes.rows.length > 0) {
      taskId = aRes.rows[0].task_id;
      channelId = aRes.rows[0].channel_id;
    }
  }

  await logEvent({
    eventType: type,
    linkId,
    channelId,
    taskId,
    visitorId,
    ipHash,
  });

  res.json({ ok: true });
});

router.post('/go/:slug/verify', verifyLimiter, verifyCsrf, async (req, res) => {
  const { slug } = req.params;
  const rawCode = (req.body && req.body.code) || '';
  const submittedCode = String(rawCode).trim().toLowerCase();

  const visitorId = req.signedCookies && req.signedCookies.yt_vid;
  if (!visitorId) {
    return res.status(400).json({
      ok: false,
      message: 'Phiên trình duyệt không hợp lệ hoặc đã hết hạn. Vui lòng tải lại trang.',
    });
  }

  const ip = getClientIp(req);
  const ipHash = sha256(ip);
  const ipPrefix = getIpPrefix(ip);
  const uaHash = sha256(req.headers['user-agent'] || '');

  // Giới hạn nhập sai 5 lần / 10 phút / IP
  const recentFails = await countRecentCodeFails(ipHash);
  if (recentFails >= 5) {
    return res.status(429).json({
      ok: false,
      message: 'Bạn đã nhập sai quá 5 lần trong 10 phút. Vui lòng đợi 10 phút rồi thử lại.',
    });
  }

  if (!submittedCode) {
    return res.status(400).json({
      ok: false,
      message: 'Vui lòng nhập mã xác minh lấy từ video.',
    });
  }

  const linkRes = await pool.query(
    'SELECT id, slug, bypass_url, wait_seconds FROM links WHERE slug = $1 AND is_active = TRUE LIMIT 1',
    [slug]
  );
  if (linkRes.rows.length === 0) {
    return res.status(404).json({ ok: false, message: 'Liên kết không tồn tại hoặc đã tắt.' });
  }
  const link = linkRes.rows[0];

  const assignRes = await pool.query(
    `SELECT a.*, t.valid_codes, t.channel_id
     FROM assignments a
     INNER JOIN tasks_pool t ON t.id = a.task_id
     WHERE a.visitor_id = $1 AND a.link_id = $2 AND a.expires_at > NOW()
     LIMIT 1`,
    [visitorId, link.id]
  );

  if (assignRes.rows.length === 0) {
    return res.status(400).json({
      ok: false,
      message: 'Nhiệm vụ của bạn đã hết hạn. Vui lòng tải lại trang để nhận nhiệm vụ mới.',
    });
  }

  const assignment = assignRes.rows[0];

  // Kiểm tra thời gian chờ tối thiểu theo mốc giờ server
  const elapsedSeconds = Math.floor(
    (Date.now() - new Date(assignment.assigned_at).getTime()) / 1000
  );
  if (elapsedSeconds < Number(link.wait_seconds)) {
    const remain = Number(link.wait_seconds) - elapsedSeconds;
    return res.status(400).json({
      ok: false,
      message: `Vui lòng xem video thêm ${remain} giây nữa trước khi xác minh.`,
      remainingWaitSeconds: remain,
    });
  }

  const validCodes = (assignment.valid_codes || []).map((c) => String(c).trim().toLowerCase());
  const isMatch = validCodes.includes(submittedCode);

  if (!isMatch) {
    await logEvent({
      eventType: 'code_fail',
      linkId: link.id,
      channelId: assignment.channel_id,
      taskId: assignment.task_id,
      visitorId,
      ipHash,
    });
    const left = Math.max(0, 4 - recentFails);
    return res.status(400).json({
      ok: false,
      message: `Mã xác minh chưa đúng hoặc không thuộc nhiệm vụ được giao cho bạn (còn ${left} lần thử).`,
    });
  }

  // Đúng code -> tạo session_key hạn 30 phút
  const sessionKey = generateRandomToken(24);

  await pool.query('UPDATE assignments SET completed_at = NOW() WHERE id = $1', [assignment.id]);

  await pool.query(
    `INSERT INTO session_keys
       (session_key, visitor_id, assignment_id, link_id, ip_hash, ip_prefix, ua_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW() + INTERVAL '30 minutes')`,
    [sessionKey, visitorId, assignment.id, link.id, ipHash, ipPrefix, uaHash]
  );

  await logEvent({
    eventType: 'code_success',
    linkId: link.id,
    channelId: assignment.channel_id,
    taskId: assignment.task_id,
    visitorId,
    ipHash,
  });

  // Lưu thêm cookie dự phòng 30 phút trong trường hợp link vượt không truyền query ?k=
  res.cookie('yt_sk', sessionKey, {
    httpOnly: true,
    signed: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 30 * 60 * 1000,
  });

  const baseUrl = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const returnFullUrl = `${baseUrl}/return?k=${encodeURIComponent(sessionKey)}`;

  let redirectUrl = (link.bypass_url || '').trim();
  if (!redirectUrl) {
    redirectUrl = returnFullUrl;
  } else {
    redirectUrl = redirectUrl
      .replace(/\{session_key\}/gi, encodeURIComponent(sessionKey))
      .replace(/\{k\}/gi, encodeURIComponent(sessionKey))
      .replace(/\{return_url\}/gi, encodeURIComponent(returnFullUrl));
  }

  return res.json({
    ok: true,
    message: 'Xác minh thành công! Đang chuyển trang...',
    redirectUrl,
  });
});

router.get('/return', async (req, res) => {
  const siteTitle = await getSetting('site_title', 'HỆ THỐNG SEO YOUTUBE');
  const keyFromQuery = req.query.k ? String(req.query.k).trim() : '';
  const keyFromCookie = (req.signedCookies && req.signedCookies.yt_sk) || '';
  const sessionKey = keyFromQuery || keyFromCookie;

  if (!sessionKey) {
    return res.status(403).render('error', {
      siteTitle,
      title: 'Truy cập không hợp lệ',
      message: 'Bạn chưa hoàn thành bước xác minh nhiệm vụ. Vui lòng thực hiện từ đầu.',
      backUrl: '/',
    });
  }

  const keyRes = await pool.query(
    `SELECT sk.*, l.slug, l.title AS link_title, l.target_url, l.bypass_url, l.bypass_min_seconds,
            a.task_id, t.channel_id
     FROM session_keys sk
     INNER JOIN links l ON l.id = sk.link_id
     LEFT JOIN assignments a ON a.id = sk.assignment_id
     LEFT JOIN tasks_pool t ON t.id = a.task_id
     WHERE sk.session_key = $1
     LIMIT 1`,
    [sessionKey]
  );

  if (keyRes.rows.length === 0) {
    res.clearCookie('yt_sk');
    return res.status(403).render('error', {
      siteTitle,
      title: 'Mã phiên không tồn tại',
      message: 'Liên kết quay về không hợp lệ. Vui lòng làm lại nhiệm vụ.',
      backUrl: '/',
    });
  }

  const row = keyRes.rows[0];
  const backToGo = `/go/${encodeURIComponent(row.slug)}?err=invalid_return`;

  const visitorId = (req.signedCookies && req.signedCookies.yt_vid) || '';
  const ip = getClientIp(req);
  const ipHash = sha256(ip);
  const ipPrefix = getIpPrefix(ip);
  const uaHash = sha256(req.headers['user-agent'] || '');

  const isExpired = new Date(row.expires_at).getTime() <= Date.now();
  const isUsed = Boolean(row.used_at);
  const sameVisitor = visitorId && visitorId === row.visitor_id;
  const sameUa = uaHash === row.ua_hash;
  const sameIpOrSubnet = ipHash === row.ip_hash || (row.ip_prefix && ipPrefix === row.ip_prefix);
  const elapsedSinceRedirect = Math.floor((Date.now() - new Date(row.created_at).getTime()) / 1000);
  const hasExternalBypass = Boolean((row.bypass_url || '').trim());
  const minSeconds = hasExternalBypass ? Number(row.bypass_min_seconds || 0) : 0;

  if (isUsed || isExpired || !sameVisitor || !sameUa || !sameIpOrSubnet || elapsedSinceRedirect < minSeconds) {
    res.clearCookie('yt_sk');
    return res.redirect(backToGo);
  }

  // Đánh dấu đã dùng 1 lần (atomic)
  const updateRes = await pool.query(
    `UPDATE session_keys
     SET used_at = NOW()
     WHERE id = $1 AND used_at IS NULL
     RETURNING id`,
    [row.id]
  );

  if (updateRes.rows.length === 0) {
    res.clearCookie('yt_sk');
    return res.redirect(backToGo);
  }

  res.clearCookie('yt_sk');

  await logEvent({
    eventType: 'return_success',
    linkId: row.link_id,
    channelId: row.channel_id || null,
    taskId: row.task_id || null,
    visitorId,
    ipHash,
  });

  const csrfToken = ensureCsrfToken(req, res);

  return res.render('return', {
    siteTitle,
    csrfToken,
    slug: row.slug,
    linkTitle: row.link_title || 'Liên kết tải xuống của bạn',
    targetUrl: row.target_url,
  });
});

module.exports = router;
