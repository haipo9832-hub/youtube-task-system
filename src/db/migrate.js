const fs = require('fs');
const path = require('path');
require('dotenv').config();
const pool = require('./pool');

async function runMigration() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  console.log('[Migrate] Đang chạy migration tạo bảng PostgreSQL...');
  await pool.query(sql);
  // Đảm bảo DB cũ cũng cho phép tasks_pool.link_id = NULL (kho dùng chung)
  await pool.query('ALTER TABLE tasks_pool ALTER COLUMN link_id DROP NOT NULL');
  console.log('[Migrate] Hoàn tất tạo/cập nhật bảng.');
}

if (require.main === module) {
  runMigration()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Migrate] Lỗi:', err);
      process.exit(1);
    });
}

module.exports = runMigration;
