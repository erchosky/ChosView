import postgres from 'postgres';

export type Sql = postgres.Sql<Record<string, never>>;
export type TxSql = postgres.TransactionSql<Record<string, never>>;
export type AnySql = Sql | TxSql;

let shared: Sql | undefined;

/** Lazily create the process-wide pool. All queries use tagged templates (parameterised; no string concatenation). */
export function getSql(): Sql {
  if (!shared) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    shared = createSql(url);
  }
  return shared;
}

export function createSql(url: string, opts: { max?: number } = {}): Sql {
  return postgres(url, {
    max: opts.max ?? Number(process.env.DATABASE_POOL_MAX ?? 10),
    idle_timeout: 30,
    connect_timeout: 10,
    onnotice: () => undefined,
    connection: { application_name: process.env.CHOSVIEW_SERVICE ?? 'chosview', TimeZone: 'UTC' },
  }) as Sql;
}

export async function closeSql(): Promise<void> {
  if (shared) {
    await shared.end({ timeout: 5 });
    shared = undefined;
  }
}
