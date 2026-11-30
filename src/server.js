require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);

const pool = require('./db/pool');
const publicRoutes = require('./routes/public');
const adminRoutes = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-session-secret-change-in-production';

// Quan trọng khi deploy sau reverse proxy như Render
app.set('trust proxy', 1);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'https:', 'http:'],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null,
      },
    },
  })
);

app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser(SESSION_SECRET));

app.use(
  session({
    store: new PgSession({
      pool,
      tableName: 'session',
      createTableIfMissing: false,
    }),
    name: 'yt_admin_sid',
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 ngày
    },
  })
);

const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));
app.use('/uploads', express.static(uploadDir, { maxAge: '7d' }));
app.use(express.static(path.join(process.cwd(), 'public'), { maxAge: '1d' }));

const adminBasePath = '/' + String(process.env.ADMIN_PATH || '/admin').replace(/^\/+|\/+$/g, '');
app.use((req, res, next) => {
  res.locals.adminBasePath = adminBasePath;
  next();
});

app.use('/', publicRoutes);
app.use(adminBasePath, adminRoutes);

app.use((req, res) => {
  res.status(404).render('error', {
    siteTitle: 'HỆ THỐNG SEO YOUTUBE',
    title: '404 - Không tìm thấy trang',
    message: 'Đường dẫn bạn truy cập không tồn tại.',
    backUrl: '/',
  });
});

app.use((err, req, res, next) => {
  console.error('[Server Error]', err);
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.redirect('/admin?err=' + encodeURIComponent('File tải lên vượt quá dung lượng cho phép (tối đa 5MB).'));
  }
  res.status(500).render('error', {
    siteTitle: 'HỆ THỐNG SEO YOUTUBE',
    title: 'Lỗi hệ thống',
    message: err.message || 'Đã xảy ra lỗi không mong muốn. Vui lòng thử lại.',
    backUrl: '/',
  });
});

app.listen(PORT, () => {
  console.log(`[Server] Đang chạy tại cổng ${PORT} (${process.env.NODE_ENV || 'development'})`);

  // Tự động dọn session_keys và assignments hết hạn lâu ngày để giữ DB nhẹ
  const cleanupExpired = async () => {
    try {
      await pool.query("DELETE FROM session_keys WHERE expires_at < NOW() - INTERVAL '7 days'");
      await pool.query("DELETE FROM assignments WHERE expires_at < NOW() - INTERVAL '14 days'");
    } catch (err) {
      console.error('[Cleanup] Lỗi dọn dữ liệu hết hạn:', err.message);
    }
  };
  setTimeout(cleanupExpired, 30 * 1000);
  setInterval(cleanupExpired, 24 * 60 * 60 * 1000);
});
