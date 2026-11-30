# Hệ thống nhiệm vụ YouTube lấy link tải

Ứng dụng web hoàn chỉnh bằng **Node.js (Express) + PostgreSQL + EJS**, giao diện tối viền xanh ngọc neon tối ưu cho điện thoại (Chrome Android), hỗ trợ nhiều kênh YouTube, xoay vòng nhiệm vụ cân bằng theo trọng số, chống gian lận phía server và trang quản trị `/admin`.

## Cấu trúc thư mục

```text
youtube-task-system/
├── package.json
├── .env.example
├── .gitignore
├── README.md
├── uploads/                  # Thư mục lưu ảnh upload từ Admin
├── public/
│   ├── css/style.css         # Giao diện Dark Neon + Admin
│   ├── js/
│   │   ├── go.js             # Logic trang nhiệm vụ /go/<slug>
│   │   ├── return.js         # Tracking nút tải ở /return
│   │   └── admin.js          # Tương tác trang quản trị /admin
│   └── images/
│       └── sample-task-*.svg # Ảnh minh hoạ mẫu cho seed
└── src/
    ├── server.js             # Express app, Helmet, Session, Static
    ├── db/
    │   ├── pool.js           # Kết nối PostgreSQL
    │   ├── schema.sql        # SQL tạo toàn bộ bảng & index
    │   ├── migrate.js        # Lệnh npm run migrate
    │   └── seed.js           # Lệnh npm run seed (1 kênh, 1 link, 3 nhiệm vụ)
    ├── services/
    │   └── taskService.js    # Xoay vòng nhiệm vụ cân bằng, thống kê, settings
    ├── utils/
    │   └── security.js       # Hash IP/UA, CSRF, visitor_id cookie, validate
    ├── routes/
    │   ├── public.js         # /go/:slug, /reroll, /verify, /return, /health
    │   └── admin.js          # /admin, CRUD kênh/link/task, thống kê, backup JSON
    └── views/
        ├── home.ejs
        ├── go.ejs
        ├── return.ejs
        ├── error.ejs
        ├── admin_login.ejs
        └── admin.ejs
```

---

## Hướng dẫn chạy Local

1. Cài đặt thư viện:
   ```bash
   npm install
   ```
2. Tạo file `.env` từ `.env.example` và điền `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_PASSWORD` (hoặc `ADMIN_PASSWORD_HASH`).
3. Chạy migration và dữ liệu mẫu:
   ```bash
   npm run migrate
   npm run seed
   ```
4. Khởi động server:
   ```bash
   npm start
   ```
   Truy cập:
   - Trang nhiệm vụ mẫu: `http://localhost:3000/go/demo-file`
   - Trang quản trị: `http://localhost:3000/admin`

---

## Hướng dẫn Deploy lên Render (Từng bước)

### Bước 1: Tạo PostgreSQL Database trên Render
1. Vào Render Dashboard -> **New +** -> **PostgreSQL**.
2. Chọn gói phù hợp (Free hoặc Starter) -> bấm **Create Database**.
3. Copy **Internal Database URL** (nếu Web Service cùng region trên Render) hoặc **External Database URL**.

### Bước 2: Tạo Web Service trên Render
1. Push source code này lên GitHub/GitLab.
2. Vào Render Dashboard -> **New +** -> **Web Service** -> chọn repo.
3. Cấu hình:
   - **Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm run migrate && npm start` (hoặc chạy `npm run migrate` trong Shell sau khi deploy).

### Bước 3: Lưu trữ ảnh upload bền vững khi deploy lại
Trên Render, filesystem mặc định là tạm thời (ephemeral) — mỗi lần redeploy sẽ mất file trong `./uploads`. Bạn có **2 cách** giữ ảnh an toàn:
1. **Cách 1 (Khuyên dùng trên Render trả phí)**: Tạo **Persistent Disk** trong phần Settings của Web Service, mount vào `/var/data/uploads`, và đặt biến môi trường `UPLOAD_DIR=/var/data/uploads`.
2. **Cách 2 (Miễn phí)**: Upload ảnh lên dịch vụ ngoài (Cloudinary, Imgur, S3, R2...) rồi dán **URL ảnh** vào ô *"Hoặc dán URL ảnh minh hoạ"* khi thêm nhiệm vụ trong `/admin`.

### Bước 4: Thiết lập Biến môi trường (Environment Variables)
Trong tab **Environment** của Web Service trên Render, thêm:
- `NODE_ENV` = `production`
- `DATABASE_URL` = *(chuỗi kết nối PostgreSQL từ Bước 1)*
- `DATABASE_SSL` = `true`
- `BASE_URL` = `https://ten-app-cua-ban.onrender.com` *(không có dấu `/` ở cuối)*
- `SESSION_SECRET` = *(chuỗi ngẫu nhiên dài 32+ ký tự)*
- `ADMIN_PASSWORD_HASH` = *(hash bcrypt của mật khẩu admin)* **hoặc** `ADMIN_PASSWORD` = *(mật khẩu admin ban đầu)*
- `UPLOAD_DIR` = `/var/data/uploads` *(nếu dùng Persistent Disk, nếu không thì để `./uploads`)*

> Cách tạo nhanh `ADMIN_PASSWORD_HASH` bằng Node.js:
> `node -e "console.log(require('bcryptjs').hashSync('mat-khau-cua-ban', 10))"`

### Bước 5: Chạy Migrate & Seed (lần đầu)
Nếu bạn không đặt `npm run migrate` vào Start Command, hãy mở tab **Shell** trên Render Web Service và chạy:
```bash
npm run migrate
npm run seed
```

### Bước 6: Cấu hình trong trang Admin & Link vượt
1. Đăng nhập vào `${BASE_URL}/admin`.
2. Vào mục **Quản lý Kênh YouTube**: thêm các kênh của bạn (tên + link kênh) và bật trạng thái.
3. Vào dịch vụ Link vượt (ví dụ `layma.net`): tạo link rút gọn có **đích cuối** trỏ về:
   - `${BASE_URL}/return` (hệ thống tự đối chiếu qua cookie phiên bảo mật `yt_sk` + `yt_vid` + IP/UA + thời gian vượt), **hoặc**
   - `${BASE_URL}/return?k=<session_key>` nếu dịch vụ vượt link hỗ trợ truyền tham số động (trong ô Link vượt của Admin có thể dùng `{k}` hoặc `{session_key}`).
4. Vào mục **Quản lý Link tải (Slug)** trong `/admin`: thêm `slug`, `Liên kết đích thật`, `Link vượt`, `Thời gian chờ` (mặc định 45s) và `Thời gian vượt tối thiểu` (mặc định 10s).
5. Vào mục **Quản lý Kho Nhiệm Vụ**: chọn Link, chọn Kênh, nhập từ khoá, upload ảnh có mũi tên đỏ (hoặc dán URL), nhập danh sách Code, mốc thời gian gợi ý, trọng số và giới hạn ngày.
6. Bấm **Copy link** `/go/<slug>` để chia sẻ cho người dùng.
