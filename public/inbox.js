'use strict';

let me = null;
let convs = [];
let tab = 'waiting';
let current = null; // id hội thoại đang mở
let currentLastId = null;
let lastInput = Date.now();
const seenLast = new Map(); // convId -> id tin cuối đã thấy (để báo tin mới)
let firstLoad = true;
let pageList = [];
let pageFilter = localStorage.getItem('pageFilter') || ''; // '' = mọi Page

const $ = (id) => document.getElementById(id);

/* ------------------- Online: nhịp tim mỗi 30 giây ------------------- */

['mousemove', 'keydown', 'click', 'scroll', 'focus'].forEach((ev) =>
  window.addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true, capture: true })
);
const isActive = () => Date.now() - lastInput < 5 * 60e3;

async function beat() {
  try {
    await api('/api/heartbeat', { active: isActive(), convId: current });
    $('presDot').className = 'dot ' + (isActive() ? 'on' : 'idle');
    $('presDot').title = isActive() ? 'Đang online' : 'Online nhưng 5 phút chưa thao tác';
  } catch { /* mất mạng: lần sau thử lại */ }
}

/* ----------------------------- Báo tin mới ----------------------------- */

let titleTimer = null;
function alertNew(names) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.15, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.4);
  } catch { /* trình duyệt chặn âm thanh khi chưa bấm vào trang */ }
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    new Notification('Khách mới nhắn', { body: names.join(', ') });
  }
  if (document.hidden && !titleTimer) {
    let on = false;
    titleTimer = setInterval(() => {
      document.title = (on = !on) ? '🔴 Khách mới nhắn' : 'Hộp thư · Trực Page';
    }, 1000);
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && titleTimer) {
    clearInterval(titleTimer);
    titleTimer = null;
    document.title = 'Hộp thư · Trực Page';
  }
});

/* ------------------------------ Danh sách ------------------------------ */

async function loadList() {
  let data;
  try {
    data = await api('/api/inbox');
  } catch {
    return;
  }
  convs = data.conversations;
  pageList = data.pages.filter((p) => p.enabled);
  $('syncInfo').innerHTML = syncText(pageList);

  const fresh = [];
  for (const c of convs) {
    const prev = seenLast.get(c.id);
    if (!firstLoad && c.lastId && prev !== c.lastId && !c.lastFromPage) fresh.push(c.name);
    seenLast.set(c.id, c.lastId);
  }
  if (fresh.length) alertNew(fresh);
  firstLoad = false;

  renderList();
  const cur = convs.find((c) => c.id === current);
  if (cur && cur.lastId !== currentLastId) loadConv(current, false);
}

function renderChips() {
  if (pageFilter && !pageList.some((p) => p.id === pageFilter)) pageFilter = '';
  const count = (id) => convs.filter((c) => c.waitingSince && (!id || c.page === id)).length;
  const chip = (id, label) => {
    const n = count(id);
    return `<button data-page="${esc(id)}" class="${pageFilter === id ? 'on' : ''}">${id ? pageDot(id) : ''}${esc(label)}${n ? ` <span class="n">${n}</span>` : ''}</button>`;
  };
  $('pageChips').classList.toggle('hidden', pageList.length < 2);
  $('pageChips').innerHTML = chip('', 'Tất cả Page') + pageList.map((p) => chip(p.id, p.name)).join('');
}

$('pageChips').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-page]');
  if (!b) return;
  pageFilter = b.dataset.page;
  localStorage.setItem('pageFilter', pageFilter);
  renderList();
});

function renderList() {
  renderChips();
  const q = $('search').value.trim().toLowerCase();
  const mine = pageFilter ? convs.filter((c) => c.page === pageFilter) : convs;
  const waiting = mine.filter((c) => c.waitingSince);
  $('nWaiting').textContent = waiting.length ? `(${waiting.length})` : '';
  let list = tab === 'waiting' ? [...waiting].sort((a, b) => a.waitingSince - b.waitingSince) : mine;
  if (q) list = list.filter((c) => c.name.toLowerCase().includes(q));

  if (!list.length) {
    $('convList').innerHTML = `<p class="muted" style="padding:16px">${tab === 'waiting' ? 'Không có khách nào đang chờ 👍' : 'Chưa có hội thoại'}</p>`;
    return;
  }
  const now = Date.now();
  $('convList').innerHTML = list.map((c) => `
    <div class="conv ${c.id === current ? 'sel' : ''} ${c.waitingSince ? 'waiting' : ''}" data-id="${esc(c.id)}">
      <div class="row1">
        <span class="name">${esc(c.name)}</span>
        <span class="small muted">${fmtTime(c.lastT)}</span>
      </div>
      ${pageList.length > 1 && !pageFilter ? `<div class="small muted">${pageDot(c.page)}${esc(pageName(c.page))}</div>` : ''}
      <div class="last">${c.lastFromPage ? 'Page: ' : ''}${esc(c.lastText)}</div>
      <div class="row1">
        ${c.waitingSince ? `<span class="badge wait">Chờ ${fmtDur(now - c.waitingSince)}</span>` : ''}
        ${c.viewers.length ? `<span class="badge view">${esc(c.viewers.join(', '))} đang xem</span>` : ''}
      </div>
    </div>`).join('');
}

