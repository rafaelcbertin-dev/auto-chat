import { hmacHex, timingSafeEqual } from './webhook';

/*
 * Conexão do Instagram pelo "login unificado" da Meta (Facebook Login for Business
 * com uma configuração de token de usuário do sistema). Apps novos da Meta só
 * oferecem esse caminho. O token resultante não expira e é usado em
 * graph.facebook.com com o ID da conta profissional do Instagram.
 */

const STATE_TTL_MS = 10 * 60 * 1000;

export interface InstagramConnection {
  token: string;
  accountId: string;
  username: string | null;
  connectedAt: number;
  /** Erro ao inscrever a conta nos webhooks (a conexão funciona, mas avisos podem não chegar) */
  subscribeWarning?: string | null;
  /** Empresa do painel da Terravo dona desta conta (conexão feita pelo próprio cliente). Sem valor = conta da Terravo. */
  empresa?: string | null;
}

export function buildLoginUrl(appId: string, configId: string, redirectUri: string, state: string): string {
  const u = new URL('https://www.facebook.com/dialog/oauth');
  u.searchParams.set('client_id', appId);
  u.searchParams.set('config_id', configId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('state', state);
  return u.toString();
}

/** state assinado (anti-CSRF), válido por 10 minutos */
export async function makeState(secret: string, now = Date.now()): Promise<string> {
  return `${now}.${await hmacHex(secret, `oauth-state:${now}`)}`;
}

/** Estado do login feito pelo painel de administração: leva a empresa dona da conta (ou "terravo"), assinada. */
export async function makeAdminState(secret: string, empresa: string, now = Date.now()): Promise<string> {
  if (empresa !== 'terravo' && !EMPRESA_RE.test(empresa)) throw new Error('Empresa inválida');
  return `adm.${now}.${empresa}.${await hmacHex(secret, `oauth-admin:${now}:${empresa}`)}`;
}

export async function checkAdminState(secret: string, state: string | null, now = Date.now()): Promise<{ empresa: string } | null> {
  const m = /^adm\.(\d+)\.([a-z][a-z0-9]{1,19})\.([0-9a-f]+)$/.exec(state ?? '');
  if (!m) return null;
  const ts = Number(m[1]);
  if (!Number.isFinite(ts) || now - ts > STATE_TTL_MS || ts > now + 60_000) return null;
  return timingSafeEqual(state!, await makeAdminState(secret, m[2], ts)) ? { empresa: m[2] } : null;
}

export async function checkState(secret: string, state: string | null, now = Date.now()): Promise<boolean> {
  if (!state) return false;
  const ts = Number(state.split('.')[0]);
  if (!Number.isFinite(ts) || now - ts > STATE_TTL_MS || ts > now + 60_000) return false;
  return timingSafeEqual(state, await makeState(secret, ts));
}

interface GraphError {
  error?: { message?: string; code?: number };
}

async function graph<T>(f: typeof fetch, url: string, init?: RequestInit): Promise<T> {
  const res = await f(url, init);
  const body = (await res.json().catch(() => ({}))) as T & GraphError;
  if (!res.ok || body.error) {
    throw new Error(`Meta: ${body.error?.message ?? `HTTP ${res.status}`}`);
  }
  return body;
}

/**
 * Troca o código pelo token, descobre as contas do Instagram compartilhadas com o app
 * (pode ser mais de uma, ex.: Terravo e Ampliar) e inscreve cada uma nos webhooks.
 */
export async function completeConnection(opts: {
  code: string;
  appId: string;
  appSecret: string;
  redirectUri: string;
  version: string;
  fetch?: typeof fetch;
}): Promise<InstagramConnection[]> {
  const f = opts.fetch ?? fetch.bind(globalThis);
  const base = `https://graph.facebook.com/${opts.version}`;

  const ex = new URL(`${base}/oauth/access_token`);
  ex.searchParams.set('client_id', opts.appId);
  ex.searchParams.set('client_secret', opts.appSecret);
  ex.searchParams.set('redirect_uri', opts.redirectUri);
  ex.searchParams.set('code', opts.code);
  const { access_token: token } = await graph<{ access_token?: string }>(f, ex.toString());
  if (!token) throw new Error('A Meta não devolveu um token');

  const auth = { Authorization: `Bearer ${token}` };
  const accounts = await graph<{ data?: { id: string; username?: string }[] }>(
    f,
    `${base}/me/assigned_instagram_accounts?fields=id,username`,
    { headers: auth },
  );
  const list = (accounts.data ?? []).filter((a) => a?.id);
  if (!list.length) throw new Error('Nenhuma conta do Instagram foi compartilhada com o app. Refaça a conexão e selecione a conta.');

  const out: InstagramConnection[] = [];
  for (const account of list) {
    // Inscreve a conta nos webhooks do app. Se a Meta recusar algum campo, tenta o conjunto mínimo.
    let subscribeWarning: string | null = null;
    for (const fields of [['comments', 'messages', 'messaging_postbacks'], ['comments', 'messages']]) {
      try {
        await graph(f, `${base}/${encodeURIComponent(account.id)}/subscribed_apps`, {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscribed_fields: fields }),
        });
        subscribeWarning = null;
        break;
      } catch (e) {
        subscribeWarning = String(e instanceof Error ? e.message : e);
      }
    }
    out.push({ token, accountId: String(account.id), username: account.username ?? null, connectedAt: Date.now(), subscribeWarning });
  }
  return out;
}

