import { describe, expect, it } from 'vitest';
import { D1Store } from '../src/db';
import { Engine } from '../src/engine';
import { ADMIN_SCOPE, scopeForEmpresa } from '../src/scope';
import type { InstagramConnection } from '../src/oauth';
import type { Automation } from '../src/types';
import { fakeD1, lerMigracao } from './helpers/d1';

const acc = (accountId: string, empresa?: string) => ({ accountId, username: 'u' + accountId, token: 't', connectedAt: 1, empresa }) as InstagramConnection;
const contas = [acc('1'), acc('2', 'ampliar'), acc('4', 'outra')];
const flow = { start: 'a', nodes: [{ id: 'a', type: 'message' as const, text: 'oi' }] };
const auto = (name: string, accountId: string | null): Omit<Automation, 'id'> => ({
  name, enabled: true, channel: 'instagram', trigger: 'keyword', keywords: ['oi'], matchMode: 'contains', mediaId: null, publicReplies: [], oncePerContact: false, flow, accountId,
});

describe('contatos por conta (migração 0005)', () => {
  it('a mesma pessoa falando com duas contas vira dois contatos, com tags e conversa separadas', async () => {
    const { db } = fakeD1();
    const store = new D1Store(db);
    const a = await store.upsertContact('instagram', 'pessoa', { username: 'p', accountId: '2' });
    const b = await store.upsertContact('instagram', 'pessoa', { username: 'p', accountId: '4' });
    expect(a.id).not.toBe(b.id);
    expect(b.isNew).toBe(true);
    await store.addTags(a.id, ['quente']);
    await store.logMessage(a.id, 'in', 'segredo da Ampliar');
    expect((await store.getContact(b.id))!.tags).toEqual([]);
    expect((await store.getContact(b.id))!.messages).toEqual([]);
    const again = await store.upsertContact('instagram', 'pessoa', { accountId: '2' });
    expect(again.id).toBe(a.id);
    expect(again.isNew).toBe(false);
  });

  it('primeira mensagem com perfil da Meta: o contato fica na conta que recebeu, sem cópia sem conta', async () => {
    const { db, sqlite } = fakeD1();
    const store = new D1Store(db);
    const sender = { send: async () => {}, replyToComment: async () => {}, fetchInstagramProfile: async () => ({ username: 'fulano' }) };
    await new Engine(store, sender, () => {}, new Set(['2'])).handle({ kind: 'message', channel: 'instagram', eventId: 'e1', text: 'oi', from: { id: 'pessoa' }, accountId: '2' });
    expect(sqlite.prepare('SELECT account_id, username FROM contacts').all().map((r: any) => ({ ...r }))).toEqual([{ account_id: '2', username: 'fulano' }]);
    expect(await store.listContacts({ scope: scopeForEmpresa(null, contas) })).toEqual([]);
  });

  it('contato do WhatsApp (sem conta) continua único por número', async () => {
    const { db } = fakeD1();
    const store = new D1Store(db);
    const a = await store.upsertContact('whatsapp', '5511', { phone: '5511' });
    const b = await store.upsertContact('whatsapp', '5511', {});
    expect(b.id).toBe(a.id);
  });

  it('a migração preserva contatos, tags, conversa e sessão que já existiam', async () => {
    const { db, sqlite } = fakeD1('0004_crm_capture.sql');
    sqlite.exec(`INSERT INTO contacts (id, channel, external_id, username, account_id, created_at) VALUES (7, 'instagram', 'x', 'xx', '2', 1);
      INSERT INTO contact_tags VALUES (7, 'lead', 1);
      INSERT INTO messages (contact_id, direction, text, created_at) VALUES (7, 'in', 'oi', 1);
      INSERT INTO sessions VALUES (7, 1, 'n', ${Date.now()});`);
    sqlite.exec(lerMigracao('0005_contatos_por_conta.sql'));
    const store = new D1Store(db);
    const c = await store.getContact(7);
    expect(c!.tags).toEqual(['lead']);
    expect(c!.messages).toHaveLength(1);
    expect(await store.getSession(7)).not.toBeNull();
    expect((await store.upsertContact('instagram', 'x', { accountId: '2' })).id).toBe(7);
  });
});

describe('consultas do painel respeitam o escopo', () => {
  async function montar() {
    const { db } = fakeD1();
    const store = new D1Store(db);
    const t = await store.upsertContact('instagram', 'ct', { username: 'cliente_terravo', accountId: '1' });
    const a = await store.upsertContact('instagram', 'ca', { username: 'cliente_ampliar', accountId: '2' });
    const o = await store.upsertContact('instagram', 'co', { username: 'cliente_outra', accountId: '4' });
    const w = await store.upsertContact('whatsapp', '5511', { phone: '5511' });
    await store.addTags(t.id, ['quente']);
    await store.addTags(a.id, ['ampliar-tag']);
    await store.addTags(o.id, ['outra-tag']);
    for (const c of [t, a, o]) await store.logMessage(c.id, 'in', 'oi');
    await store.saveAutomation(auto('da terravo', null));
    await store.saveAutomation(auto('da terravo conta', '1'));
    await store.saveAutomation(auto('da ampliar', '2'));
    await store.saveAutomation(auto('da outra', '4'));
    return { store, ids: { t: t.id, a: a.id, o: o.id, w: w.id } };
  }

  it('contatos: cada empresa vê só os seus; a Terravo vê os dela e os sem conta; o administrador vê todos', async () => {
    const { store } = await montar();
    const nomes = async (s: ReturnType<typeof scopeForEmpresa>) => (await store.listContacts({ scope: s })).map((c) => c.username ?? c.phone).sort();
    expect(await nomes(scopeForEmpresa('ampliar', contas))).toEqual(['cliente_ampliar']);
    expect(await nomes(scopeForEmpresa('outra', contas))).toEqual(['cliente_outra']);
    expect(await nomes(scopeForEmpresa('terravo', contas))).toEqual(['5511', 'cliente_terravo']);
    expect(await nomes(ADMIN_SCOPE)).toHaveLength(4);
  });

  it('automações: cada empresa vê só as suas; a Terravo vê as dela e as "para todas"', async () => {
    const { store } = await montar();
    const nomes = async (s: ReturnType<typeof scopeForEmpresa>) => (await store.allAutomations(s)).map((a) => a.name).sort();
    expect(await nomes(scopeForEmpresa('ampliar', contas))).toEqual(['da ampliar']);
    expect(await nomes(scopeForEmpresa('terravo', contas))).toEqual(['da terravo', 'da terravo conta']);
    expect(await nomes(ADMIN_SCOPE)).toHaveLength(4);
  });

  it('tags e números não vazam entre empresas', async () => {
    const { store } = await montar();
    expect((await store.allTags(scopeForEmpresa('ampliar', contas))).map((t) => t.tag)).toEqual(['ampliar-tag']);
    expect((await store.allTags(scopeForEmpresa('terravo', contas))).map((t) => t.tag)).toEqual(['quente']);
    expect((await store.stats(scopeForEmpresa('ampliar', contas))).contacts).toBe(1);
    expect((await store.stats(scopeForEmpresa('ampliar', contas))).in24h).toBe(1);
    expect((await store.stats(ADMIN_SCOPE)).contacts).toBe(4);
  });

  it('filtros do painel não furam o escopo (conta de outra empresa no filtro)', async () => {
    const { store } = await montar();
    const r = await store.listContacts({ scope: scopeForEmpresa('ampliar', contas), account: '4' });
    expect(r).toEqual([]);
  });
});
