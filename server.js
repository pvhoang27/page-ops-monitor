'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const os = require('os');
const express = require('express');
const db = require('./lib/db');
const auth = require('./lib/auth');
const fb = require('./lib/fb');
const sync = require('./lib/sync');
const stats = require('./lib/stats');
const pages = require('./lib/pages');

pages.importAll();

const app = express();
app.use(express.json({ limit: '200kb' }));
app.use(auth.attachUser);

const PUB = path.join(__dirname, 'public');
const page = (file) => (req, res) => res.sendFile(path.join(PUB, file));
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
};

/* ------------------------------- Trang ------------------------------- */

app.get('/', (req, res) => {
  res.redirect(req.user ? '/inbox' : '/login');
});
app.get('/login', page('login.html'));
app.get('/inbox', (req, res, next) => (req.user ? next() : res.redirect('/login')), page('inbox.html'));
app.get('/admin', (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role !== 'admin') return res.redirect('/inbox');
  next();
}, page('admin.html'));
app.use(express.static(PUB, { index: false }));

/* --------------------------- Đăng nhập --------------------------- */

app.get('/api/setup-state', (req, res) => res.json({ needSetup: auth.users().length === 0 }));

app.post('/api/setup', wrap(async (req, res) => {
  if (auth.users().length) throw new Error('Đã có tài khoản quản lý');
  const { username, name, password } = req.body || {};
  auth.createUser({ username, name, password, role: 'admin' });
  const { token, user } = auth.login(username, password, req.ip);
  auth.setCookie(res, token);
  res.json({ user: auth.publicUser(user) });
}));

app.post('/api/login', wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const { token, user } = auth.login(username, password, req.ip);
  auth.setCookie(res, token);
  res.json({ user: auth.publicUser(user) });
}));

app.post('/api/logout', (req, res) => {
  if (req.sid) auth.logout(req.sid);
  if (req.user) delete viewing[req.user.id];
  auth.clearCookie(res);
  res.json({ ok: true });
});

app.get('/api/me', auth.requireUser, (req, res) => res.json({ user: auth.publicUser(req.user) }));

app.post('/api/me/password', auth.requireUser, wrap(async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  auth.login(req.user.username, oldPassword, req.ip); // kiểm tra mật khẩu cũ
  auth.updateUser(req.user.id, { password: newPassword });
  res.json({ ok: true });
}));

/* -------------------- Online + đang xem hội thoại -------------------- */

const viewing = {}; // userId -> { convId, at }

app.post('/api/heartbeat', auth.requireUser, (req, res) => {
  const { active, convId } = req.body || {};
  stats.heartbeat(req.user.id, !!active);
  viewing[req.user.id] = { convId: convId || null, at: Date.now() };
  res.json({ ok: true });
});

function viewersOf(convId, exceptUserId) {
  const now = Date.now();
  return auth
    .users()
    .filter((u) => u.id !== exceptUserId && viewing[u.id]?.convId === convId && now - viewing[u.id].at < 60e3)
    .map((u) => u.name);
}

/* -------------------------------- Hộp thư -------------------------------- */

app.get('/api/inbox', auth.requireUser, (req, res) => {
  const convs = db.load('convs', {});
  const attr = stats.makeAttributor();
  const list = Object.values(convs).map((c) => {
    let last = null;
    const pending = stats.walk(c, attr, (ev) => {
      last = ev.m;
    });
    return {
      id: c.id,
      page: c.page,
      name: c.name,
      lastId: last?.id || null,
      lastText: last ? last.x || (last.a ? '[Tệp/ảnh]' : '') : '',
      lastT: last?.t || c.updated || 0,
      lastFromPage: !!last?.p,
      waitingSince: pending,
      viewers: viewersOf(c.id, req.user.id),
    };
  });
  list.sort((a, b) => b.lastT - a.lastT);
  res.json({ conversations: list.slice(0, 600), pages: pageStatus() });
});

app.get('/api/conv/:id', auth.requireUser, (req, res) => {
  const c = db.load('convs', {})[req.params.id];
  if (!c) return res.status(404).json({ error: 'Không thấy hội thoại' });
  viewing[req.user.id] = { convId: c.id, at: Date.now() };

  const names = Object.fromEntries(auth.users().map((u) => [u.id, u.name]));
  const attr = stats.makeAttributor();
  const by = {};
  const pending = stats.walk(c, attr, (ev) => {
    if (ev.type === 'auto') by[ev.m.id] = 'Tự động';
    else if (ev.type === 'out') by[ev.m.id] = ev.who ? names[ev.who] || 'Nhân viên đã xóa' : 'Ngoài tool';
  });
  const msgs = stats.convMsgs(c);
  const lastCustomer = [...msgs].reverse().find((m) => !m.p);
  res.json({
    id: c.id,
    page: c.page,
    pageName: pages.get(c.page)?.name || '',
    name: c.name,
    psid: c.psid,
    waitingSince: pending,
    lastCustomerAt: lastCustomer?.t || null,
    viewers: viewersOf(c.id, req.user.id),
    messages: msgs.slice(-200).map((m) => ({ id: m.id, t: m.t, p: m.p, x: m.x, a: m.a, by: m.p ? by[m.id] : null })),
  });
});

