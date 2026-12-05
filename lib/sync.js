'use strict';
// Định kỳ kéo tin nhắn mới từ Facebook về data/convs.json
const db = require('./db');
const fb = require('./fb');
const pages = require('./pages');

const SYNC_DAYS = Number(process.env.SYNC_DAYS) || 7;
const INTERVAL = (Number(process.env.SYNC_SECONDS) || 20) * 1000;

function attachmentsOf(m) {
  const out = [];
  if (m.sticker) out.push({ k: 'sticker', u: m.sticker });
  for (const a of m.attachments?.data || []) {
    if (a.image_data) out.push({ k: 'image', u: a.image_data.preview_url || a.image_data.url, full: a.image_data.url });
    else if (a.video_data) out.push({ k: 'video', u: a.video_data.url });
    else out.push({ k: 'file', u: a.file_url, n: a.name || 'Tệp' });
  }
  return out.length ? out : undefined;
}

/** Dữ liệu cũ (1 Page): chuyển trạng thái đồng bộ sang meta.pages, gắn Page cho hội thoại. */
function migrate() {
  const meta = db.load('meta', {});
  if (!meta.pageId) return;
  const old = meta.pageId;
  meta.pages ||= {};
  meta.pages[old] ||= { lastSync: meta.lastSync, lastOk: meta.lastOk, lastError: meta.lastError };
  for (const c of Object.values(db.load('convs', {}))) c.page ||= old;
  for (const k of ['pageId', 'pageName', 'lastSync', 'lastOk', 'lastError', 'lastErrorAt']) delete meta[k];
  db.save('meta');
  db.save('convs');
}

/** Trạng thái đồng bộ của 1 Page: { lastSync, lastOk, lastError }. */
function stateOf(pageId) {
  const meta = db.load('meta', {});
  return ((meta.pages ||= {})[pageId] ||= {});
}

async function runPage(page) {
  const st = stateOf(page.id);
  // Lùi 5 phút để không sót tin đến sát lúc đồng bộ trước
  const since = st.lastSync ? st.lastSync - 5 * 60e3 : Date.now() - SYNC_DAYS * 864e5;
  const started = Date.now();
  try {
    const { pageId, conversations } = await fb.fetchUpdated(page, since);
    const convs = db.load('convs', {});
    for (const c of conversations) {
      const parts = c.participants?.data || [];
      const cust = parts.find((p) => String(p.id) !== String(pageId)) || {};
      const rec = (convs[c.id] ||= { id: c.id, msgs: {} });
      rec.page = pageId;
      rec.psid = cust.id || rec.psid;
      rec.name = cust.name || rec.name || '(không rõ tên)';
      rec.updated = Date.parse(c.updated_time);
      for (const m of c.allMessages || []) {
        rec.msgs[m.id] = {
          t: Date.parse(m.created_time),
          p: String(m.from?.id) === String(pageId), // true = Page gửi
          x: m.message || '',
          a: attachmentsOf(m),
        };
      }
    }
    Object.assign(st, { lastSync: started, lastOk: Date.now(), lastError: null });
    db.save('convs');
  } catch (e) {
    Object.assign(st, { lastError: e.message, lastErrorAt: Date.now() });
    console.error(`[sync] ${page.name}:`, e.message);
  }
  db.save('meta');
}

async function run() {
  // Lấy song song: Page đông khách tải lâu không làm chậm Page khác
  await Promise.all(pages.enabled().map(runPage));
}

let running = null;
let queued = null;

function start() {
  running = run().finally(() => {
    running = null;
  });
  return running;
}

/** Đồng bộ ngay. Đang chạy dở thì xếp thêm đúng 1 lượt sau đó. */
function syncNow() {
  if (queued) return queued;
  if (running) {
    queued = running.then(() => {
      queued = null;
      return start();
    });
    return queued;
  }
  return start();
}

function startLoop() {
  migrate();
  syncNow();
  setInterval(syncNow, INTERVAL).unref();
}

module.exports = { syncNow, startLoop, stateOf };
