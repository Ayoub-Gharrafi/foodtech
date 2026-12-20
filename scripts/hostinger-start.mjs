#!/usr/bin/env node
/**
 * Production entry point for Hostinger (or any host that starts one file).
 *
 * 1. Applies pending migrations from prisma/migrations directly with the
 *    MariaDB driver, recording them in `_prisma_migrations` the same way
 *    `prisma migrate deploy` does (no Prisma CLI or engine binary needed).
 * 2. Starts the API server (it also serves the built React app).
 * 3. Then runs the production bootstrap: loads the starter catalog if missing and
 *    creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD (only while no
 *    admin exists). Idempotent, so it runs on every start.
 *
 * Set the hosting entry file to: scripts/hostinger-start.mjs
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mariadb from 'mariadb';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
process.env.NODE_ENV ??= 'production';

// A MySQL server can drop idle connections; don't let a reset socket kill the app.
process.on('uncaughtException', (err) => {
  if (err && (err.code === 'ECONNRESET' || err.code === 'EPIPE')) {
    console.warn(`⚠️  Ignored ${err.code} on an idle connection`);
    return;
  }
  console.error(err);
  process.exit(1);
});

function connectionOptions(databaseUrl) {
  const url = new URL(databaseUrl);
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    allowPublicKeyRetrieval: true,
    multipleStatements: false,
  };
}

/** Split a migration file into statements (no procedures/triggers in ours). */
function statements(sql) {
  return sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);
}

async function migrate(conn) {
  await conn.query(`CREATE TABLE IF NOT EXISTS _prisma_migrations (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    checksum VARCHAR(64) NOT NULL,
    finished_at DATETIME(3) NULL,
    migration_name VARCHAR(255) NOT NULL,
    logs TEXT NULL,
    rolled_back_at DATETIME(3) NULL,
    started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    applied_steps_count INT UNSIGNED NOT NULL DEFAULT 0
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);

  const done = new Set(
    (await conn.query('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')).map(
      (r) => r.migration_name,
    ),
  );
  const dir = path.join(root, 'prisma', 'migrations');
  const names = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'migration.sql')))
    .map((d) => d.name)
    .sort();

  for (const name of names) {
    if (done.has(name)) continue;
    const sql = fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8');
    const id = crypto.randomUUID();
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');
    console.log(`🗄️  Applying migration ${name}`);
    await conn.query('INSERT INTO _prisma_migrations (id, checksum, migration_name) VALUES (?, ?, ?)', [id, checksum, name]);
    const parts = statements(sql);
    for (const stmt of parts) await conn.query(stmt);
    await conn.query('UPDATE _prisma_migrations SET finished_at = CURRENT_TIMESTAMP(3), applied_steps_count = ? WHERE id = ?', [
      parts.length,
      id,
    ]);
  }
}

if (process.env.DATABASE_URL) {
  let conn;
  try {
    conn = await mariadb.createConnection(connectionOptions(process.env.DATABASE_URL));
    await migrate(conn);
  } catch (err) {
    console.error('⚠️  Database setup failed:', err?.message ?? err);
  } finally {
    await conn?.end().catch(() => {});
  }
}

await import(path.join(root, 'server', 'dist', 'index.js'));

// After the server is listening: production-safe bootstrap (starter catalog if
// missing, first admin from ADMIN_EMAIL / ADMIN_PASSWORD), and optionally the
// example accounts. Runs in the background so startup stays fast.
function runScript(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, 'server', 'dist', file)], { stdio: 'inherit', cwd: root, env: process.env });
    child.on('exit', resolve);
    child.on('error', (err) => {
      console.error(`⚠️  ${file} failed:`, err.message);
      resolve(1);
    });
  });
}
if (process.env.DATABASE_URL) {
  await runScript('bootstrap.js');
  if (process.env.ALLOW_PRODUCTION_SEED === '1') await runScript('seed.js');
}
