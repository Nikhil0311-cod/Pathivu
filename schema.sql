CREATE TABLE IF NOT EXISTS od_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'ECE',
  section TEXT NOT NULL DEFAULT 'A',
  od_type TEXT NOT NULL DEFAULT 'FULL_DAY',
  od_category TEXT NOT NULL DEFAULT 'OTHER',
  other_reason TEXT DEFAULT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  periods TEXT NOT NULL DEFAULT 'ALL',
  reason TEXT NOT NULL,
  description TEXT NOT NULL,
  evidence_filename TEXT DEFAULT NULL,
  evidence_mimetype TEXT DEFAULT NULL,
  evidence_base64 TEXT DEFAULT NULL,
  evidence_size INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING_TEACHER',
  teacher_username TEXT DEFAULT NULL,
  teacher_name TEXT DEFAULT NULL,
  teacher_action_at TEXT DEFAULT NULL,
  teacher_comments TEXT DEFAULT NULL,
  hod_username TEXT DEFAULT NULL,
  hod_name TEXT DEFAULT NULL,
  hod_action_at TEXT DEFAULT NULL,
  hod_comments TEXT DEFAULT NULL,
  attendance_synced INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_od_student ON od_requests(student_id);
CREATE INDEX IF NOT EXISTS idx_od_status ON od_requests(status);
CREATE INDEX IF NOT EXISTS idx_od_dept ON od_requests(department, section);

CREATE TABLE IF NOT EXISTS student_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'OD_STATUS',
  read_status INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_od_notif_student ON student_notifications(student_id, read_status);

CREATE TABLE IF NOT EXISTS roster_cache (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'ECE',
  section TEXT NOT NULL DEFAULT 'A',
  year TEXT NOT NULL DEFAULT '1',
  email TEXT DEFAULT NULL,
  password_hash TEXT DEFAULT NULL,
  salt TEXT DEFAULT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_cache (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  email TEXT DEFAULT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL,
  department TEXT DEFAULT 'ALL',
  class_access TEXT DEFAULT 'ALL',
  password_hash TEXT DEFAULT NULL,
  salt TEXT DEFAULT NULL,
  google_id TEXT DEFAULT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_superuser INTEGER NOT NULL DEFAULT 0,
  is_dean INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS timetable_cache (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  period TEXT NOT NULL,
  subject TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'ECE',
  section TEXT NOT NULL DEFAULT 'A',
  start_time TEXT DEFAULT '',
  end_time TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_keys (
  key_name TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS student_password_reset_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_code TEXT NOT NULL,
  student_name TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'ECE',
  section TEXT NOT NULL DEFAULT 'A',
  email TEXT DEFAULT '',
  reason TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING',
  resolved_by TEXT DEFAULT NULL,
  resolved_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department TEXT NOT NULL,
  section TEXT NOT NULL,
  year TEXT DEFAULT '1',
  room TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(department, section)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_type TEXT NOT NULL,
  user_id TEXT NOT NULL,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT DEFAULT '',
  auth TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_type, user_id);

CREATE TABLE IF NOT EXISTS admin_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_notif_user ON admin_notifications(username, id);
