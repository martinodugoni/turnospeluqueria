import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(projectRoot, 'backend', '.env') });

const migrationsDir = path.join(projectRoot, 'db', 'migrations');

async function main() {
  const client = new pg.Client({
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 5432),
    database: process.env.DB_NAME ?? 'turnos_db',
    user: process.env.DB_USER ?? 'turnos_user',
    password: process.env.DB_PASSWORD ?? 'turnos_pass',
  });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        nombre VARCHAR(200) PRIMARY KEY,
        aplicada_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    // Evita que dos procesos migren a la vez.
    await client.query('SELECT pg_advisory_lock(812734001)');

    const applied = new Set(
      (await client.query<{ nombre: string }>('SELECT nombre FROM schema_migrations')).rows.map((row) => row.nombre),
    );
    const files = fs.readdirSync(migrationsDir)
      .filter((file) => /^\d{3}_.+\.sql$/.test(file))
      .sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (nombre) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`Migración aplicada: ${file}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Falló la migración ${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
      const seedSql = fs.readFileSync(path.join(projectRoot, 'db', 'seed.sql'), 'utf8');
      await client.query(seedSql);
      console.log('Base al día y datos de desarrollo cargados.');
    } else {
      console.log('Base al día. Se omitieron las cuentas y datos de desarrollo.');
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Error aplicando migraciones:', error);
  process.exit(1);
});
