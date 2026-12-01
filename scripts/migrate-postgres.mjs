import { Client } from '@neondatabase/serverless';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

export async function migratePostgres(connectionString) {
  if (!connectionString) throw new Error('DATABASE_URL fehlt. Verbinde die Neon-Datenbank mit dem Vercel-Projekt.');
  const client = new Client(connectionString);
  await client.connect();
  try {
    await client.query('BEGIN');
    // Serialize schema updates from concurrent production and preview builds.
    await client.query('SELECT pg_advisory_xact_lock(42612026)');
    await client.query('CREATE TABLE IF NOT EXISTS app_migrations(name TEXT PRIMARY KEY,checksum TEXT NOT NULL)');
    const directory = new URL('../postgres/',import.meta.url);
    for (const name of readdirSync(directory).filter(file => file.endsWith('.sql')).sort()) {
      const source = readFileSync(new URL(name,directory),'utf8');
      const checksum = createHash('sha256').update(source).digest('hex');
      const applied = await client.query('SELECT checksum FROM app_migrations WHERE name=$1',[name]);
      if (applied.rows.length) {
        if (applied.rows[0].checksum !== checksum) throw new Error('Eine angewendete Migration wurde verändert: ' + name);
        continue;
      }
      await client.query(source);
      await client.query('INSERT INTO app_migrations(name,checksum) VALUES($1,$2)',[name,checksum]);
      console.log('Applied database migration ' + name);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { await client.end(); }
}
if (process.argv[1]?.endsWith('/migrate-postgres.mjs')) {
  try { await migratePostgres(process.env.DATABASE_URL); }
  catch (error) { console.error('Database migration failed:',error.message); process.exitCode = 1; }
}
