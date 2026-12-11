-- 按年级、专业、班级或全校分层设置材料截止时间，取代全校共享单字段。
CREATE TABLE material_deadlines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  scope_type TEXT NOT NULL CHECK(scope_type IN ('all','grade','major','class')),
  scope_id INTEGER NOT NULL DEFAULT 0,
  deadline TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(material_id, scope_type, scope_id)
);
CREATE INDEX material_deadlines_lookup ON material_deadlines(material_id, scope_type, scope_id);

INSERT OR IGNORE INTO material_deadlines(material_id, scope_type, scope_id, deadline)
SELECT id, 'all', 0, deadline FROM materials WHERE deadline IS NOT NULL AND deadline <> '';
