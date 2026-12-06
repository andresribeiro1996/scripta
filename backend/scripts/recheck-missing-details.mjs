import { DatabaseSync } from "node:sqlite";

const path = process.env.COVERS_DB_PATH;
if (!path) throw new Error("recheck-missing-details: COVERS_DB_PATH is not set");
const dryRun = process.argv.includes("--dry-run");
const db = new DatabaseSync(path);
db.exec("PRAGMA busy_timeout = 10000");
const where = "details_status = 'missing' AND isbn IS NOT NULL AND trim(isbn) <> '' AND trim(title) <> '' AND trim(author) <> '' AND (summary IS NULL OR trim(summary) = '') AND created_by IS NOT 'bnp'";
const counts = db.prepare(`SELECT count(*) AS books, coalesce(sum(created_by IS NULL), 0) AS fromLibraries FROM books WHERE ${where}`).get();
const reset = dryRun ? 0 : Number(db.prepare(`UPDATE books SET details_status = NULL WHERE ${where}`).run().changes);
console.log(JSON.stringify({ dryRun, ...counts, reset }));
db.close();
