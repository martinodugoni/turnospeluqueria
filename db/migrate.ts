import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(projectRoot, 'backend', '.env') });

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
    const schemaPath = path.join(projectRoot, 'db', 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await client.query(schemaSql);

    if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
      const seedPath = path.join(projectRoot, 'db', 'seed.sql');
      const seedSql = fs.readFileSync(seedPath, 'utf8');
      await client.query(seedSql);
      console.log('Esquema aplicado y datos de desarrollo cargados.');
    } else {
      console.log('Esquema aplicado. Se omitieron las cuentas y datos seed de desarrollo.');
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Error aplicando migraciones:', error);
  process.exit(1);
});
