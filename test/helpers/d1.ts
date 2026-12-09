// @ts-nocheck — usa o SQLite do Node (node:sqlite) só nos testes; o projeto não tem os tipos do Node
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Banco D1 de mentira sobre o SQLite do Node, para testar o D1Store com as migrações reais. */
export function fakeD1(upTo?: string): { db: D1Database; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const f of readdirSync('migrations').sort()) {
    if (upTo && f > upTo) break;
    sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  const prepare = (sql: string) => {
    let args: any[] = [];
    const st: any = {
      bind(...a: any[]) { args = a; return st; },
      async run() { const r = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
      async first() { return (sqlite.prepare(sql).get(...args) as any) ?? null; },
      async all() { return { results: sqlite.prepare(sql).all(...args) as any[] }; },
    };
    return st;
  };
  const db: any = {
    prepare,
    async batch(stmts: any[]) {
      const out: any[] = [];
      sqlite.exec('BEGIN');
      try { for (const s of stmts) out.push(await s.all()); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
      return out;
    },
  };
  return { db: db as D1Database, sqlite };
}

export const lerMigracao = (nome: string): string => readFileSync(`migrations/${nome}`, 'utf8');