$('convList').addEventListener('click', (e) => {
  const el = e.target.closest('.conv');
  if (el) loadConv(el.dataset.id, true);
});
$('search').addEventListener('input', renderList);
document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => {
    tab = b.dataset.tab;
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    renderList();
  };
});

/* ------------------------------ Hội thoại ------------------------------ */

function renderMsg(m) {
  const cls = m.p ? 'me' + (m.by === 'Ngoài tool' ? ' outside' : m.by === 'Tự động' ? ' auto' : '') : '';
  const atts = (m.a || []).map((a) => {
    if (a.k === 'image' || a.k === 'sticker') {
      return `<a href="${esc(a.full || a.u)}" target="_blank" rel="noopener"><img src="${esc(a.u)}" alt="ảnh" loading="lazy"></a>`;
    }
    return `<a href="${esc(a.u)}" target="_blank" rel="noopener">${a.k === 'video' ? '🎬 Video' : '📎 ' + esc(a.n || 'Tệp')}</a>`;
  }).join('');
  const text = m.x ? `<div class="bubble">${esc(m.x)}</div>` : '';
  return `<div class="msg ${cls}">${text}${atts}<div class="meta">${fmtTime(m.t)}${m.p ? ' · ' + esc(m.by || 'Page') : ''}</div></div>`;
}

async function loadConv(id, opened) {
  if (opened && id !== current) {
    current = id;
    $('chat').innerHTML = `
      <div class="chat-head"><span class="name" id="chatName"></span><span class="spacer"></span><span id="chatInfo" class="small"></span></div>
      <div class="notice hidden" id="chatNotice"></div>
      <div class="msgs" id="msgs"><div class="empty">Đang tải…</div></div>
      <form class="composer" id="composer">
        <textarea id="text" placeholder="Nhập tin trả lời… (Enter để gửi, Shift+Enter xuống dòng)"></textarea>
        <button class="primary" id="sendBtn">Gửi</button>
      </form>`;
    $('composer').onsubmit = (e) => { e.preventDefault(); send(); };
    $('text').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    });
    $('text').focus();
    renderList();
    beat();
  }
  let c;
  try {
    c = await api('/api/conv/' + encodeURIComponent(id));
  } catch (e) {
    $('msgs').innerHTML = `<div class="empty bad">${esc(e.message)}</div>`;
    return;
  }
  if (id !== current) return;
  currentLastId = c.messages.length ? c.messages[c.messages.length - 1].id : null;
  $('chatName').innerHTML = `${esc(c.name)} <span class="small muted" style="font-weight:400">· ${pageDot(c.page)}${esc(c.pageName)}</span>`;
  const now = Date.now();
  $('chatInfo').innerHTML = [
    c.waitingSince ? `<span class="bad">Khách chờ ${fmtDur(now - c.waitingSince)}</span>` : '<span class="ok">Đã trả lời</span>',
    c.viewers.length ? `<span class="warn">${esc(c.viewers.join(', '))} cũng đang xem</span>` : '',
  ].filter(Boolean).join(' · ');

  const over24 = c.lastCustomerAt && now - c.lastCustomerAt >= 24 * 3600e3;
  $('chatNotice').classList.toggle('hidden', !over24);
  $('chatNotice').textContent = over24
    ? 'Đã quá 24 giờ từ tin cuối của khách: Facebook có thể không cho gửi tin cho khách này.'
    : '';

  const box = $('msgs');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  let lastDay = '';
  box.innerHTML = c.messages.map((m) => {
    const day = new Date(m.t).toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    const sep = day !== lastDay ? `<div class="day-sep">${day}</div>` : '';
    lastDay = day;
    return sep + renderMsg(m);
  }).join('') || '<div class="empty">Chưa có tin nhắn</div>';
  if (opened || atBottom) box.scrollTop = box.scrollHeight;
}

async function send() {
  const ta = $('text');
  const text = ta.value.trim();
  if (!text || !current) return;
  $('sendBtn').disabled = true;
  try {
    await api('/api/send', { convId: current, text });
    ta.value = '';
    await loadConv(current, false);
    loadList();
    loadToday();
  } catch (e) {
    alert(e.message);
  } finally {
    $('sendBtn').disabled = false;
    ta.focus();
  }
}

/* ---------------------- Số liệu hôm nay của mình ---------------------- */

async function loadToday() {
  try {
    const from = startOfDay();
    const r = await api(`/api/my-stats?from=${from}&to=${from + 864e5}`);
    if (!r) return;
    $('today').innerHTML = `Hôm nay: online <b>${fmtDur(r.onlineMs)}</b> · ${r.sent} tin · ${r.customers} khách · rep trung vị <b>${fmtDur(r.reply.median)}</b>`;
  } catch { /* bỏ qua */ }
}

/* -------------------------------- Bắt đầu -------------------------------- */

(async () => {
  me = (await api('/api/me')).user;
  $('meName').textContent = me.name;
  if (me.role === 'admin') $('adminLink').classList.remove('hidden');
  if ('Notification' in window && Notification.permission === 'default') {
    document.addEventListener('click', () => Notification.requestPermission(), { once: true });
  }
  beat();
  setInterval(beat, 30e3);
  await loadList();
  setInterval(loadList, 5e3);
  loadToday();
  setInterval(loadToday, 60e3);
  setInterval(renderList, 30e3); // cập nhật "chờ X phút"
})();
