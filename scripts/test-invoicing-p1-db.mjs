// Disposable PostgreSQL emulator; no production connection. Replays every
// migration, then the given SQL regressions (default: the P1 invoicing set).
import { readFile } from 'node:fs/promises';
import { replayMigrations } from './payment-assistance-db-fixture.mjs';
import { PGlite } from '../.cache/reconciliation-tools/node_modules/@electric-sql/pglite/dist/index.js';
import { pg_trgm } from '../.cache/reconciliation-tools/node_modules/@electric-sql/pglite/dist/contrib/pg_trgm.js';
const names = process.argv.slice(2);
const files = names.length ? names : ['invoice_deposits.sql', 'customer_timeline.sql'];
const db = new PGlite({ extensions: { pg_trgm } });
let failed = 0;
try {
  await replayMigrations(sql => db.exec(sql), true);
  for (const name of files) {
    try {
      await db.exec((await readFile(`supabase/tests/${name}`, 'utf8')).replace(/^\\.*$/gm, ''));
      console.log(`PASS ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${name}:`, error.message, error.detail ?? '', error.where ?? '');
      await db.exec('rollback');
    }
  }
} catch (error) {
  failed += 1;
  console.error(error.message, error.detail ?? '', error.where ?? '');
} finally { await db.close(); }
process.exitCode = failed ? 1 : 0;