/*
 * Conexão feita pelo cliente (empresa do painel da Terravo), sem a senha do AutoChat.
 * O painel da Terravo (autenticado pela chave da API) pede o link; o state leva a empresa e o endereço de retorno,
 * assinados, para o retorno do login saber de quem é a conta. Vale 10 minutos.
 */
export const EMPRESA_RE = /^[a-z][a-z0-9]{1,19}$/;
const b64 = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));

export async function makeEmpresaState(secret: string, empresa: string, retorno: string, now = Date.now()): Promise<string> {
  const payload = b64(JSON.stringify({ e: empresa, r: retorno, t: now }));
  return `emp.${payload}.${await hmacHex(secret, `oauth-empresa:${payload}`)}`;
}

export async function checkEmpresaState(secret: string, state: string | null, now = Date.now()): Promise<{ empresa: string; retorno: string } | null> {
  const parts = (state ?? '').split('.');
  if (parts.length !== 3 || parts[0] !== 'emp') return null;
  if (!timingSafeEqual(parts[2], await hmacHex(secret, `oauth-empresa:${parts[1]}`))) return null;
  try {
    const d = JSON.parse(unb64(parts[1])) as { e?: string; r?: string; t?: number };
    if (!d.e || !EMPRESA_RE.test(d.e) || typeof d.r !== 'string' || !Number.isFinite(d.t)) return null;
    if (now - (d.t as number) > STATE_TTL_MS || (d.t as number) > now + 60_000) return null;
    return { empresa: d.e, retorno: d.r };
  } catch {
    return null;
  }
}

/** Origens de retorno permitidas por padrão (painéis da Terravo e da Gestão das empresas). */
export const RETURN_ORIGINS_PADRAO = 'https://terravo-appmax-producao.rafaelcbertin.workers.dev,https://revenda.terravoorigem.com.br,https://app.terravoorigem.com.br,https://gestao.terravoorigem.com.br';

/** Endereço de retorno permitido: https e uma das origens autorizadas (RETURN_ORIGINS, separadas por vírgula). */
export function returnAllowed(retorno: string, origins: string): boolean {
  try {
    const u = new URL(retorno);
    return u.protocol === 'https:' && !u.username && !u.password && origins.split(',').map((x) => x.trim()).filter(Boolean).includes(u.origin);
  } catch {
    return false;
  }
}
