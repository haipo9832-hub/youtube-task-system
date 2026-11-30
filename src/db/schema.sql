-- Bảng session cho connect-pg-simple
CREATE TABLE IF NOT EXISTS "session" (
  "sid" varchar NOT NULL COLLATE "default",
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL,
  CONSTRAINT "session_pkey" PRIMARY KEY ("sid")
);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");

-- Bảng cài đặt hệ thống & thông tin admin
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Bảng kênh YouTube
CREATE TABLE IF NOT EXISTS channels (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Bảng link tải (slug)
CREATE TABLE IF NOT EXISTS links (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  target_url TEXT NOT NULL,
  bypass_url TEXT NOT NULL,
  wait_seconds INTEGER NOT NULL DEFAULT 45 CHECK (wait_seconds >= 0),
  bypass_min_seconds INTEGER NOT NULL DEFAULT 10 CHECK (bypass_min_seconds >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Kho nhiệm vụ (link_id NULL = dùng chung cho mọi link rút gọn)
CREATE TABLE IF NOT EXISTS tasks_pool (
  id SERIAL PRIMARY KEY,
  link_id INTEGER REFERENCES links(id) ON DELETE CASCADE,
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  image_url TEXT NOT NULL,
  video_id TEXT NOT NULL DEFAULT '',
  valid_codes TEXT[] NOT NULL DEFAULT '{}',
  hint_timestamp TEXT NOT NULL DEFAULT '',
  weight INTEGER NOT NULL DEFAULT 1 CHECK (weight >= 1),
  daily_limit INTEGER NOT NULL DEFAULT 0 CHECK (daily_limit >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Nhiệm vụ đã giao cho từng visitor
CREATE TABLE IF NOT EXISTS assignments (
  id SERIAL PRIMARY KEY,
  visitor_id TEXT NOT NULL,
  link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks_pool(id) ON DELETE CASCADE,
  ip_hash TEXT NOT NULL,
  ip_prefix TEXT NOT NULL DEFAULT '',
  ua_hash TEXT NOT NULL,
  reroll_count INTEGER NOT NULL DEFAULT 0,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  UNIQUE (visitor_id, link_id)
);

-- Khóa phiên sau khi nhập đúng code để đi qua Link vượt và quay về /return
CREATE TABLE IF NOT EXISTS session_keys (
  id SERIAL PRIMARY KEY,
  session_key TEXT NOT NULL UNIQUE,
  visitor_id TEXT NOT NULL,
  assignment_id INTEGER REFERENCES assignments(id) ON DELETE SET NULL,
  link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  ip_hash TEXT NOT NULL,
  ip_prefix TEXT NOT NULL DEFAULT '',
  ua_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

-- Lưu ảnh upload vào PostgreSQL để không bị mất khi Render Free restart
CREATE TABLE IF NOT EXISTS uploaded_images (
  id SERIAL PRIMARY KEY,
  mime_type TEXT NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Nhật ký sự kiện phục vụ thống kê & chống gian lận
CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  event_type TEXT NOT NULL,
  link_id INTEGER REFERENCES links(id) ON DELETE CASCADE,
  channel_id INTEGER REFERENCES channels(id) ON DELETE SET NULL,
  task_id INTEGER REFERENCES tasks_pool(id) ON DELETE SET NULL,
  visitor_id TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_pool_link_active ON tasks_pool (link_id, is_active);
CREATE INDEX IF NOT EXISTS idx_assignments_task_assigned_at ON assignments (task_id, assigned_at);
CREATE INDEX IF NOT EXISTS idx_session_keys_key ON session_keys (session_key);
CREATE INDEX IF NOT EXISTS idx_events_link_type ON events (link_id, event_type);
CREATE INDEX IF NOT EXISTS idx_events_channel_type ON events (channel_id, event_type);
CREATE INDEX IF NOT EXISTS idx_events_task_type ON events (task_id, event_type);
CREATE INDEX IF NOT EXISTS idx_events_ip_fail_time ON events (ip_hash, event_type, created_at);
