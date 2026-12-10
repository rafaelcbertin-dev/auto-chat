import { describe, expect, it } from 'vitest';
import { captureApi, captureEmpresaComment, captureEmpresaReply } from '../src/crm-capture';
import { validateAutomation } from '../src/admin/api';
import { D1Store } from '../src/db';
import type { CommentEvent, MessageEvent } from '../src/types';
import { fakeD1 } from './helpers/d1';

const KEY = 'x'.repeat(32);
const comment = (n: number, text = 'orçamento', over: Partial<CommentEvent> = {}): CommentEvent => ({ kind: 'comment', channel: 'instagram', eventId: 'ig:c:' + n, commentId: String(n), mediaId: 'm1', text, from: { id: 'u1', username: 'cliente' }, accountId: '555', ...over });
const dm = (n: number, text: string, over: Partial<MessageEvent> = {}): MessageEvent => ({ kind: 'message', channel: 'instagram', eventId: 'ig:m:' + n, text, from: { id: 'u1' }, accountId: '555', ...over });
const flow = { start: 'a', nodes: [{ id: 'a', type: 'message' as const, text: 'oi' }] };

async function montar(crmCapture = true, empresa: string | null = 'acme') {
  const { db } = fakeD1();
  const store = new D1Store(db);
  await store.setSetting('instagram_accounts', [{ accountId: '555', username: 'acme', token: 't', connectedAt: 1, ...(empresa ? { empresa } : {}) }]);
  await store.saveAutomation({ name: 'Orçamento', enabled: true, channel: 'instagram', trigger: 'comment', keywords: ['orçamento'], matchMode: 'contains', mediaId: null, publicReplies: [], oncePerContact: false, flow, accountId: '555', crmCapture });
  return { db, store };
}
const linhas = async (db: D1Database) => (await db.prepare('SELECT kind, empresa, account_id, text FROM crm_capture_events ORDER BY seq').all<any>()).results;

describe('captura de leads para o CRM de uma empresa', () => {
  it('automação marcada "enviar ao CRM" captura o comentário com a empresa da conta', async () => {
    const { db, store } = await montar();
    expect(await captureEmpresaComment(db, store, comment(1))).toBe(true);
    expect(await captureEmpresaComment(db, store, comment(1))).toBe(false); // repetido
    expect(await linhas(db)).toEqual([{ kind: 'comment', empresa: 'acme', account_id: '555', text: null }]);
  });
  it('não captura se a automação não está marcada, se a palavra não bate, se a conta é da Terravo ou sem empresa', async () => {
    const a = await montar(false);
    expect(await captureEmpresaComment(a.db, a.store, comment(1))).toBe(false);
    const b = await montar(true);
    expect(await captureEmpresaComment(b.db, b.store, comment(2, 'bom dia'))).toBe(false);
    const c = await montar(true, null);
    expect(await captureEmpresaComment(c.db, c.store, comment(3))).toBe(false);
    const d = await montar(true, 'terravo');
    expect(await captureEmpresaComment(d.db, d.store, comment(4))).toBe(false);
  });
  it('guarda a resposta no Direct de quem já comentou, e só dele', async () => {
    const { db, store } = await montar();
    expect(await captureEmpresaReply(db, store, dm(1, 'oi'))).toBe(false); // ainda sem comentário
    await captureEmpresaComment(db, store, comment(1));
    expect(await captureEmpresaReply(db, store, dm(2, 'Maria\nItaqui RS\nlareira 1,2 m'))).toBe(true);
    expect(await captureEmpresaReply(db, store, dm(3, 'x', { from: { id: 'outro' } }))).toBe(false);
    expect(await captureEmpresaReply(db, store, dm(4, 'x', { payload: 'btn' }))).toBe(false);
    expect((await linhas(db)).map((l) => [l.kind, l.empresa])).toEqual([['comment', 'acme'], ['reply', 'acme']]);
  });
  it('a API devolve só os eventos da empresa do cabeçalho x-empresa e exige a chave', async () => {
    const { db, store } = await montar();
    await captureEmpresaComment(db, store, comment(1));
    const req = (h: Record<string, string>) => new Request('https://x/api/crm-capture?after=0', { headers: h });
    const env = { AUTOCHAT_API_KEY: KEY };
    expect((await captureApi(req({}), db, env)).status).toBe(401);
    const r = await (await captureApi(req({ authorization: 'Bearer ' + KEY, 'x-empresa': 'acme' }), db, env)).json<any>();
    expect(r.events.map((e: any) => e.event_id)).toEqual(['ig:c:1']);
    const o = await (await captureApi(req({ authorization: 'Bearer ' + KEY, 'x-empresa': 'outra' }), db, env)).json<any>();
    expect(o.events).toEqual([]);
  });
  it('a marca vale só para comentário do Instagram com conta definida', () => {
    const base = { name: 'x', keywords: ['a'], flow, enabled: true, crmCapture: true };
    expect(validateAutomation({ ...base, channel: 'instagram', trigger: 'comment', accountId: '555' }).crmCapture).toBe(true);
    expect(validateAutomation({ ...base, channel: 'instagram', trigger: 'comment', accountId: null }).crmCapture).toBe(false);
    expect(validateAutomation({ ...base, channel: 'instagram', trigger: 'keyword', accountId: '555' }).crmCapture).toBe(false);
  });
});
