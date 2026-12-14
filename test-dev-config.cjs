const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('./src-tauri/tauri.conf.json');

assert.equal(require('./package.json').scripts.dev, 'tauri dev');
assert.ok(!build.devUrl && !build.beforeDevCommand, 'Use the built-in Tauri server');
for (const page of ['index.html', 'spotlight.html']) {
  const file = path.resolve(__dirname, 'src-tauri', build.frontendDist, page);
  assert.ok(fs.statSync(file).isFile(), file);
}
console.log('Desktop dev configuration passed');
