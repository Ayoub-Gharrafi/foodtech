#!/usr/bin/env node
/**
 * Production entry point for Hostinger (or any host that starts one file).
 *
 * 1. Applies pending Prisma migrations (`prisma migrate deploy`).
 * 2. If ALLOW_PRODUCTION_SEED=1 and the database has no users yet, runs the
 *    seed once (starter catalog + one account per role, password from
 *    SEED_DEV_PASSWORD). Later restarts never re-seed.
 * 3. Starts the API server, which also serves the built React app.
 *
 * Set the hosting entry file to: scripts/hostinger-start.mjs
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
process.env.NODE_ENV ??= 'production';

const bin = (name) => path.join(root, 'node_modules', '.bin', name);
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, env: process.env });

try {
  run(bin('prisma'), ['migrate', 'deploy']);
} catch (err) {
  console.error('⚠️  prisma migrate deploy failed:', err.message);
}

if (process.env.ALLOW_PRODUCTION_SEED === '1' && process.env.DATABASE_URL) {
  try {
    const mariadb = await import('mariadb');
    const url = new URL(process.env.DATABASE_URL);
    const conn = await mariadb.createConnection({
      host: url.hostname,
      port: url.port ? Number(url.port) : 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
      allowPublicKeyRetrieval: true,
    });
    const [{ n }] = await conn.query('SELECT COUNT(*) AS n FROM users');
    await conn.end();
    if (Number(n) === 0) {
      console.log('🌱 Empty database: running the seed once.');
      run(bin('tsx'), ['prisma/seed.ts']);
    }
  } catch (err) {
    console.error('⚠️  Seed step failed:', err.message);
  }
}

await import(path.join(root, 'server', 'dist', 'index.js'));
