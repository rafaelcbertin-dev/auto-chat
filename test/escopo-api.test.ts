import { describe, expect, it } from 'vitest';
import { handleApi } from '../src/admin/api';
import { D1Store } from '../src/db';
import type { InstagramConnection } from '../src/oauth';
import { ADMIN_SCOPE, scopeForEmpresa, type Scope } from '../src/scope';
import type { Sender } from '../src/types';
import { fakeD1 } from './helpers/d1';

const acc = (accountId: string, empresa?: string) => ({ accountId, username: 'u' + accountId, token: 't', connectedAt: 1, empresa }) as InstagramConnection;
const contas = [acc('1'), acc('2', 'ampliar'), acc('4', 'outra')];
const ampliar = scopeForEmpresa('ampliar', contas);
const outra = scopeForEmpresa('outra', contas);
const terravo = scopeForEmpresa('terravo', contas);
const flow = { start: 'a', nodes: [{ id: 'a', type: 'message', text: 'oi' }] };
const corpo = (accountId: string | null, name = 'x') => ({ name, channel: 'instagram', trigger: 'keyword', keywords: ['oi'], flow, accountId });

const enviados: string[] = [];
const sender: Sender = { send: async (_c, _t, m) => { enviados.push(m.text); }, replyToComment: async () => {} };

async function api(store: D1Store, scope: Scope, method: string, path: string, body?: unknown) {
  const req = new Request('https://x' + path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const r = await handleApi(req, new URL(req.url), store, async () => sender, scope);
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
}

async function montar() {
  const store = new D1Store(fakeD1().db);
  const a = await api(store, ADMIN_SCOPE, 'POST', '/api/automations', corpo('2', 'da ampliar'));
  const o = await api(store, ADMIN_SCOPE, 'POST', '/api/automations', corpo('4', 'da outra'));
  const t = await api(store, ADMIN_SCOPE, 'POST', '/api/automations', corpo(null, 'global da terravo'));
  const ca = await store.upsertContact('instagram', 'pa', { username: 'pa', accountId: '2' });
  const co = await store.upsertContact('instagram', 'po', { username: 'po', accountId: '4' });
  await store.touchInbound(ca.id);
  await store.touchInbound(co.id);
  return { store, autoA: a.json.id as number, autoO: o.json.id as number, autoT: t.json.id as number, contA: ca.id, contO: co.id };
}

describe('API isolada por empresa', () => {
  it('lista só o que é da empresa', async () => {
    const { store } = await montar();
    expect((await api(store, ampliar, 'GET', '/api/automations')).json.map((x: any) => x.name)).toEqual(['da ampliar']);
    expect((await api(store, ampliar, 'GET', '/api/contacts')).json.map((x: any) => x.username)).toEqual(['pa']);
    expect((await api(store, terravo, 'GET', '/api/automations')).json.map((x: any) => x.name)).toEqual(['global da terravo']);
  });

  it('automação de outra empresa (ou global da Terravo) não se lê, não se muda e não se apaga', async () => {
    const { store, autoO, autoT } = await montar();
    for (const id of [autoO, autoT]) {
      expect((await api(store, ampliar, 'GET', `/api/automations/${id}`)).status).toBe(404);
      expect((await api(store, ampliar, 'PUT', `/api/automations/${id}`, corpo('2', 'invadida'))).status).toBe(404);
      expect((await api(store, ampliar, 'DELETE', `/api/automations/${id}`)).status).toBe(404);
    }
    expect((await store.getAutomation(autoO))!.name).toBe('da outra');
    expect((await store.getAutomation(autoT))!.name).toBe('global da terravo');
  });

  it('empresa não cria automação sem conta, nem em conta de outra empresa, nem move a sua para outra conta', async () => {
    const { store, autoA } = await montar();
    expect((await api(store, ampliar, 'POST', '/api/automations', corpo(null))).status).toBe(400);
    expect((await api(store, ampliar, 'POST', '/api/automations', corpo('4'))).status).toBe(400);
    expect((await api(store, ampliar, 'PUT', `/api/automations/${autoA}`, corpo('4'))).status).toBe(400);
    expect((await api(store, ampliar, 'POST', '/api/automations', corpo('2', 'ok'))).status).toBe(201);
  });

  it('contato de outra empresa: ler, mandar mensagem, mexer em tags e apagar dão 404', async () => {
    const { store, contO } = await montar();
    expect((await api(store, ampliar, 'GET', `/api/contacts/${contO}`)).status).toBe(404);
    expect((await api(store, ampliar, 'POST', `/api/contacts/${contO}/send`, { text: 'oi' })).status).toBe(404);
    expect((await api(store, ampliar, 'POST', `/api/contacts/${contO}/tags`, { add: ['x'] })).status).toBe(404);
    expect((await api(store, ampliar, 'DELETE', `/api/contacts/${contO}`)).status).toBe(404);
    expect(enviados).toEqual([]);
    expect(await store.getContact(contO)).not.toBeNull();
  });

  it('contato da própria empresa funciona, e o administrador vê tudo', async () => {
    const { store, contA, autoO } = await montar();
    expect((await api(store, ampliar, 'GET', `/api/contacts/${contA}`)).status).toBe(200);
    expect((await api(store, ampliar, 'POST', `/api/contacts/${contA}/send`, { text: 'olá' })).status).toBe(200);
    expect(enviados).toEqual(['olá']);
    expect((await api(store, outra, 'GET', `/api/automations/${autoO}`)).status).toBe(200);
    expect((await api(store, ADMIN_SCOPE, 'GET', '/api/automations')).json).toHaveLength(3);
  });

  it('números e tags só da empresa', async () => {
    const { store, contO } = await montar();
    await store.addTags(contO, ['segredo-outra']);
    expect((await api(store, ampliar, 'GET', '/api/tags')).json).toEqual([]);
    expect((await api(store, ampliar, 'GET', '/api/stats')).json.contacts).toBe(1);
  });
});
