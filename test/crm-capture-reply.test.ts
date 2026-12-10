import { describe, expect, it } from 'vitest';
import { captureApi, captureComment, captureReply } from '../src/crm-capture';
import { D1Store } from '../src/db';
import type { CommentEvent, MessageEvent } from '../src/types';
import { fakeD1 } from './helpers/d1';

const cfg = { CRM_CAPTURE_ACCOUNT_ID: '123', CRM_CAPTURE_AUTOMATION_ID: '1', CRM_CAPTURE_READ_KEY: 'x'.repeat(32) };
const comment: CommentEvent = { kind: 'comment', channel: 'instagram', eventId: 'ig:c:1', commentId: '1', mediaId: 'm1', text: 'Revenda', from: { id: 'u1', username: 'teste' }, accountId: '123' };
const dm = (n: number, text: string, over: Partial<MessageEvent> = {}): MessageEvent => ({ kind: 'message', channel: 'instagram', eventId: 'ig:m:' + n, text, from: { id: 'u1' }, accountId: '123', ...over });

async function montar() {
  const { db } = fakeD1();
  const store = new D1Store(db);
  await store.setSetting('instagram_accounts', [{ accountId: '123', username: 'terravo', token: 't', connectedAt: 1 }]);
  await store.saveAutomation({ name: 'Revenda', enabled: true, channel: 'instagram', trigger: 'comment', keywords: ['revenda'], matchMode: 'contains', mediaId: null, publicReplies: [], oncePerContact: false, flow: { start: 'a', nodes: [{ id: 'a', type: 'message', text: 'oi' }] }, accountId: '123' });
  return { db, store };
}
const linhas = async (db: D1Database) => (await db.prepare('SELECT kind, event_id, text FROM crm_capture_events ORDER BY seq').all<any>()).results;

describe('captura da resposta do lead de revenda', () => {
  it('guarda a resposta de quem já comentou Revenda, depois do comentário', async () => {
    const { db, store } = await montar();
    expect(await captureComment(db, store, cfg, comment)).toBe(true);
    expect(await captureReply(db, cfg, dm(1, 'Mercado Bom\nItaqui RS\n55999473524'))).toBe(true);
    expect(await linhas(db)).toEqual([
      { kind: 'comment', event_id: 'ig:c:1', text: null },
      { kind: 'reply', event_id: 'ig:m:1', text: 'Mercado Bom\nItaqui RS\n55999473524' },
    ]);
  });
  it('não guarda conversa de quem nunca comentou, outra conta, clique de botão, texto vazio nem repetido', async () => {
    const { db, store } = await montar();
    expect(await captureReply(db, cfg, dm(1, 'oi'))).toBe(false); // sem comentário antes
    await captureComment(db, store, cfg, comment);
    expect(await captureReply(db, cfg, dm(2, 'oi', { accountId: '999' }))).toBe(false);
    expect(await captureReply(db, cfg, dm(3, 'Quero revender', { payload: 'btn' }))).toBe(false);
    expect(await captureReply(db, cfg, dm(4, '   '))).toBe(false);
    expect(await captureReply(db, cfg, dm(5, 'oi', { from: { id: 'outro' } }))).toBe(false);
    expect(await captureReply(db, cfg, dm(6, 'ok'))).toBe(true);
    expect(await captureReply(db, cfg, dm(6, 'ok'))).toBe(false); // mesmo aviso reenviado
    expect((await linhas(db)).map((l) => l.kind)).toEqual(['comment', 'reply']);
  });
  it('limita o tamanho do texto e a quantidade de respostas por lead', async () => {
    const { db, store } = await montar();
    await captureComment(db, store, cfg, comment);
    await captureReply(db, cfg, dm(1, 'a'.repeat(5000)));
    expect((await linhas(db))[1].text).toHaveLength(1000);
    for (let i = 2; i <= 9; i++) await captureReply(db, cfg, dm(i, 'msg ' + i));
    expect((await linhas(db)).filter((l) => l.kind === 'reply')).toHaveLength(5);
  });
  it('sem configuração não captura nada', async () => {
    const { db, store } = await montar();
    await captureComment(db, store, cfg, comment);
    expect(await captureReply(db, {}, dm(1, 'oi'))).toBe(false);
  });
  it('a API devolve o tipo e o texto', async () => {
    const { db, store } = await montar();
    await captureComment(db, store, cfg, comment);
    await captureReply(db, cfg, dm(1, 'Itaqui RS'));
    const r = await captureApi(new Request('https://x/api/crm-capture', { headers: { Authorization: 'Bearer ' + cfg.CRM_CAPTURE_READ_KEY } }), db, cfg);
    const j = (await r.json()) as any;
    expect(j.events.map((e: any) => [e.kind, e.text])).toEqual([['comment', null], ['reply', 'Itaqui RS']]);
  });
});
