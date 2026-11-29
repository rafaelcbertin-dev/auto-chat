-- Fila separada: sem vínculo com contacts (identidade antiga ainda não é isolada por conta).
CREATE TABLE crm_capture_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  automation_id INTEGER NOT NULL,
  comment_id TEXT NOT NULL,
  media_id TEXT,
  username TEXT,
  captured_at INTEGER NOT NULL,
  UNIQUE(account_id,event_id)
);
CREATE INDEX idx_crm_capture_account_seq ON crm_capture_events(account_id,seq);
