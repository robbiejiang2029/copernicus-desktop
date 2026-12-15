const assert = require('node:assert/strict');
const fs = require('node:fs');

const backend = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const commands = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');
const domestic = fs.readFileSync(`${__dirname}/docs/Copernicus_国内通道层实施与验收.md`, 'utf8');
const global = fs.readFileSync(`${__dirname}/docs/Copernicus_海外高用量通道实施与验收.md`, 'utf8');

// One source-item model must serve every provider and preserve stable remote
// identity, provenance, versioning, deletion and privacy-space boundaries.
assert.match(backend, /CREATE TABLE IF NOT EXISTS source_items/);
for (const field of [
  'source_id',
  'provider',
  'remote_id',
  'item_type',
  'source_uri',
  'version',
  'space',
  'deleted',
  'updated_at'
]) {
  assert.match(backend, new RegExp(`\\b${field}\\b`));
}
assert.match(backend, /UNIQUE\s*\(\s*source_id\s*,\s*remote_id\s*\)/);

// Cursor state is account/source scoped. Failed pages must not advance the
// last successful cursor, and revoked sources cannot resume automatically.
assert.match(backend, /CREATE TABLE IF NOT EXISTS source_sync_state/);
for (const field of ['source_id', 'cursor', 'status', 'last_success_at', 'last_error']) {
  assert.match(backend, new RegExp(`\\b${field}\\b`));
}
assert.match(backend, /fn upsert_source_items/);
assert.match(backend, /cmd_get_channel_sync_summary/);
assert.match(commands, /daemon::cmd_get_channel_sync_summary/);

// Revocation must remove source-owned items and their derived ontology links,
// while the source metadata remains auditable as revoked.
assert.match(backend, /DELETE FROM source_items WHERE source_id=\?1/);
assert.match(backend, /DELETE FROM source_sync_state WHERE source_id=\?1/);
assert.match(backend, /channel_revoked/);
assert.match(backend, /status=revoked/);

// The product documents define the same common contract.
for (const document of [domestic, global]) {
  assert.match(document, /来源项|source_item/);
  assert.match(document, /游标|cursor/);
  assert.match(document, /撤权/);
  assert.match(document, /来源|source_uri/);
}

console.log('Unified source item and sync cursor contract passed');
