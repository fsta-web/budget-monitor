import { neon } from '@neondatabase/serverless';

/** One SQL statement with $1, $2 … placeholders. */
export interface Stmt {
  text: string;
  params?: unknown[];
}

/** Minimal database interface so the API can run on Neon (production) or node-postgres (tests). */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** Runs all statements in one transaction; returns the rows of each. */
  batch(stmts: Stmt[]): Promise<Record<string, unknown>[][]>;
}

export function neonDb(url: string): Db {
  if (!url) throw new Error('DATABASE_URL is not set');
  const sql = neon(url);
  return {
    query: async <T>(text: string, params: unknown[] = []) => (await sql.query(text, params)) as T[],
    batch: async (stmts) => {
      if (stmts.length === 0) return [];
      return (await sql.transaction(stmts.map((s) => sql.query(s.text, s.params ?? [])))) as Record<string, unknown>[][];
    },
  };
}
