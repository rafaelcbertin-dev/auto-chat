import { describe, expect, it } from 'vitest';
import type { InstagramConnection } from '../src/oauth';
import { ADMIN_SCOPE, inScope, scopeForEmpresa, scopeSql, visibleAccounts } from '../src/scope';

const acc = (accountId: string, empresa?: string) => ({ accountId, username: 'u' + accountId, token: 't', connectedAt: 1, empresa }) as InstagramConnection;
const contas = [acc('1'), acc('2', 'ampliar'), acc('3', 'ampliar'), acc('4', 'outra')];

describe('escopo por empresa', () => {
  it('empresa vê só as contas marcadas com o id dela e nada sem conta', () => {
    const s = scopeForEmpresa('ampliar', contas);
    expect(s.accounts).toEqual(['2', '3']);
    expect(inScope(s, '2')).toBe(true);
    expect(inScope(s, '1')).toBe(false);
    expect(inScope(s, '4')).toBe(false);
    expect(inScope(s, null)).toBe(false);
  });
  it('sem cabeçalho (ou terravo) vê as contas sem marca e o que não tem conta, nunca as das empresas', () => {
    for (const e of [undefined, '', 'terravo']) {
      const s = scopeForEmpresa(e, contas);
      expect(s.accounts).toEqual(['1']);
      expect(inScope(s, null)).toBe(true);
      expect(inScope(s, '2')).toBe(false);
    }
  });
  it('empresa sem conta não vê nada', () => {
    const s = scopeForEmpresa('nova', contas);
    expect(inScope(s, '1')).toBe(false);
    expect(scopeSql(s, 'x').sql).toBe('0=1');
  });
  it('id de empresa inválido é recusado', () => {
    expect(() => scopeForEmpresa("a'; drop", contas)).toThrow();
  });
  it('o administrador do painel vê tudo', () => {
    expect(inScope(ADMIN_SCOPE, '4')).toBe(true);
    expect(scopeSql(ADMIN_SCOPE, 'x').sql).toBe('1=1');
  });
  it('SQL: contas em lista e, para a Terravo, também as sem conta', () => {
    expect(scopeSql(scopeForEmpresa('ampliar', contas), 'c.account_id')).toEqual({ sql: '(c.account_id IN (?,?))', args: ['2', '3'] });
    expect(scopeSql(scopeForEmpresa('terravo', contas), 'c.account_id')).toEqual({ sql: '(c.account_id IN (?) OR c.account_id IS NULL)', args: ['1'] });
  });
  it('contas visíveis: cada empresa vê só as suas, a Terravo só as sem marca, o administrador todas', () => {
    expect(visibleAccounts(scopeForEmpresa('ampliar', contas), contas).map((a) => a.accountId)).toEqual(['2', '3']);
    expect(visibleAccounts(scopeForEmpresa(undefined, contas), contas).map((a) => a.accountId)).toEqual(['1']);
    expect(visibleAccounts(ADMIN_SCOPE, contas)).toHaveLength(4);
  });
});
