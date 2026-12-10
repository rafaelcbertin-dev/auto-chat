import { describe, expect, it } from 'vitest';
import { mergeAccounts, mergeEmpresaAccounts, publicAccount } from '../src/accounts';
import { checkEmpresaState, makeEmpresaState, returnAllowed, RETURN_ORIGINS_PADRAO } from '../src/oauth';
import type { InstagramConnection } from '../src/oauth';

const conta = (accountId: string, extra: Partial<InstagramConnection> = {}): InstagramConnection => ({ token: 't' + accountId, accountId, username: 'u' + accountId, connectedAt: 1, ...extra });
const KEY = 'k'.repeat(40);

describe('conexão do Instagram pela empresa', () => {
  it('state assinado leva empresa e retorno, expira e rejeita adulteração', async () => {
    const now = 1_000_000;
    const st = await makeEmpresaState(KEY, 'clinica', 'https://x.example/revenda/admin', now);
    expect(await checkEmpresaState(KEY, st, now + 1000)).toEqual({ empresa: 'clinica', retorno: 'https://x.example/revenda/admin' });
    expect(await checkEmpresaState(KEY, st, now + 11 * 60_000)).toBeNull();
    expect(await checkEmpresaState('outra'.repeat(10), st, now)).toBeNull();
    const [a, b, c] = st.split('.');
    const forjado = btoa(JSON.stringify({ e: 'outra', r: 'https://x.example/', t: now })).replace(/=+$/, '');
    expect(await checkEmpresaState(KEY, [a, forjado, c].join('.'), now)).toBeNull();
    expect(await checkEmpresaState(KEY, `${a}.${b}`, now)).toBeNull();
    expect(await checkEmpresaState(KEY, null, now)).toBeNull();
  });

  it('retorno só para origens autorizadas, em https', () => {
    const o = 'https://a.example, https://b.example';
    expect(returnAllowed('https://b.example/revenda/admin', o)).toBe(true);
    expect(returnAllowed('http://a.example/', o)).toBe(false);
    expect(returnAllowed('https://evil.example/', o)).toBe(false);
    expect(returnAllowed('https://user:pw@a.example/', o)).toBe(false);
    expect(returnAllowed('javascript:alert(1)', o)).toBe(false);
  });

  it('empresa marca contas novas e nunca toma conta da Terravo (sem marca) nem de outra empresa', () => {
    const atual = [conta('1'), conta('2', { empresa: 'outra' })];
    const r = mergeEmpresaAccounts(atual, [conta('1'), conta('2'), conta('3')], 'clinica');
    expect(r.skipped).toEqual(['1', '2']);
    expect(r.list.map((c) => [c.accountId, c.empresa ?? null])).toEqual([['1', null], ['2', 'outra'], ['3', 'clinica']]);
    // a própria empresa reconecta e atualiza o token
    const r2 = mergeEmpresaAccounts(r.list, [conta('3', { token: 'novo' })], 'clinica');
    expect(r2.skipped).toEqual([]); expect(r2.list.find((c) => c.accountId === '3')!.token).toBe('novo');
  });

  it('reconexão pelo administrador mantém a marca da empresa; o painel expõe a marca sem o token', () => {
    const l = mergeAccounts([conta('3', { empresa: 'clinica' })], [conta('3', { token: 'novo' })]);
    expect(l[0].empresa).toBe('clinica');
    expect(publicAccount(l[0])).toMatchObject({ accountId: '3', empresa: 'clinica' });
    expect(JSON.stringify(publicAccount(l[0]))).not.toContain('novo');
  });
});

it('o painel de Gestão (gestao.terravoorigem.com.br) é um retorno permitido por padrão', () => {
  expect(returnAllowed('https://gestao.terravoorigem.com.br/revenda/admin', RETURN_ORIGINS_PADRAO)).toBe(true);
  expect(returnAllowed('https://evil.example/revenda/admin', RETURN_ORIGINS_PADRAO)).toBe(false);
});
