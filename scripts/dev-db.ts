/**
 * Starts a persistent local PostgreSQL for development (real server, data in .local/pg) and seeds it on first run from the demo catalogue.
 *   npm run dev:db      then in another terminal:   DATABASE_URL=<printed url> npm run dev
 * Growth Studio (/seller/growth, /c/<slug>) runs on this database. Stop with Ctrl+C. Delete .local/pg to start over.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { startLocalPostgres } from "./lib/localpg";
import { seedPostgres } from "./lib/seed";
import * as S from "../src/lib/store";

async function main() {
  const dir = join(process.cwd(), ".local", "pg"), port = Number(process.env.DEV_DB_PORT ?? 54329);
  const first = !existsSync(join(dir, "data"));
  if (!first) { console.log("An existing .local/pg database was found. Migrations apply only on first creation; delete .local/pg to rebuild with the latest migrations."); }
  const db = await startLocalPostgres({ dir, port, persistent: true, ...(first ? {} : { skipMigrations: true }) });
  if (first) { S.resetDemo(); const r = await seedPostgres(db.sql); console.log(`seeded ${r.sellerIds.size} shops and ${r.productIds.size} products`); }
  console.log(`\nLocal PostgreSQL 17 is running.\n  DATABASE_URL=${db.url}\nOpen /seller/growth as a seller (role switcher: Selling).\nCtrl+C to stop.`);
  process.on("SIGINT", async () => { await db.stop(); process.exit(0); });
  await new Promise(() => {});
}
void main();
