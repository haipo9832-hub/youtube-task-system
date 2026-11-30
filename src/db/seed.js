require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('./pool');
const runMigration = require('./migrate');

async function seed() {
  await runMigration();

  console.log('[Seed] Đang khởi tạo dữ liệu mẫu...');

  // 1. Cài đặt mặc định
  await pool.query(
    `INSERT INTO settings (key, value)
     VALUES ('site_title', 'HỆ THỐNG SEO YOUTUBE')
     ON CONFLICT (key) DO NOTHING`
  );

  // Nếu chưa có admin_password_hash trong DB và có ADMIN_PASSWORD_HASH hoặc ADMIN_PASSWORD trong env
  const existingHash = await pool.query(`SELECT value FROM settings WHERE key = 'admin_password_hash'`);
  if (existingHash.rows.length === 0) {
    let hash = process.env.ADMIN_PASSWORD_HASH;
    if (!hash && process.env.ADMIN_PASSWORD) {
      hash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 10);
    }
    if (hash) {
      await pool.query(
        `INSERT INTO settings (key, value) VALUES ('admin_password_hash', $1) ON CONFLICT (key) DO NOTHING`,
        [hash]
      );
    }
  }

  // 2. Tạo 1 kênh mẫu nếu chưa có kênh nào
  const chCheck = await pool.query('SELECT id FROM channels LIMIT 1');
  let channelId;
  if (chCheck.rows.length === 0) {
    const chRes = await pool.query(
      `INSERT INTO channels (name, url, is_active)
       VALUES ($1, $2, TRUE)
       RETURNING id`,
      ['Kênh Mẫu Công Nghệ', 'https://www.youtube.com/@kenhmau']
    );
    channelId = chRes.rows[0].id;
    console.log('[Seed] Đã tạo 1 kênh mẫu (id=' + channelId + ').');
  } else {
    channelId = chCheck.rows[0].id;
    console.log('[Seed] Đã có kênh trong DB, bỏ qua tạo kênh mẫu.');
  }

  // 3. Tạo 1 link mẫu nếu chưa có link nào
  const linkCheck = await pool.query('SELECT id FROM links WHERE slug = $1', ['demo-file']);
  let linkId;
  if (linkCheck.rows.length === 0) {
    const linkRes = await pool.query(
      `INSERT INTO links (slug, title, target_url, bypass_url, wait_seconds, bypass_min_seconds, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE)
       RETURNING id`,
      [
        'demo-file',
        'Tải Bộ Công Cụ Hỗ Trợ (Demo)',
        'https://example.com/file-tai-xuong-mau.zip',
        'https://layma.net/demo-link-vuot',
        45,
        10,
      ]
    );
    linkId = linkRes.rows[0].id;
    console.log('[Seed] Đã tạo 1 link mẫu: /go/demo-file (id=' + linkId + ').');
  } else {
    linkId = linkCheck.rows[0].id;
    console.log('[Seed] Link demo-file đã tồn tại, bỏ qua.');
  }

  // 4. Tạo 3 nhiệm vụ mẫu nếu link mẫu chưa có nhiệm vụ
  const taskCheck = await pool.query('SELECT id FROM tasks_pool WHERE link_id = $1 LIMIT 1', [linkId]);
  if (taskCheck.rows.length === 0) {
    const sampleTasks = [
      {
        keyword: 'huong dan cai dat phan mem toi uu pc 2026',
        image_url: '/images/sample-task-1.svg',
        video_id: 'dQw4w9WgXcQ',
        valid_codes: ['PC2026', 'TOIUU88'],
        hint_timestamp: '02:15',
        weight: 2,
        daily_limit: 0,
      },
      {
        keyword: 'cach tang toc dien thoai android khong can root',
        image_url: '/images/sample-task-2.svg',
        video_id: 'jNQXAC9IVRw',
        valid_codes: ['ANDROID99', 'FAST247'],
        hint_timestamp: '01:40',
        weight: 1,
        daily_limit: 0,
      },
      {
        keyword: 'meo su dung chrome tiet kiem pin hieu qua',
        image_url: '/images/sample-task-3.svg',
        video_id: 'aqz-KE-bpKQ',
        valid_codes: ['CHROME77', 'PINMAX'],
        hint_timestamp: '03:05',
        weight: 1,
        daily_limit: 0,
      },
    ];

    for (const t of sampleTasks) {
      await pool.query(
        `INSERT INTO tasks_pool
         (link_id, channel_id, keyword, image_url, video_id, valid_codes, hint_timestamp, weight, daily_limit, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)`,
        [linkId, channelId, t.keyword, t.image_url, t.video_id, t.valid_codes, t.hint_timestamp, t.weight, t.daily_limit]
      );
    }
    console.log('[Seed] Đã tạo 3 nhiệm vụ mẫu cho /go/demo-file.');
  } else {
    console.log('[Seed] Đã có nhiệm vụ cho /go/demo-file, bỏ qua.');
  }

  console.log('[Seed] Hoàn tất!');
}

if (require.main === module) {
  seed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed] Lỗi:', err);
      process.exit(1);
    });
}

module.exports = seed;
