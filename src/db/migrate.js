const fs = require('fs');
const path = require('path');
require('dotenv').config();
const pool = require('./pool');

async function runMigration() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  console.log('[Migrate] Đang chạy migration tạo bảng PostgreSQL...');
  await pool.query(sql);
  console.log('[Migrate] Hoàn tất tạo bảng.');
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
