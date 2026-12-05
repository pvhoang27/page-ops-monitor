'use strict';
// Lưu dữ liệu dạng file JSON trong data/. Giữ trong RAM, ghi xuống đĩa mỗi 2 giây.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DIR, { recursive: true });

const cache = {};
const dirty = new Set();

function file(name) {
  return path.join(DIR, name + '.json');
}

function load(name, fallback) {
  if (!(name in cache)) {
    try {
      cache[name] = JSON.parse(fs.readFileSync(file(name), 'utf8'));
    } catch {
      cache[name] = fallback;
    }
  }
  return cache[name];
}

function save(name) {
  dirty.add(name);
}

function flush() {
  for (const name of dirty) {
    const f = file(name);
    fs.writeFileSync(f + '.tmp', JSON.stringify(cache[name]));
    fs.renameSync(f + '.tmp', f);
  }
  dirty.clear();
}

setInterval(flush, 2000).unref();
process.on('exit', flush);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    flush();
    process.exit(0);
  });
}

module.exports = { load, save, flush };
