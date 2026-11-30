const express = require('express');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const pool = require('../db/pool');
const {
  ensureCsrfToken,
  verifyCsrf,
  parseCodes,
  generateRandomToken,
  isValidHttpUrl,
} = require('../utils/security');
const { getSetting, setSetting } = require('../services/taskService');

const router = express.Router();

const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const imageStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext) ? ext : '.png';
    cb(null, `task-${Date.now()}-${generateRandomToken(6)}${safeExt}`);
  },
});

const uploadImage = multer({
  storage: imageStorage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Chỉ hỗ trợ file ảnh (PNG, JPG, WEBP, GIF, SVG).'));
  },
});

const uploadBackup = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Quá nhiều lần đăng nhập sai. Vui lòng thử lại sau 15 phút.',
});

function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin === true) {
    return next();
  }
  return res.redirect(`${req.baseUrl || '/admin'}/login`);
}

async function verifyAdminCredentials(username, plainPassword) {
  const dbUsername = await getSetting('admin_username', '');
  const expectedUsername = (dbUsername || process.env.ADMIN_USERNAME || 'admin').trim();
  if (String(username || '').trim() !== expectedUsername) {
    return { ok: false, username: expectedUsername };
  }

  const dbHash = await getSetting('admin_password_hash', '');
  let passOk = false;
  if (dbHash) {
    passOk = await bcrypt.compare(plainPassword, dbHash);
  } else if (process.env.ADMIN_PASSWORD_HASH) {
    passOk = await bcrypt.compare(plainPassword, process.env.ADMIN_PASSWORD_HASH);
  } else if (process.env.ADMIN_PASSWORD) {
    passOk = plainPassword === process.env.ADMIN_PASSWORD;
  }
  return { ok: passOk, username: expectedUsername };
}

router.get('/login', async (req, res) => {
  if (req.session && req.session.isAdmin) {
    return res.redirect(req.baseUrl || '/admin');
  }
  const csrfToken = ensureCsrfToken(req, res);
  const siteTitle = await getSetting('site_title', 'HỆ THỐNG SEO YOUTUBE');
  res.render('admin_login', { siteTitle, csrfToken, error: '' });
});

router.post('/login', loginLimiter, verifyCsrf, async (req, res) => {
  const username = String((req.body && req.body.username) || '');
  const password = String((req.body && req.body.password) || '');
  const siteTitle = await getSetting('site_title', 'HỆ THỐNG SEO YOUTUBE');
  const csrfToken = ensureCsrfToken(req, res);

  const auth = await verifyAdminCredentials(username, password);
  if (!auth.ok) {
    return res.status(401).render('admin_login', {
      siteTitle,
      csrfToken,
      error: 'Tài khoản hoặc mật khẩu không đúng.',
    });
  }

  req.session.regenerate((err) => {
    if (err) {
      return res.status(500).render('admin_login', {
        siteTitle,
        csrfToken,
        error: 'Lỗi khởi tạo phiên đăng nhập.',
      });
    }
    req.session.isAdmin = true;
    req.session.adminUser = auth.username;
    res.redirect(req.baseUrl || '/admin');
  });
});

router.post('/logout', requireAdmin, verifyCsrf, (req, res) => {
  const base = req.baseUrl || '/admin';
  req.session.destroy(() => {
    res.redirect(`${base}/login`);
  });
});

function adminRedirect(req, res, { tab = 'stats', msg = '', err = '', extra = '' } = {}) {
  const params = new URLSearchParams();
  if (tab) params.set('tab', tab);
  if (msg) params.set('msg', msg);
  if (err) params.set('err', err);
  let qs = params.toString();
  if (extra) qs += (qs ? '&' : '') + extra;
  const base = req.baseUrl || '/admin';
  return res.redirect(base + (qs ? '?' + qs : ''));
}

