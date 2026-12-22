#!/usr/bin/env bash
# One-time import of a Wealthfolio server SQLite file into an empty D1 database.
#
#   scripts/import-sqlite.sh <wealthfolio.db> [--local|--remote]
#
# Never writes to the source. It snapshots the source, brings the snapshot up to the
# upstream schema with the same SQL Diesel would run, checks that schema against
# migrations/0001_init.sql, and imports it. Then it checks row counts per table and
# archives the snapshot to R2.
set -euo pipefail

src=${1:?usage: import-sqlite.sh <wealthfolio.db> [--local|--remote]}
target=${2:---local}
db=wealthfolio
bucket=wealthfolio-backups
here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$here"

# Device sync, Connect, AI chat, addons and agent tokens stay out of scope (Phase 3 plan):
# their tables exist in D1 but start empty.
skip_tables="addon_storage ai_messages ai_thread_tags ai_threads brokers_sync_state mcp_audit_log
  personal_access_tokens sync_applied_events sync_cursor sync_device_config sync_engine_state
  sync_entity_metadata sync_outbox sync_pending_broker_patches sync_table_state"

export WRANGLER_HIDE_BANNER=true
d1() { npx wrangler d1 execute "$db" "$target" "$@"; }

[ "$(head -c 15 "$src")" = "SQLite format 3" ] || {
  echo "error: $src is not a plaintext SQLite file. If Wealthfolio database encryption is on, turn it off or export a decrypted copy first." >&2
  exit 1
}
existing=$(d1 --json --command "SELECT count(*) AS n FROM sqlite_master WHERE name = 'accounts'" | node -pe 'JSON.parse(require("fs").readFileSync(0))[0].results[0].n')
[ "$existing" = 0 ] || { echo "error: D1 database '$db' ($target) already has tables. Import only into an empty database." >&2; exit 1; }

# Consistent snapshot even while the server is running.
sqlite3 -readonly "$src" ".backup '$tmp/snapshot.db'"
cp "$tmp/snapshot.db" "$tmp/copy.db"

# Apply the upstream migrations the source has not run yet.
applied=$(sqlite3 "$tmp/copy.db" "SELECT version FROM __diesel_schema_migrations")
for dir in "$repo"/crates/storage-sqlite/migrations/*/; do
  name=$(basename "$dir")
  version=$(echo "${name%%_*}" | tr -d '-')
  if ! grep -qx "$version" <<<"$applied"; then
    echo "applying upstream migration $name"
    sqlite3 "$tmp/copy.db" < "$dir/up.sql"
  fi
done

# Diesel bookkeeping, ANALYZE statistics, and the portable-export marker (upstream restore drops it too).
sqlite3 "$tmp/copy.db" "DROP TABLE __diesel_schema_migrations; DROP TABLE IF EXISTS wealthfolio_portable_backup;
  DROP TABLE IF EXISTS sqlite_stat1; DROP TABLE IF EXISTS sqlite_stat4;"
for t in $skip_tables; do sqlite3 "$tmp/copy.db" "DELETE FROM $t"; done

# Compare as a set: exports and VACUUM can reorder sqlite_master.
sqlite3 "$tmp/ref.db" < migrations/0001_init.sql
schema() { sqlite3 "$1" "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name <> 'sqlite_sequence' ORDER BY type, name"; }
if ! diff <(schema "$tmp/copy.db") <(schema "$tmp/ref.db") > "$tmp/schema.diff"; then
  echo "error: source schema differs from migrations/0001_init.sql:" >&2
  head -40 "$tmp/schema.diff" >&2
  exit 1
fi

# .dump writes data before indexes and triggers, so projection triggers don't fire on import.
{
  echo "PRAGMA defer_foreign_keys = on;"
  # --escape off: sqlite3 >= 3.50 otherwise writes control chars as unistr(), which D1 refuses.
  sqlite3 "$tmp/copy.db" ".mode list --escape off" ".dump --newlines --nosys" | grep -v -e '^BEGIN TRANSACTION;$' -e '^COMMIT;$' -e '^PRAGMA foreign_keys=OFF;$' \
    -e '^DELETE FROM sqlite_sequence;$' -e '^INSERT INTO sqlite_sequence '
  # Record 0001 as applied so later `wrangler d1 migrations apply` starts at 0002.
  echo 'CREATE TABLE IF NOT EXISTS "d1_migrations"(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);'
  echo "INSERT INTO d1_migrations (name) VALUES ('0001_init.sql');"
} > "$tmp/import.sql"
d1 --yes --file "$tmp/import.sql" > /dev/null

# Row counts: source copy vs D1, every table.
tables=$(sqlite3 "$tmp/copy.db" "SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sqlite_sequence' ORDER BY name")
# One statement per table: D1 caps the terms of a compound SELECT.
count_sql=$(for t in $tables; do printf "SELECT '%s' AS t, count(*) AS n FROM \"%s\";\n" "$t" "$t"; done)
sqlite3 -separator ' ' "$tmp/copy.db" "$count_sql" > "$tmp/source.counts"
d1 --json --command "$count_sql" | node -e 'for (const s of JSON.parse(require("fs").readFileSync(0))) for (const r of s.results) console.log(`${r.t} ${r.n}`)' > "$tmp/d1.counts"
if ! diff "$tmp/source.counts" "$tmp/d1.counts"; then
  echo "error: row counts differ (left: source, right: D1)" >&2
  exit 1
fi

key="imports/$(date -u +%Y%m%dT%H%M%SZ)-wealthfolio.db"
npx wrangler r2 object put "$bucket/$key" --file "$tmp/snapshot.db" "$target" > /dev/null
echo "imported $(echo "$tables" | wc -l | tr -d ' ') tables, $(awk '{s += $2} END {print s}' "$tmp/source.counts") rows; row counts match. Source snapshot archived to r2://$bucket/$key"
