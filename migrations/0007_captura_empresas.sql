-- Captura de leads para o CRM de cada empresa: a automação pode ser marcada "enviar ao CRM" e os eventos levam a empresa da conta.
ALTER TABLE automations ADD COLUMN crm_capture INTEGER NOT NULL DEFAULT 0;
ALTER TABLE crm_capture_events ADD COLUMN empresa TEXT;
CREATE INDEX idx_crm_capture_empresa ON crm_capture_events(empresa, seq);