router.get('/', requireAdmin, async (req, res) => {
  const csrfToken = ensureCsrfToken(req, res);
  const siteTitle = await getSetting('site_title', 'HỆ THỐNG SEO YOUTUBE');
  const defaultBypassUrl = await getSetting('default_bypass_url', '');
  const baseUrl = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const selectedLinkId = req.query.link_id ? Number(req.query.link_id) : null;
  const activeTab = ['stats', 'channels', 'links', 'tasks', 'settings'].includes(req.query.tab)
    ? req.query.tab
    : 'stats';
  const range = ['today', '7d', '30d', 'all'].includes(req.query.range) ? req.query.range : '7d';
  const searchQuery = (req.query.q || '').trim();
  const newShortUrl = (req.query.new_url || '').trim();
  const flash = req.query.msg || '';
  const flashErr = req.query.err || '';

  let eventTimeFilter = '';
  if (range === 'today') {
    eventTimeFilter = 'AND e.created_at >= CURRENT_DATE';
  } else if (range === '7d') {
    eventTimeFilter = "AND e.created_at >= NOW() - INTERVAL '7 days'";
  } else if (range === '30d') {
    eventTimeFilter = "AND e.created_at >= NOW() - INTERVAL '30 days'";
  }

  const [channelsRes, linksRes, tasksRes, slugStatsRes, channelStatsRes, taskStatsRes, dbCountsRes] =
    await Promise.all([
      pool.query('SELECT * FROM channels ORDER BY id DESC'),
      pool.query(
        `SELECT l.*,
                COUNT(e.id) FILTER (WHERE e.event_type = 'visit')::int AS clicks
         FROM links l
         LEFT JOIN events e ON e.link_id = l.id
         ${searchQuery ? 'WHERE l.target_url ILIKE $1 OR l.slug ILIKE $1 OR l.title ILIKE $1' : ''}
         GROUP BY l.id
         ORDER BY l.id DESC`,
        searchQuery ? [`%${searchQuery}%`] : []
      ),
      pool.query(
        `SELECT t.*, c.name AS channel_name, l.slug AS link_slug
         FROM tasks_pool t
         INNER JOIN channels c ON c.id = t.channel_id
         LEFT JOIN links l ON l.id = t.link_id
         ${selectedLinkId ? 'WHERE t.link_id = $1' : ''}
         ORDER BY t.id DESC`,
        selectedLinkId ? [selectedLinkId] : []
      ),
      pool.query(`
        SELECT
          l.id, l.slug, l.title, l.is_active,
          COUNT(e.id) FILTER (WHERE e.event_type = 'visit' ${eventTimeFilter})::int AS visits,
          COUNT(e.id) FILTER (WHERE e.event_type IN ('assigned', 'reroll') ${eventTimeFilter})::int AS assigned,
          COUNT(e.id) FILTER (WHERE e.event_type = 'guide_click' ${eventTimeFilter})::int AS guide_clicks,
          COUNT(e.id) FILTER (WHERE e.event_type = 'code_success' ${eventTimeFilter})::int AS code_success,
          COUNT(e.id) FILTER (WHERE e.event_type = 'return_success' ${eventTimeFilter})::int AS return_success,
          COUNT(e.id) FILTER (WHERE e.event_type = 'download' ${eventTimeFilter})::int AS downloads
        FROM links l
        LEFT JOIN events e ON e.link_id = l.id
        GROUP BY l.id
        ORDER BY l.id DESC
      `),
      pool.query(`
        SELECT
          c.id, c.name, c.is_active,
          COUNT(e.id) FILTER (WHERE e.event_type IN ('assigned', 'reroll') ${eventTimeFilter})::int AS assigned,
          COUNT(e.id) FILTER (WHERE e.event_type = 'guide_click' ${eventTimeFilter})::int AS guide_clicks,
          COUNT(e.id) FILTER (WHERE e.event_type = 'code_success' ${eventTimeFilter})::int AS code_success,
          COUNT(e.id) FILTER (WHERE e.event_type = 'return_success' ${eventTimeFilter})::int AS return_success,
          COUNT(e.id) FILTER (WHERE e.event_type = 'download' ${eventTimeFilter})::int AS downloads
        FROM channels c
        LEFT JOIN events e ON e.channel_id = c.id
        GROUP BY c.id
        ORDER BY c.id DESC
      `),
      pool.query(`
        SELECT
          t.id, t.keyword, t.is_active, l.slug AS link_slug, c.name AS channel_name,
          COUNT(e.id) FILTER (WHERE e.event_type IN ('assigned', 'reroll') ${eventTimeFilter})::int AS assigned,
          COUNT(e.id) FILTER (WHERE e.event_type = 'guide_click' ${eventTimeFilter})::int AS guide_clicks,
          COUNT(e.id) FILTER (WHERE e.event_type = 'code_success' ${eventTimeFilter})::int AS code_success,
          COUNT(e.id) FILTER (WHERE e.event_type = 'return_success' ${eventTimeFilter})::int AS return_success,
          COUNT(e.id) FILTER (WHERE e.event_type = 'download' ${eventTimeFilter})::int AS downloads
        FROM tasks_pool t
        LEFT JOIN links l ON l.id = t.link_id
        INNER JOIN channels c ON c.id = t.channel_id
        LEFT JOIN events e ON e.task_id = t.id
        GROUP BY t.id, l.slug, c.name
        ORDER BY t.id DESC
        LIMIT 100
      `),
      pool.query(`
        SELECT
          (SELECT COUNT(*)::int FROM events) AS events_count,
          (SELECT COUNT(*)::int FROM session_keys) AS keys_count,
          (SELECT COUNT(*)::int FROM assignments) AS assignments_count
      `),
    ]);

  const summary = slugStatsRes.rows.reduce(
    (acc, r) => {
      acc.visits += r.visits;
      acc.codeSuccess += r.code_success;
      acc.returnSuccess += r.return_success;
      acc.downloads += r.downloads;
      return acc;
    },
    { visits: 0, codeSuccess: 0, returnSuccess: 0, downloads: 0 }
  );

  res.render('admin', {
    siteTitle,
    defaultBypassUrl,
    adminUser: (req.session && req.session.adminUser) || "admin",
    baseUrl,
    csrfToken,
    activeTab,
    range,
    searchQuery,
    newShortUrl,
    summary,
    dbCounts: dbCountsRes.rows[0] || { events_count: 0, keys_count: 0, assignments_count: 0 },
    channels: channelsRes.rows,
    links: linksRes.rows,
    tasks: tasksRes.rows,
    selectedLinkId,
    slugStats: slugStatsRes.rows,
    channelStats: channelStatsRes.rows,
    taskStats: taskStatsRes.rows,
    flash,
    flashErr,
  });
});

