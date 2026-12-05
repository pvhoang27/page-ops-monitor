'use strict';
const db = require('./db');

const AUTO_MS = (Number(process.env.AUTO_REPLY_MAX_SEC) || 10) * 1000;
const GAP = 90e3; // quá 90 giây không có nhịp tim = đã offline, phiên mới

/* ------------------------------ Online ------------------------------ */

/** Trình duyệt nhân viên gửi mỗi 30 giây. active = có thao tác trong 5 phút gần nhất. */
function heartbeat(userId, active) {
  const presence = db.load('presence', []);
  const now = Date.now();
  let s = null;
  for (let i = presence.length - 1; i >= 0; i--) {
    if (presence[i].u === userId) {
      s = presence[i];
      break;
    }
  }
  if (s && now - s.e <= GAP) {
    if (active) s.a += now - s.e;
    s.e = now;
  } else {
    presence.push({ u: userId, s: now, e: now, a: 0 });
  }
  db.save('presence');
}

function presenceByUser() {
  const map = {};
  for (const p of db.load('presence', [])) (map[p.u] ||= []).push(p);
  return map;
}

/** Lúc bắt đầu phiên online chứa thời điểm t (null nếu lúc đó không online). */
function sessionStartAt(list, t) {
  for (const p of list || []) if (p.s <= t && t <= p.e + 60e3) return p.s;
  return null;
}

/* --------------------------- Hội thoại ---------------------------- */

function convMsgs(c) {
  return Object.entries(c.msgs || {})
    .map(([id, m]) => ({ id, ...m }))
    .sort((a, b) => a.t - b.t);
}

/**
 * Trả về hàm cho biết tin Page gửi là của nhân viên nào (id) hay null (gửi ngoài tool).
 * Khớp theo message_id; nếu Facebook trả id khác thì khớp theo khách + nội dung + giờ gửi.
 */
function makeAttributor() {
  const sent = db.load('sent', {});
  const byPsid = {};
  for (const [id, s] of Object.entries(sent)) (byPsid[s.psid] ||= []).push({ id, ...s });
  const used = new Set();
  return (conv, m) => {
    if (sent[m.id]) return sent[m.id].u;
    const hit = (byPsid[conv.psid] || []).find(
      (s) => !used.has(s.id) && s.x.trim() === (m.x || '').trim() && Math.abs(s.at - m.t) < 120e3
    );
    if (!hit) return null;
    used.add(hit.id);
    return hit.u;
  };
}

/**
 * Đi qua tin nhắn của 1 hội thoại theo thứ tự thời gian.
 * Khách nhắn -> bắt đầu chờ. Page trả lời -> hết chờ.
 * Tin Page gửi ngoài tool trong AUTO_MS sau tin khách coi là trả lời tự động, không tính.
 * Trả về thời điểm khách bắt đầu chờ nếu tới giờ vẫn chưa ai trả lời.
 */
function walk(conv, attr, cb) {
  let pending = null;
  for (const m of convMsgs(conv)) {
    if (!m.p) {
      if (pending == null) pending = m.t;
      cb({ type: 'in', m });
      continue;
    }
    const who = attr(conv, m);
    if (!who && pending != null && m.t - pending <= AUTO_MS) {
      cb({ type: 'auto', m });
      continue;
    }
    cb({ type: 'out', m, who, pending });
    pending = null;
  }
  return pending;
}

/* ----------------------------- Thống kê ----------------------------- */

/**
 * Thời gian rep của 1 tin trả lời: { wait, raw } hoặc null nếu tin này không trả lời ai.
 * raw tính thẳng từ lúc khách nhắn; wait tính từ lúc nhân viên vào ca nếu khách nhắn
 * lúc nhân viên chưa online (công bằng cho người vào sau).
 */
function replyWait(pres, ev) {
  if (ev.pending == null) return null;
  const t = ev.m.t;
  const sessStart = ev.who ? sessionStartAt(pres[ev.who], t) : null;
  const start = sessStart != null ? Math.max(ev.pending, sessStart) : ev.pending;
  return { wait: t - start, raw: t - ev.pending };
}

function summarize(arr) {
  if (!arr.length) return { n: 0, avg: null, median: null, max: null, within5: null, within30: null };
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return {
    n: s.length,
    avg: s.reduce((x, y) => x + y, 0) / s.length,
    median: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2,
    max: s[s.length - 1],
    within5: s.filter((x) => x <= 5 * 60e3).length / s.length,
    within30: s.filter((x) => x <= 30 * 60e3).length / s.length,
  };
}

/** Hội thoại của 1 Page (pageId rỗng = mọi Page). */
function convsOf(pageId) {
  const all = Object.values(db.load('convs', {}));
  return pageId ? all.filter((c) => c.page === pageId) : all;
}

/**
 * Số liệu trong khoảng [from, to). pageId rỗng = mọi Page.
 * Thời gian online không chia theo Page: nhân viên mở tool là trực mọi Page.
 */
