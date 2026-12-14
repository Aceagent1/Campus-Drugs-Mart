/**
 * `pg` Pool-backed SqlExecutor (D-033).
 *
 * Each transaction checks out a dedicated client for its whole lifetime, so
 * BEGIN/COMMIT/ROLLBACK and every query inside `fn` run on the SAME
 * connection — the property a pooled executor must have (a bare executor
 * issuing BEGIN/COMMIT per-query would scatter statements across clients).
 * Plain query() outside a transaction uses pool.query (any idle client).
 */

import { Pool, type PoolClient } from "pg";
import type { SqlExecutor } from "./postgres-repository";

export interface PgSqlExecutor extends SqlExecutor {
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function clientExecutor(client: PoolClient): SqlExecutor {
  return {
    async query<T>(text: string, params?: unknown[]) {
      const result = await client.query(text, params as never[]);
      return { rows: result.rows as T[] };
    },
  };
}

export function createPgSqlExecutor(connectionString: string): PgSqlExecutor {
  const trimmed = connectionString?.trim() ?? "";
  if (!trimmed) {
    throw new Error("createPgSqlExecutor requires a non-empty DATABASE_URL connection string.");
  }
  const pool = new Pool({
    connectionString: trimmed,
    max: 10,
    idleTimeoutMillis: 30_000,
  });
  // Avoid an unhandled 'error' event crashing the server process when an
  // idle pooled client drops; the next query will surface a real error.
  pool.on("error", () => undefined);

  const executor: PgSqlExecutor = {
    async query<T>(text: string, params?: unknown[]) {
      const result = await pool.query(text, params as never[]);
      return { rows: result.rows as T[] };
    },

    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const value = await fn(clientExecutor(client));
        await client.query("COMMIT");
        return value;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async close(): Promise<void> {
      await pool.end();
    },
  };

  return executor;
}
