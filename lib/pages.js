'use strict';
// Danh sách Page theo dõi: data/pages.json = [{ id, name, token, enabled }]
// Mỗi lần khởi động, lấy thêm Page (và token mới) từ:
//   - file PAGES_IMPORT (mặc định data/pages.json của tool rep hàng loạt, nếu có)
//   - FB_PAGE_ID / FB_PAGE_TOKEN trong .env (cách cũ, 1 Page)
const fs = require('fs');
const path = require('path');
const db = require('./db');

const DEFAULT_IMPORT = path.join(__dirname, '..', '..', 'tool xào tn fb', 'data', 'pages.json');

function list() {
  return db.load('pages', []);
}

function get(id) {
  return list().find((p) => p.id === String(id)) || null;
}

function enabled() {
  return list().filter((p) => p.enabled && p.token);
}

function upsert({ id, name, token }) {
  if (!id) return;
  const all = list();
  let p = all.find((x) => x.id === String(id));
  if (!p) {
    p = { id: String(id), name: name || String(id), token: token || null, enabled: true };
    all.push(p);
  } else {
    if (name) p.name = name;
    if (token) p.token = token;
  }
  db.save('pages');
}

function setEnabled(id, on) {
  const p = get(id);
  if (!p) throw new Error('Không thấy Page');
  p.enabled = !!on;
  db.save('pages');
  return p;
}

function importAll() {
  const file = process.env.PAGES_IMPORT || DEFAULT_IMPORT;
  try {
    const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const p of Array.isArray(arr) ? arr : Object.values(arr)) upsert(p);
  } catch (e) {
    if (process.env.PAGES_IMPORT) console.error('[pages] Không đọc được', file, e.message);
  }
  if (process.env.FB_PAGE_ID && process.env.FB_PAGE_TOKEN) {
    upsert({ id: process.env.FB_PAGE_ID, token: process.env.FB_PAGE_TOKEN });
  }
}

/** Thông tin gửi xuống trình duyệt: không kèm token. */
function publicPage(p) {
  return { id: p.id, name: p.name, enabled: !!p.enabled, hasToken: !!p.token };
}

module.exports = { list, get, enabled, setEnabled, importAll, publicPage };
