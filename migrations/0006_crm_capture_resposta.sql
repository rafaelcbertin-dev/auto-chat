-- A captação de revenda passa a guardar também a resposta do lead no Direct (kind = 'reply', com o texto).
ALTER TABLE crm_capture_events ADD COLUMN kind TEXT NOT NULL DEFAULT 'comment';
ALTER TABLE crm_capture_events ADD COLUMN text TEXT;
CREATE INDEX idx_crm_capture_lead ON crm_capture_events(account_id, external_id, kind);
