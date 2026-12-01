import pg from 'pg';

/** Minimal query surface shared by pools and transaction clients. */
export interface Queryable {
  query<R = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface PoolClientLike extends Queryable {
  release(err?: Error | boolean): void;
}

export interface Db extends Queryable {
  connect(): Promise<PoolClientLike>;
  end(): Promise<void>;
}

export function createDb(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString });
  // Keep every session in UTC (Requirement 11.7).
  pool.on('connect', (client) => {
    void client.query("SET TIME ZONE 'UTC'");
  });
  return pool as unknown as Db;
}

/**
 * Runs `fn` inside BEGIN/COMMIT. Any thrown error rolls the transaction back
 * and is rethrown, leaving no partial state (Requirement 11.6).
 */
export async function withTransaction<T>(
  db: Pick<Db, 'connect'>,
  fn: (tx: Queryable) => Promise<T>,
): Promise<T> {
  const client = await db.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      broken = true; // connection unusable; discard it from the pool
    }
    throw err;
  } finally {
    client.release(broken ? true : undefined);
  }
}
