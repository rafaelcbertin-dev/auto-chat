import type { InstagramConnection } from './oauth';
import { EMPRESA_RE } from './oauth';

/**
 * Quem está pedindo e o que pode ver.
 * - `all`: o administrador do AutoChat (login com senha): vê tudo.
 * - Terravo (`unmarked`): vê as contas sem marca de empresa e o que não tem conta.
 * - Empresa: vê só as contas marcadas com o id dela. Nada que não tenha conta.
 */
export interface Scope {
  all: boolean;
  /** IDs das contas do Instagram que o pedido pode ver */
  accounts: string[];
  /** Pode ver o que não tem conta (automações "para todas", contatos do WhatsApp): só a Terravo */
  unmarked: boolean;
}

export const ADMIN_SCOPE: Scope = { all: true, accounts: [], unmarked: true };

export class ScopeError extends Error {}

/** Escopo de um pedido pela chave da API: o cabeçalho X-Empresa diz de quem é (sem ele, é a Terravo). */
export function scopeForEmpresa(empresa: string | null | undefined, accounts: InstagramConnection[]): Scope {
  const e = String(empresa ?? '').trim();
  if (!e || e === 'terravo') return { all: false, unmarked: true, accounts: accounts.filter((a) => !a.empresa || a.empresa === 'terravo').map((a) => a.accountId) };
  if (!EMPRESA_RE.test(e)) throw new ScopeError('Empresa inválida');
  return { all: false, unmarked: false, accounts: accounts.filter((a) => a.empresa === e).map((a) => a.accountId) };
}

/** Um item dessa conta (ou sem conta, se accountId for null) está no escopo? */
export function inScope(scope: Scope, accountId: string | null | undefined): boolean {
  if (scope.all) return true;
  if (!accountId) return scope.unmarked;
  return scope.accounts.includes(String(accountId));
}

/** Pedaço de SQL e argumentos para filtrar uma coluna de conta pelo escopo. */
export function scopeSql(scope: Scope, col: string): { sql: string; args: string[] } {
  if (scope.all) return { sql: '1=1', args: [] };
  const parts: string[] = [];
  if (scope.accounts.length) parts.push(`${col} IN (${scope.accounts.map(() => '?').join(',')})`);
  if (scope.unmarked) parts.push(`${col} IS NULL`);
  return parts.length ? { sql: `(${parts.join(' OR ')})`, args: [...scope.accounts] } : { sql: '0=1', args: [] };
}

/** Contas conectadas que o pedido pode ver (e desconectar). */
export function visibleAccounts(scope: Scope, list: InstagramConnection[]): InstagramConnection[] {
  return scope.all ? list : list.filter((a) => scope.accounts.includes(a.accountId));
}
