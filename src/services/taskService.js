const pool = require('../db/pool');

async function getSetting(key, defaultValue = '') {
  const res = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
  if (res.rows.length === 0) return defaultValue;
  return res.rows[0].value;
}

async function setSetting(key, value) {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, String(value)]
  );
}

async function logEvent({ eventType, linkId = null, channelId = null, taskId = null, visitorId = '', ipHash = '' }) {
  try {
    await pool.query(
      `INSERT INTO events (event_type, link_id, channel_id, task_id, visitor_id, ip_hash)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [eventType, linkId, channelId, taskId, visitorId, ipHash]
    );
  } catch (err) {
    console.error('[Event] Không thể ghi log sự kiện:', err.message);
  }
}

/**
 * Chọn nhiệm vụ theo kiểu xoay vòng cân bằng:
 * - Chỉ chọn task đang bật (t.is_active = TRUE) thuộc kênh đang bật (c.is_active = TRUE).
 * - Kiểm tra giới hạn lượt giao mỗi ngày (daily_limit > 0).
 * - Ưu tiên nhiệm vụ có (số lượt giao 24h / trọng số) nhỏ nhất.
 */
async function pickBalancedTask({ linkId, excludeTaskId = null }) {
  const { rows } = await pool.query(
    `SELECT
       t.*,
       c.name AS channel_name,
       c.url AS channel_url,
       COUNT(a.id) FILTER (WHERE a.assigned_at >= CURRENT_DATE) AS today_count,
       COUNT(a.id) FILTER (WHERE a.assigned_at >= NOW() - INTERVAL '24 hours') AS recent_count
     FROM tasks_pool t
     INNER JOIN channels c ON c.id = t.channel_id
     LEFT JOIN assignments a ON a.task_id = t.id
     WHERE t.link_id = $1
       AND t.is_active = TRUE
       AND c.is_active = TRUE
     GROUP BY t.id, c.id`,
    [linkId]
  );

  let candidates = rows.filter((r) => {
    const limit = Number(r.daily_limit) || 0;
    const todayCount = Number(r.today_count) || 0;
    return limit === 0 || todayCount < limit;
  });

  if (excludeTaskId !== null && candidates.length > 1) {
    candidates = candidates.filter((r) => r.id !== Number(excludeTaskId));
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    const scoreA = (Number(a.recent_count) || 0) / Math.max(1, Number(a.weight) || 1);
    const scoreB = (Number(b.recent_count) || 0) / Math.max(1, Number(b.weight) || 1);
    if (scoreA !== scoreB) return scoreA - scoreB;
    return Math.random() - 0.5;
  });

  return candidates[0];
}

async function assignTask({ linkId, visitorId, ipHash, ipPrefix, uaHash, isReroll = false, excludeTaskId = null }) {
  const chosen = await pickBalancedTask({ linkId, excludeTaskId });
  if (!chosen) return null;

  const rerollIncrement = isReroll ? 1 : 0;

  const { rows } = await pool.query(
    `INSERT INTO assignments (
       visitor_id, link_id, task_id, ip_hash, ip_prefix, ua_hash,
       reroll_count, assigned_at, expires_at, completed_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW() + INTERVAL '24 hours', NULL)
     ON CONFLICT (visitor_id, link_id)
     DO UPDATE SET
       task_id = EXCLUDED.task_id,
       ip_hash = EXCLUDED.ip_hash,
       ip_prefix = EXCLUDED.ip_prefix,
       ua_hash = EXCLUDED.ua_hash,
       reroll_count = CASE WHEN $8 THEN assignments.reroll_count + 1 ELSE 0 END,
       assigned_at = NOW(),
       expires_at = NOW() + INTERVAL '24 hours',
       completed_at = NULL
     RETURNING *`,
    [visitorId, linkId, chosen.id, ipHash, ipPrefix, uaHash, rerollIncrement, isReroll]
  );

  await logEvent({
    eventType: isReroll ? 'reroll' : 'assigned',
    linkId,
    channelId: chosen.channel_id,
    taskId: chosen.id,
    visitorId,
    ipHash,
  });

  return { assignment: rows[0], task: chosen };
}

async function getOrCreateAssignment({ link, visitorId, ipHash, ipPrefix, uaHash }) {
  const existing = await pool.query(
    `SELECT
       a.*,
       t.keyword, t.image_url, t.video_id, t.valid_codes, t.hint_timestamp, t.channel_id,
       c.name AS channel_name, c.url AS channel_url
     FROM assignments a
     INNER JOIN tasks_pool t ON t.id = a.task_id
     INNER JOIN channels c ON c.id = t.channel_id
     WHERE a.visitor_id = $1
       AND a.link_id = $2
       AND a.expires_at > NOW()
     LIMIT 1`,
    [visitorId, link.id]
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    return {
      assignment: row,
      task: {
        id: row.task_id,
        channel_id: row.channel_id,
        channel_name: row.channel_name,
        channel_url: row.channel_url,
        keyword: row.keyword,
        image_url: row.image_url,
        video_id: row.video_id,
        valid_codes: row.valid_codes,
        hint_timestamp: row.hint_timestamp,
      },
      isNew: false,
    };
  }

  const created = await assignTask({
    linkId: link.id,
    visitorId,
    ipHash,
    ipPrefix,
    uaHash,
    isReroll: false,
  });

  if (!created) return null;
  return { ...created, isNew: true };
}

async function countRecentCodeFails(ipHash) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS fail_count
     FROM events
     WHERE ip_hash = $1
       AND event_type = 'code_fail'
       AND created_at >= NOW() - INTERVAL '10 minutes'`,
    [ipHash]
  );
  return rows[0]?.fail_count || 0;
}

module.exports = {
  getSetting,
  setSetting,
  logEvent,
  pickBalancedTask,
  assignTask,
  getOrCreateAssignment,
  countRecentCodeFails,
};
