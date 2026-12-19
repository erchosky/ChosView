import { createServer, type Server } from 'node:http';
import type { Sql } from '@chosview/database';

/** GET /health → 200 when the database answers, 503 otherwise; body carries loop/poller/chat state. */
export function startHealthServer(port: number, sql: Sql, status: () => Record<string, unknown>): Server {
  const server = createServer(async (req, res) => {
    if (req.url !== '/health') {
      res.writeHead(404).end();
      return;
    }
    let db = false;
    try {
      await sql`SELECT 1`;
      db = true;
    } catch {
      /* reported below */
    }
    res
      .writeHead(db ? 200 : 503, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ status: db ? 'ok' : 'degraded', db, ...status() }));
  });
  server.listen(port, '0.0.0.0');
  return server;
}
