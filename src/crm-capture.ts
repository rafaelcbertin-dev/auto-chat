import { getAccounts } from './accounts';
import { hasApiKey } from './admin/auth';
import { forAccount, matchScore, normalize } from './engine';
import type { D1Store } from './db';
import type { Automation, InboundEvent } from './types';

// Piloto opt-in, somente uma conta e uma automação explicitamente autorizadas.
// Não usa contact_id, nome/telefone/email de contacts, texto livre nem sessão.
export interface CaptureConfig {
  CRM_CAPTURE_ACCOUNT_ID?: string;
  CRM_CAPTURE_AUTOMATION_ID?: string;
  CRM_CAPTURE_READ_KEY?: string;
  /** Sem chave própria de leitura, vale a chave da API (só a Revenda, por ligação interna entre Workers, chama esta rota) */
  AUTOCHAT_API_KEY?: string;
}
const readKey = (env: CaptureConfig) => env.CRM_CAPTURE_READ_KEY || env.AUTOCHAT_API_KEY || '';
function config(env: CaptureConfig) {
  const account = env.CRM_CAPTURE_ACCOUNT_ID?.trim() || '';
  const automation = Number(env.CRM_CAPTURE_AUTOMATION_ID || '');
  if (!/^\d{1,40}$/.test(account) || !Number.isSafeInteger(automation) || automation < 1 || readKey(env).length < 32) return null;
  return {account, automation};
}
export function captureCandidate(ev: InboundEvent, rules: Automation[], env: CaptureConfig) {
  const cfg = config(env);
  if (!cfg || ev.kind !== 'comment' || ev.channel !== 'instagram' || ev.accountId !== cfg.account ||
      normalize(ev.text) !== 'revenda' || !ev.eventId || !ev.commentId || !ev.from.id) return null;
  // Seleção igual ao motor: maior score; empate mantém a primeira regra.
  let best: Automation | undefined;
  let score = 0;
  for (const a of forAccount(rules, ev.accountId)) {
    if (!a.enabled || a.channel !== 'instagram' || a.trigger !== 'comment' || (a.mediaId && a.mediaId !== ev.mediaId)) continue;
    const s = matchScore(a, ev.text);
    if (s > score) { best = a; score = s; }
  }
  if (best?.id !== cfg.automation) return null;
  return {account_id: cfg.account, external_id: ev.from.id, event_id: ev.eventId, automation_id: best.id,
    comment_id: ev.commentId, media_id: ev.mediaId || null, username: ev.from.username?.slice(0, 120) || null};
}
export async function captureComment(db: D1Database, store: D1Store, env: CaptureConfig, ev: InboundEvent, now = Date.now()) {
  const cfg = config(env);
  if (!cfg || ev.kind !== 'comment' || ev.accountId !== cfg.account || normalize(ev.text) !== 'revenda') return false;
  const accounts = await getAccounts(store);
  if (!accounts.some(a => a.accountId === cfg.account)) return false;
  const c = captureCandidate(ev, await store.listAutomations('instagram', 'comment'), env);
  if (!c) return false;
  const r = await db.prepare('INSERT OR IGNORE INTO crm_capture_events(account_id,external_id,event_id,automation_id,comment_id,media_id,username,captured_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(c.account_id,c.external_id,c.event_id,c.automation_id,c.comment_id,c.media_id,c.username,now).run();
  return (r.meta.changes || 0) > 0;
}
const REPLY_WINDOW_MS = 7 * 24 * 3600 * 1000;
const REPLY_MAX_TEXT = 1000;
const REPLY_MAX_PER_LEAD = 5;
/**
 * Resposta no Direct de quem já comentou "Revenda" (o lead): guarda o texto para a Revenda anexar ao CRM.
 * Só a conta configurada, só quem tem um comentário capturado nos últimos 7 dias, até 5 respostas por lead.
 * Clique de botão e conversa de quem não é lead não entram.
 */
export async function captureReply(db: D1Database, env: CaptureConfig, ev: InboundEvent, now = Date.now()) {
  const cfg = config(env);
  if (!cfg || ev.kind !== 'message' || ev.channel !== 'instagram' || ev.accountId !== cfg.account || ev.payload || !ev.eventId || !ev.from.id) return false;
  const text = ev.text.trim().slice(0, REPLY_MAX_TEXT);
  if (!text) return false;
  const lead = await db
    .prepare("SELECT SUM(kind = 'comment') AS c, SUM(kind = 'reply') AS r FROM crm_capture_events WHERE account_id = ? AND external_id = ? AND captured_at > ?")
    .bind(cfg.account, ev.from.id, now - REPLY_WINDOW_MS)
    .first<{ c: number | null; r: number | null }>();
  if (!lead?.c || (lead.r ?? 0) >= REPLY_MAX_PER_LEAD) return false;
  const r = await db
    .prepare("INSERT OR IGNORE INTO crm_capture_events(account_id,external_id,event_id,automation_id,comment_id,media_id,username,captured_at,kind,text) VALUES(?,?,?,?,?,NULL,NULL,?,'reply',?)")
    .bind(cfg.account, ev.from.id, ev.eventId, cfg.automation, ev.eventId, now, text)
    .run();
  return (r.meta.changes || 0) > 0;
}
// Chave própria, apenas leitura. A conta vem da configuração, não da URL.
// Cursor monotônico para consumo idempotente futuro; nenhum ACK ou delete nesta fase.
export async function captureApi(req: Request, db: D1Database, env: CaptureConfig) {
  const cfg = config(env);
  if (!cfg || !hasApiKey(req, readKey(env))) return Response.json({error:'unauthorized'},{status:401});
  if (req.method !== 'GET') return Response.json({error:'method_not_allowed'},{status:405});
  const q = new URL(req.url).searchParams;
  if ([...q.keys()].some(k => k !== 'after')) return Response.json({error:'invalid_fields'},{status:400});
  const after = Number(q.get('after') || '0');
  if (!Number.isSafeInteger(after) || after < 0) return Response.json({error:'invalid_fields'},{status:400});
  const rows = (await db.prepare('SELECT seq,account_id,external_id,event_id,automation_id,comment_id,media_id,username,captured_at,kind,text FROM crm_capture_events WHERE account_id=? AND seq>? ORDER BY seq LIMIT 50').bind(cfg.account,after).all()).results;
  return Response.json({events:rows,next_after:rows.length ? Number(rows[rows.length-1].seq) : after},{headers:{'Cache-Control':'no-store'}});
}