// === CÀI ĐẶT CHUNG ===
router.post('/settings', requireAdmin, verifyCsrf, async (req, res) => {
  const { site_title, default_bypass_url, new_password } = req.body;
  if (site_title && site_title.trim()) {
    await setSetting('site_title', site_title.trim());
  }
  if (typeof default_bypass_url === 'string') {
    const cleanBypass = default_bypass_url.trim();
    if (cleanBypass && !isValidHttpUrl(cleanBypass)) {
      return adminRedirect(req, res, { tab: 'settings', err: 'Link vượt mặc định phải là URL http/https hợp lệ.' });
    }
    await setSetting('default_bypass_url', cleanBypass);
  }
  if (new_password && new_password.trim().length >= 6) {
    const hash = await bcrypt.hash(new_password.trim(), 10);
    await setSetting('admin_password_hash', hash);
  } else if (new_password && new_password.trim().length > 0 && new_password.trim().length < 6) {
    return adminRedirect(req, res, { tab: 'settings', err: 'Mật khẩu mới phải từ 6 ký tự trở lên.' });
  }
  adminRedirect(req, res, { tab: 'settings', msg: 'Đã lưu cài đặt.' });
});

// === DỌN DỮ LIỆU LOG CŨ ===
router.post('/cleanup', requireAdmin, verifyCsrf, async (req, res) => {
  const days = [7, 30, 90].includes(Number(req.body.days)) ? Number(req.body.days) : 30;
  const [evRes, skRes, asRes] = await Promise.all([
    pool.query("DELETE FROM events WHERE created_at < NOW() - ($1 || ' days')::interval", [days]),
    pool.query("DELETE FROM session_keys WHERE expires_at < NOW() - INTERVAL '1 day'"),
    pool.query("DELETE FROM assignments WHERE expires_at < NOW() - INTERVAL '7 days'"),
  ]);
  const msg = `Đã dọn ${evRes.rowCount} log sự kiện (> ${days} ngày), ${skRes.rowCount} session_keys hết hạn và ${asRes.rowCount} assignments cũ.`;
  adminRedirect(req, res, { tab: 'settings', msg });
});