function compute(from, to, pageId) {
  const users = db.load('users', []);
  const pres = presenceByUser();
  const attr = makeAttributor();
  const inRange = (t) => t >= from && t < to;

  const rows = new Map();
  const row = (key) => {
    if (!rows.has(key)) rows.set(key, { key, sent: 0, customers: new Set(), waits: [], rawWaits: [] });
    return rows.get(key);
  };
  users.forEach((u) => row(u.id));

  const teamWaits = []; // thời gian rep của mọi nhân viên (không tính ngoài tool)
  const total = { customerMsgs: 0, customers: new Set(), pageMsgs: 0, autoMsgs: 0, unansweredInRange: 0 };

  for (const c of convsOf(pageId)) {
    const pend = walk(c, attr, (ev) => {
      const t = ev.m.t;
      if (!inRange(t)) return;
      if (ev.type === 'in') {
        total.customerMsgs++;
        total.customers.add(c.psid);
      } else if (ev.type === 'auto') {
        total.autoMsgs++;
      } else {
        total.pageMsgs++;
        const r = row(ev.who || 'outside');
        r.sent++;
        r.customers.add(c.psid);
        const w = replyWait(pres, ev);
        if (w) {
          r.waits.push(w.wait);
          r.rawWaits.push(w.raw);
          if (ev.who) teamWaits.push(w.wait);
        }
      }
    });
    if (pend != null && inRange(pend)) total.unansweredInRange++;
  }

  const out = [];
  for (const r of rows.values()) {
    const u = users.find((x) => x.id === r.key);
    let onlineMs = 0;
    let activeMs = 0;
    let firstSeen = null;
    let lastSeen = null;
    for (const p of pres[r.key] || []) {
      const s = Math.max(p.s, from);
      const e = Math.min(p.e, to);
      if (e <= s) continue;
      const len = p.e - p.s;
      onlineMs += e - s;
      activeMs += len ? (p.a * (e - s)) / len : 0;
      if (firstSeen == null || s < firstSeen) firstSeen = s;
      if (lastSeen == null || e > lastSeen) lastSeen = e;
    }
    out.push({
      id: r.key,
      name: u ? u.name : 'Ngoài tool',
      username: u?.username || null,
      role: u?.role || null,
      disabled: !!u?.disabled,
      outside: !u,
      sent: r.sent,
      customers: r.customers.size,
      reply: summarize(r.waits),
      replyRaw: summarize(r.rawWaits),
      onlineMs,
      activeMs,
      firstSeen,
      lastSeen,
    });
  }
  // Bỏ nhân viên đã khóa nếu không có hoạt động trong khoảng này
  const staff = out.filter((r) => !r.disabled || r.sent || r.onlineMs);
  staff.sort((a, b) => (a.outside - b.outside) || b.sent - a.sent || b.onlineMs - a.onlineMs);

  return {
    from,
    to,
    staff,
    total: { ...total, customers: total.customers.size, teamReply: summarize(teamWaits) },
  };
}

/** Các tin 1 nhân viên đã gửi trong khoảng (userId = 'outside': tin gửi ngoài tool), mới nhất trước. */
function staffLog(userId, from, to, pageId) {
  const pres = presenceByUser();
  const attr = makeAttributor();
  const items = [];
  for (const c of convsOf(pageId)) {
    walk(c, attr, (ev) => {
      if (ev.type !== 'out' || ev.m.t < from || ev.m.t >= to) return;
      if ((ev.who || 'outside') !== userId) return;
      const w = replyWait(pres, ev);
      items.push({
        t: ev.m.t,
        conv: c.id,
        name: c.name,
        page: c.page,
        x: ev.m.x || (ev.m.a ? '[Ảnh/tệp]' : ''),
        wait: w?.wait ?? null,
        raw: w?.raw ?? null,
      });
    });
  }
  return items.sort((a, b) => b.t - a.t).slice(0, 500);
}

/** Khách đang chờ trả lời (tin cuối là của khách). over24 = quá 24 giờ, tool không nhắn được nữa. */
function waitingNow(pageId) {
  const attr = makeAttributor();
  const list = [];
  for (const c of convsOf(pageId)) {
    let last = null;
    const pend = walk(c, attr, (ev) => {
      if (ev.type === 'in') last = ev.m;
    });
    if (pend != null) {
      list.push({
        id: c.id, page: c.page, psid: c.psid, name: c.name, since: pend,
        lastText: last?.x || '', over24: Date.now() - (last?.t || pend) >= 864e5,
      });
    }
  }
  return list.sort((a, b) => a.since - b.since);
}

/** Dòng thời gian trong 1 ngày: các phiên online và giờ gửi từng tin của mỗi nhân viên. */
function timeline(from, to, pageId) {
  const users = db.load('users', []);
  const pres = presenceByUser();
  const sentAt = {};
  for (const s of Object.values(db.load('sent', {}))) {
    if (s.at >= from && s.at < to && (!pageId || s.page === pageId)) (sentAt[s.u] ||= []).push(s.at);
  }
  return users
    .map((u) => ({
      id: u.id,
      name: u.name,
      disabled: !!u.disabled,
      sessions: (pres[u.id] || [])
        .filter((p) => p.e > from && p.s < to)
        .map((p) => ({ s: Math.max(p.s, from), e: Math.min(p.e, to), active: p.e > p.s ? p.a / (p.e - p.s) : 1 })),
      sent: sentAt[u.id] || [],
    }))
    .filter((u) => !u.disabled || u.sessions.length || u.sent.length);
}

module.exports = { heartbeat, compute, waitingNow, timeline, staffLog, walk, convMsgs, makeAttributor };
