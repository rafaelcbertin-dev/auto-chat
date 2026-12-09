-- Contatos por conta do Instagram: a mesma pessoa falando com duas contas (ex.: Terravo e uma empresa cliente)
-- passa a ser dois contatos, cada um com suas tags, conversa e sessão. Antes a chave era (canal, id externo).
-- SQLite não troca uma chave única existente: recria a tabela. Apagar a tabela antiga apaga em cascata as tabelas
-- filhas, então elas são copiadas antes e devolvidas depois (os ids são mantidos).
CREATE TABLE _bak_tags AS SELECT * FROM contact_tags;
CREATE TABLE _bak_sessions AS SELECT * FROM sessions;
CREATE TABLE _bak_messages AS SELECT * FROM messages;

CREATE TABLE contacts_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  external_id TEXT NOT NULL,
  username TEXT,
  name TEXT,
  phone TEXT,
  email TEXT,
  fields TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  last_inbound_at INTEGER,
  account_id TEXT
);
INSERT INTO contacts_new (id, channel, external_id, username, name, phone, email, fields, created_at, last_inbound_at, account_id)
  SELECT id, channel, external_id, username, name, phone, email, fields, created_at, last_inbound_at, account_id FROM contacts;

DROP TABLE contacts;
ALTER TABLE contacts_new RENAME TO contacts;
CREATE UNIQUE INDEX ux_contacts_conta ON contacts(channel, external_id, COALESCE(account_id, ''));
CREATE INDEX idx_contacts_account ON contacts(account_id);

INSERT OR IGNORE INTO contact_tags SELECT * FROM _bak_tags;
INSERT OR IGNORE INTO sessions SELECT * FROM _bak_sessions;
INSERT OR IGNORE INTO messages (id, contact_id, direction, text, meta, created_at) SELECT id, contact_id, direction, text, meta, created_at FROM _bak_messages;
DROP TABLE _bak_tags;
DROP TABLE _bak_sessions;
DROP TABLE _bak_messages;