// === QUẢN LÝ KÊNH ===
router.post('/channels', requireAdmin, verifyCsrf, async (req, res) => {
  const { id, name, url, is_active } = req.body;
  if (!name || !name.trim()) {
    return adminRedirect(req, res, { tab: 'channels', err: 'Tên kênh không được để trống.' });
  }
  const active = is_active === 'on' || is_active === 'true' || is_active === '1';

  if (id) {
    await pool.query(
      'UPDATE channels SET name = $1, url = $2, is_active = $3, updated_at = NOW() WHERE id = $4',
      [name.trim(), (url || '').trim(), active, Number(id)]
    );
    return adminRedirect(req, res, { tab: 'channels', msg: 'Đã cập nhật kênh.' });
  }

  await pool.query(
    'INSERT INTO channels (name, url, is_active) VALUES ($1, $2, $3)',
    [name.trim(), (url || '').trim(), active]
  );
  adminRedirect(req, res, { tab: 'channels', msg: 'Đã thêm kênh mới.' });
});

router.post('/channels/:id/toggle', requireAdmin, verifyCsrf, async (req, res) => {
  await pool.query('UPDATE channels SET is_active = NOT is_active, updated_at = NOW() WHERE id = $1', [
    Number(req.params.id),
  ]);
  adminRedirect(req, res, { tab: 'channels', msg: 'Đã đổi trạng thái kênh.' });
});

router.post('/channels/:id/delete', requireAdmin, verifyCsrf, async (req, res) => {
  await pool.query('DELETE FROM channels WHERE id = $1', [Number(req.params.id)]);
  adminRedirect(req, res, { tab: 'channels', msg: 'Đã xoá kênh.' });
});

