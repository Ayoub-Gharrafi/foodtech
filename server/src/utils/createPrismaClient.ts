import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Creates a Prisma client backed by the MariaDB/MySQL driver adapter.
 * Used by the API server (utils/prisma.ts) and by prisma/seed.ts.
 *
 * DATABASE_URL format: mysql://USER:PASSWORD@HOST:3306/DATABASE
 */
export function createPrismaClient(connectionString: string) {
  const url = new URL(connectionString);
  return new PrismaClient({
    adapter: new PrismaMariaDb({
      host: url.hostname,
      port: url.port ? Number(url.port) : 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
      connectionLimit: Number(process.env.DB_CONNECTION_LIMIT ?? 5),
      // Shared MySQL servers drop idle connections; close ours first and
      // keep none open while idle.
      idleTimeout: 20,
      minimumIdle: 0,
      // MySQL users created for "localhost" on shared hosting may still need
      // the newer auth plugin; allow fetching the server's RSA key.
      allowPublicKeyRetrieval: true,
    }),
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}