app.post('/api/send', auth.requireUser, wrap(async (req, res) => {
  const { convId, text } = req.body || {};
  const body = String(text || '').trim();
  if (!body) throw new Error('Tin nhắn trống');
  if (body.length > 2000) throw new Error('Tin nhắn dài quá 2000 ký tự');
  const c = db.load('convs', {})[convId];
  if (!c?.psid) throw new Error('Không thấy hội thoại');
  const page = pages.get(c.page);
  if (!page?.token) throw new Error('Page của khách này chưa có token, không gửi được');

  const lastCustomer = Math.max(0, ...Object.values(c.msgs).filter((m) => !m.p).map((m) => m.t));
  const tag = Date.now() - lastCustomer >= 24 * 3600e3 ? 'HUMAN_AGENT' : null;

  let result;
  try {
    result = await fb.sendText(page, { psid: c.psid, text: body, tag });
  } catch (e) {
    console.error(`[send] ${req.user.username} -> ${c.name} (${page.name}): code ${e.fbCode}/${e.fbSubcode} ${e.message}`);
    if (tag && [10, 100, 200].includes(e.fbCode)) {
      throw new Error('Đã quá 24 giờ kể từ tin cuối của khách nên Facebook không cho gửi (app chưa được duyệt Human Agent).');
    }
    if (e.fbCode === 551) throw new Error('Khách này hiện không nhận được tin (đã chặn Page hoặc khóa tài khoản).');
    throw new Error('Facebook từ chối: ' + e.message);
  }

  const sent = db.load('sent', {});
  sent[result.message_id || 'local_' + Date.now()] = { u: req.user.id, page: c.page, psid: c.psid, conv: c.id, at: Date.now(), x: body };
  db.save('sent');
  stats.heartbeat(req.user.id, true);
  await sync.syncNow();
  res.json({ ok: true, usedTag: tag });
}));

/* ----------------------------- Quản lý ----------------------------- */

function range(req) {
  const from = Number(req.query.from);
  const to = Number(req.query.to);
  if (!from || !to || to <= from) throw new Error('Khoảng thời gian không hợp lệ');
  return { from, to };
}

app.get('/api/stats', auth.requireAdmin, wrap(async (req, res) => {
  const { from, to } = range(req);
  const page = req.query.page || null;
  const now = Date.now();
  const convs = db.load('convs', {});
  const online = {}; // userId -> tên khách đang mở (hoặc null)
  for (const [uid, v] of Object.entries(viewing)) {
    if (now - v.at < 90e3) online[uid] = v.convId ? convs[v.convId]?.name || null : null;
  }
  res.json({
    ...stats.compute(from, to, page),
    waiting: stats.waitingNow(page).map((w) => ({ ...w, viewers: viewersOf(w.id) })),
    online,
  });
}));

app.get('/api/staff-log', auth.requireAdmin, wrap(async (req, res) => {
  const { from, to } = range(req);
  res.json({ items: stats.staffLog(String(req.query.user || ''), from, to, req.query.page || null) });
}));

app.get('/api/my-stats', auth.requireUser, wrap(async (req, res) => {
  const { from, to } = range(req);
  const r = stats.compute(from, to).staff.find((s) => s.id === req.user.id);
  res.json(r || null);
}));

app.get('/api/timeline', auth.requireAdmin, wrap(async (req, res) => {
  const { from, to } = range(req);
  res.json({ users: stats.timeline(from, to, req.query.page || null) });
}));

app.get('/api/users', auth.requireAdmin, (req, res) => {
  const now = Date.now();
  res.json({
    users: auth.users().map((u) => ({ ...auth.publicUser(u), online: now - (viewing[u.id]?.at || 0) < 90e3 })),
  });
});

app.post('/api/users', auth.requireAdmin, wrap(async (req, res) => {
  res.json({ user: auth.publicUser(auth.createUser(req.body || {})) });
}));

app.post('/api/users/:id', auth.requireAdmin, wrap(async (req, res) => {
  const { name, password, disabled, role } = req.body || {};
  res.json({ user: auth.publicUser(auth.updateUser(req.params.id, { name, password, disabled, role }, req.user)) });
}));

/** Các Page kèm trạng thái đồng bộ (không kèm token). */
function pageStatus() {
  // Page nhiều hội thoại xếp trước, để mặc định mở đúng Page đang có khách
  const count = {};
  for (const c of Object.values(db.load('convs', {}))) count[c.page] = (count[c.page] || 0) + 1;
  return pages
    .list()
    .map((p) => {
      const st = sync.stateOf(p.id);
      return { ...pages.publicPage(p), convs: count[p.id] || 0, lastOk: st.lastOk || null, lastError: st.lastError || null };
    })
    .sort((a, b) => b.convs - a.convs);
}

app.get('/api/status', auth.requireUser, (req, res) => res.json({ pages: pageStatus() }));

app.post('/api/pages/:id', auth.requireAdmin, wrap(async (req, res) => {
  const p = pages.setEnabled(req.params.id, req.body?.enabled);
  if (p.enabled) sync.syncNow();
  res.json({ pages: pageStatus() });
}));

app.post('/api/sync-now', auth.requireAdmin, wrap(async (req, res) => {
  await sync.syncNow();
  res.json({ pages: pageStatus() });
}));

/* ------------------------------ Khởi động ------------------------------ */

const PORT = Number(process.env.PORT) || 3100;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Giám sát trực Page: http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  Máy khác cùng mạng: http://${a.address}:${PORT}`);
    }
  }
  sync.startLoop();
});