// === QUẢN LÝ LINK (SLUG) ===
router.post('/links', requireAdmin, verifyCsrf, async (req, res) => {
  const { id, slug, title, target_url, bypass_url, wait_seconds, bypass_min_seconds, is_active } = req.body;
  let cleanSlug = String(slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-');

  if (!cleanSlug) {
    cleanSlug = generateRandomToken(5).replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toLowerCase();
  }

  let finalBypass = String(bypass_url || '').trim();
  if (!finalBypass) {
    finalBypass = await getSetting('default_bypass_url', '');
  }

  if (!isValidHttpUrl(target_url)) {
    return adminRedirect(req, res, {
      tab: 'links',
      err: 'Link Gốc phải là đường dẫn hợp lệ (bắt đầu bằng http:// hoặc https://).',
    });
  }
  if (finalBypass && !isValidHttpUrl(finalBypass)) {
    return adminRedirect(req, res, {
      tab: 'links',
      err: 'Link vượt ngoài không hợp lệ (hoặc để trống để tải thẳng).',
    });
  }

  const waitSec = Math.max(0, parseInt(wait_seconds, 10) || 45);
  const bypassMinSec = Math.max(0, parseInt(bypass_min_seconds, 10) || 10);
  const active = is_active === 'on' || is_active === 'true' || is_active === '1';
  const baseUrl = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

  try {
    if (id) {
      await pool.query(
        `UPDATE links
         SET slug = $1, title = $2, target_url = $3, bypass_url = $4,
             wait_seconds = $5, bypass_min_seconds = $6, is_active = $7, updated_at = NOW()
         WHERE id = $8`,
        [cleanSlug, (title || '').trim(), target_url.trim(), finalBypass, waitSec, bypassMinSec, active, Number(id)]
      );
      return adminRedirect(req, res, { tab: 'links', msg: 'Đã cập nhật link.' });
    }

    await pool.query(
      `INSERT INTO links (slug, title, target_url, bypass_url, wait_seconds, bypass_min_seconds, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [cleanSlug, (title || '').trim(), target_url.trim(), finalBypass, waitSec, bypassMinSec, active]
    );
    return adminRedirect(req, res, {
      tab: 'links',
      msg: 'Đã rút gọn link thành công!',
      extra: `new_url=${encodeURIComponent(`${baseUrl}/go/${cleanSlug}`)}`,
    });
  } catch (err) {
    return adminRedirect(req, res, { tab: 'links', err: 'Slug đã tồn tại hoặc lỗi DB: ' + err.message });
  }
});

router.post('/links/:id/toggle', requireAdmin, verifyCsrf, async (req, res) => {
  await pool.query('UPDATE links SET is_active = NOT is_active, updated_at = NOW() WHERE id = $1', [
    Number(req.params.id),
  ]);
  adminRedirect(req, res, { tab: 'links', msg: 'Đã đổi trạng thái link.' });
});

router.post('/links/:id/delete', requireAdmin, verifyCsrf, async (req, res) => {
  await pool.query('DELETE FROM links WHERE id = $1', [Number(req.params.id)]);
  adminRedirect(req, res, { tab: 'links', msg: 'Đã xoá link.' });
});

// === QUẢN LÝ KHO NHIỆM VỤ ===
router.post('/tasks', requireAdmin, uploadImage.single('image_file'), verifyCsrf, async (req, res) => {
  const {
    id,
    link_id,
    channel_id,
    keyword,
    image_url,
    video_id,
    valid_codes,
    hint_timestamp,
    weight,
    daily_limit,
    is_active,
  } = req.body;

  const codes = parseCodes(valid_codes);
  let finalImageUrl = (image_url || '').trim();
  if (req.file) {
    finalImageUrl = `/uploads/${req.file.filename}`;
  }

  const parsedLinkId = link_id && String(link_id).trim() !== '' ? Number(link_id) : null;

  if (!channel_id || !keyword || !keyword.trim() || !finalImageUrl || codes.length === 0) {
    return adminRedirect(req, res, {
      tab: 'tasks',
      err: 'Vui lòng nhập đủ: Kênh, Từ khoá, Ảnh minh hoạ và ít nhất 1 Code.',
    });
  }

  const w = Math.max(1, parseInt(weight, 10) || 1);
  const limit = Math.max(0, parseInt(daily_limit, 10) || 0);
  const active = is_active === 'on' || is_active === 'true' || is_active === '1';

  if (id) {
    await pool.query(
      `UPDATE tasks_pool
       SET link_id = $1, channel_id = $2, keyword = $3, image_url = $4, video_id = $5,
           valid_codes = $6, hint_timestamp = $7, weight = $8, daily_limit = $9,
           is_active = $10, updated_at = NOW()
       WHERE id = $11`,
      [
        parsedLinkId,
        Number(channel_id),
        keyword.trim(),
        finalImageUrl,
        (video_id || '').trim(),
        codes,
        (hint_timestamp || '').trim(),
        w,
        limit,
        active,
        Number(id),
      ]
    );
    return adminRedirect(req, res, { tab: 'tasks', msg: 'Đã cập nhật nhiệm vụ.' });
  }

  await pool.query(
    `INSERT INTO tasks_pool
       (link_id, channel_id, keyword, image_url, video_id, valid_codes, hint_timestamp, weight, daily_limit, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      parsedLinkId,
      Number(channel_id),
      keyword.trim(),
      finalImageUrl,
      (video_id || '').trim(),
      codes,
      (hint_timestamp || '').trim(),
      w,
      limit,
      active,
    ]
  );

  adminRedirect(req, res, { tab: 'tasks', msg: 'Đã thêm nhiệm vụ vào kho.' });
});

router.post('/tasks/:id/toggle', requireAdmin, verifyCsrf, async (req, res) => {
  await pool.query('UPDATE tasks_pool SET is_active = NOT is_active, updated_at = NOW() WHERE id = $1', [
    Number(req.params.id),
  ]);
  adminRedirect(req, res, { tab: 'tasks', msg: 'Đã đổi trạng thái nhiệm vụ.' });
});

router.post('/tasks/:id/delete', requireAdmin, verifyCsrf, async (req, res) => {
  await pool.query('DELETE FROM tasks_pool WHERE id = $1', [Number(req.params.id)]);
  adminRedirect(req, res, { tab: 'tasks', msg: 'Đã xoá nhiệm vụ.' });
});

// === XUẤT / NHẬP BACKUP JSON ===
router.get('/backup/export', requireAdmin, async (req, res) => {
  const [settingsRes, channelsRes, linksRes, tasksRes] = await Promise.all([
    pool.query("SELECT key, value FROM settings WHERE key <> 'admin_password_hash'"),
    pool.query('SELECT * FROM channels ORDER BY id ASC'),
    pool.query('SELECT * FROM links ORDER BY id ASC'),
    pool.query('SELECT * FROM tasks_pool ORDER BY id ASC'),
  ]);

  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: settingsRes.rows,
    channels: channelsRes.rows,
    links: linksRes.rows,
    tasks_pool: tasksRes.rows,
  };

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="yt-task-backup-${Date.now()}.json"`);
  res.send(JSON.stringify(payload, null, 2));
});

router.post('/backup/import', requireAdmin, uploadBackup.single('backup_file'), verifyCsrf, async (req, res) => {
  if (!req.file) {
    return res.redirect((req.baseUrl || "/admin") + "?err=" + encodeURIComponent('Vui lòng chọn file JSON backup.'));
  }

  let data;
  try {
    data = JSON.parse(req.file.buffer.toString('utf8'));
  } catch {
    return res.redirect((req.baseUrl || "/admin") + "?err=" + encodeURIComponent('File JSON không hợp lệ.'));
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (Array.isArray(data.settings)) {
      for (const s of data.settings) {
        if (s.key && s.key !== 'admin_password_hash') {
          await client.query(
            `INSERT INTO settings (key, value, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
            [s.key, String(s.value || '')]
          );
        }
      }
    }

    const channelMap = new Map();
    if (Array.isArray(data.channels)) {
      for (const ch of data.channels) {
        const exist = await client.query('SELECT id FROM channels WHERE name = $1 LIMIT 1', [ch.name]);
        if (exist.rows.length > 0) {
          await client.query(
            'UPDATE channels SET url = $1, is_active = $2, updated_at = NOW() WHERE id = $3',
            [ch.url || '', ch.is_active !== false, exist.rows[0].id]
          );
          channelMap.set(ch.id, exist.rows[0].id);
        } else {
          const ins = await client.query(
            'INSERT INTO channels (name, url, is_active) VALUES ($1, $2, $3) RETURNING id',
            [ch.name, ch.url || '', ch.is_active !== false]
          );
          channelMap.set(ch.id, ins.rows[0].id);
        }
      }
    }

    const linkMap = new Map();
    if (Array.isArray(data.links)) {
      for (const l of data.links) {
        const ins = await client.query(
          `INSERT INTO links (slug, title, target_url, bypass_url, wait_seconds, bypass_min_seconds, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (slug) DO UPDATE SET
             title = EXCLUDED.title,
             target_url = EXCLUDED.target_url,
             bypass_url = EXCLUDED.bypass_url,
             wait_seconds = EXCLUDED.wait_seconds,
             bypass_min_seconds = EXCLUDED.bypass_min_seconds,
             is_active = EXCLUDED.is_active,
             updated_at = NOW()
           RETURNING id`,
          [
            l.slug,
            l.title || '',
            l.target_url,
            l.bypass_url,
            Number(l.wait_seconds ?? 45),
            Number(l.bypass_min_seconds ?? 10),
            l.is_active !== false,
          ]
        );
        linkMap.set(l.id, ins.rows[0].id);
      }
    }

    if (Array.isArray(data.tasks_pool)) {
      for (const t of data.tasks_pool) {
        const newLinkId = t.link_id ? linkMap.get(t.link_id) || null : null;
        const newChannelId = channelMap.get(t.channel_id);
        if (!newChannelId) continue;

        const existTask = await client.query(
          'SELECT id FROM tasks_pool WHERE link_id IS NOT DISTINCT FROM $1 AND keyword = $2 LIMIT 1',
          [newLinkId, t.keyword]
        );
        if (existTask.rows.length > 0) {
          await client.query(
            `UPDATE tasks_pool
             SET channel_id = $1, image_url = $2, video_id = $3, valid_codes = $4,
                 hint_timestamp = $5, weight = $6, daily_limit = $7, is_active = $8, updated_at = NOW()
             WHERE id = $9`,
            [
              newChannelId,
              t.image_url,
              t.video_id || '',
              parseCodes(t.valid_codes),
              t.hint_timestamp || '',
              Number(t.weight || 1),
              Number(t.daily_limit || 0),
              t.is_active !== false,
              existTask.rows[0].id,
            ]
          );
        } else {
          await client.query(
            `INSERT INTO tasks_pool
               (link_id, channel_id, keyword, image_url, video_id, valid_codes, hint_timestamp, weight, daily_limit, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              newLinkId,
              newChannelId,
              t.keyword,
              t.image_url,
              t.video_id || '',
              parseCodes(t.valid_codes),
              t.hint_timestamp || '',
              Number(t.weight || 1),
              Number(t.daily_limit || 0),
              t.is_active !== false,
            ]
          );
        }
      }
    }

    await client.query('COMMIT');
    adminRedirect(req, res, { tab: 'settings', msg: 'Đã nhập backup thành công!' });
  } catch (err) {
    await client.query('ROLLBACK');
    adminRedirect(req, res, { tab: 'settings', err: 'Lỗi khi nhập backup: ' + err.message });
  } finally {
    client.release();
  }
});

module.exports = router;
