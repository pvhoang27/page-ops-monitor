'use strict';

const $ = (id) => document.getElementById(id);
let range = null;
let page = localStorage.getItem('pageFilter') || '';
let last = null; // số liệu /api/stats gần nhất
let detailId = null; // nhân viên đang xem chi tiết
let detailItems = [];
const pq = () => (page ? '&page=' + encodeURIComponent(page) : '');

const pct = (x) => (x == null ? '—' : Math.round(x * 100) + '%');
const toInput = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fromInput = (v) => {
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

function presetRange(key) {
  const today = startOfDay();
  const day = 864e5;
  switch (key) {
    case 'yesterday': return { from: today - day, to: today };
    case '7d': return { from: today - 6 * day, to: today + day };
    case '30d': return { from: today - 29 * day, to: today + day };
    default: return { from: today, to: today + day };
  }
}

/** Tô màu theo tốc độ: ≤5 phút xanh, ≤30 phút cam, còn lại đỏ. */
function speed(ms) {
  if (ms == null) return '—';
  const cls = ms <= 5 * 60e3 ? 'ok' : ms <= 30 * 60e3 ? 'warn' : 'bad';
  return `<span class="${cls}">${fmtDur(ms)}</span>`;
}
const slowCount = (r) => (r.n ? Math.round(r.n * (1 - r.within30)) : 0);

/* ------------------------------ Thống kê ------------------------------ */

async function loadStats() {
  const d = await api(`/api/stats?from=${range.from}&to=${range.to}${pq()}`);
  last = d;
  const staff = d.staff.filter((s) => !s.outside);
  const outside = d.staff.find((s) => s.outside);
  const team = d.total.teamReply;
  const onlineNow = staff.filter((s) => s.id in d.online).length;
  const waiting = d.waiting.filter((w) => !w.over24);
  const sent = staff.reduce((n, s) => n + s.sent, 0);

  $('kpis').innerHTML = [
    ['Đang online', `${onlineNow}<span class="muted" style="font-size:16px"> / ${staff.length}</span>`, 'nhân viên đang mở tool'],
    ['Tin nhân viên gửi', sent, `cho ${staff.reduce((n, s) => n + s.customers, 0)} lượt khách`],
    ['Rep trung vị', speed(team.median), `${team.n} lượt rep`],
    ['Rep trong 5 phút', pct(team.within5), team.n ? `${slowCount(team)} lượt chậm hơn 30 phút` : ''],
    ['Khách đang chờ', `<span class="${waiting.length ? 'bad' : 'ok'}">${waiting.length}</span>`, 'chưa ai trả lời, còn nhắn được'],
  ].map(([l, v, sub]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="small muted">${sub}</div></div>`).join('');

  $('staffCards').innerHTML = staff.length
    ? staff.map((s) => staffCard(s, d.online)).join('')
    : '<p class="muted">Chưa có nhân viên. Bấm "⚙ Nhân viên &amp; Page" ở trên để thêm.</p>';

  $('outsideNote').innerHTML = outside && outside.sent
    ? `<a href="#" data-staff="outside">Ngoài tool: ${outside.sent} tin</a> gửi từ Business Suite / app Meta / tool khác (không biết ai gửi).`
    : '';

  renderWaiting(d.waiting);
  if (detailId) loadDetail(detailId);
}

function staffCard(s, online) {
  const on = s.id in online;
  const status = on
    ? `<span class="ok"><span class="dot on"></span>Đang online</span>${online[s.id] ? ` <span class="small muted">· đang mở ${esc(online[s.id])}</span>` : ''}`
    : `<span class="muted"><span class="dot"></span>Offline${s.lastSeen ? ' · lần cuối ' + fmtTime(s.lastSeen) : ''}</span>`;
  const activePct = s.onlineMs ? s.activeMs / s.onlineMs : null;
  const slow = slowCount(s.reply);
  return `
    <div class="staff-card ${detailId === s.id ? 'sel' : ''}" data-staff="${esc(s.id)}">
      <div class="sc-head">
        <b>${esc(s.name)}</b> <span class="small muted">@${esc(s.username)}</span>
        <span class="spacer"></span>${status}
      </div>
      <div class="sc-online">
        Online <b>${fmtDur(s.onlineMs) === '0 giây' ? '—' : fmtDur(s.onlineMs)}</b>
        ${activePct != null ? `<span class="${activePct < 0.5 ? 'warn' : 'muted'}">(có thao tác ${pct(activePct)})</span>` : ''}
        ${s.firstSeen ? `<span class="small muted">· ${fmtTime(s.firstSeen)} → ${fmtTime(s.lastSeen)}</span>` : ''}
      </div>
      <div class="sc-nums">
        <div><b>${s.sent}</b><span>tin gửi</span></div>
        <div><b>${s.customers}</b><span>khách</span></div>
        <div title="Tính thẳng từ lúc khách nhắn: trung vị ${fmtDur(s.replyRaw.median)}"><b>${speed(s.reply.median)}</b><span>rep trung vị</span></div>
        <div><b>${pct(s.reply.within5)}</b><span>rep ≤ 5 phút</span></div>
        <div><b class="${slow ? 'bad' : ''}">${slow}</b><span>rep chậm &gt; 30 phút</span></div>
      </div>
    </div>`;
}

function renderWaiting(list) {
  const now = Date.now();
  const ok = list.filter((w) => !w.over24);
  const old = list.length - ok.length;
  $('nWait').textContent = ok.length ? `(${ok.length})` : '';
  $('waitTable').innerHTML = (ok.length
    ? '<tr><th>Khách</th><th>Tin cuối</th><th>Nhắn lúc</th><th class="num">Đã chờ</th><th>Ai đang xem</th></tr>' +
      ok.map((w) => `
        <tr>
          <td><b>${esc(w.name)}</b>${page ? '' : `<div class="small muted">${pageDot(w.page)}${esc(pageName(w.page))}</div>`}</td>
          <td class="muted">${esc(w.lastText.slice(0, 80)) || '[ảnh/tệp]'}</td>
          <td>${fmtTime(w.since)}</td>
          <td class="num">${speed(now - w.since)}</td>
          <td>${w.viewers.length ? esc(w.viewers.join(', ')) : '<span class="muted">Chưa ai</span>'}</td>
        </tr>`).join('')
    : '<tr><td class="ok">Không có khách nào đang chờ 👍</td></tr>') +
    (old ? `<tr><td colspan="5" class="small muted">Ngoài ra ${old} khách chờ quá 24 giờ (tool không nhắn được nữa, phải rep trên Business Suite).</td></tr>` : '');
}

/* --------------------------- Chi tiết 1 nhân viên --------------------------- */

async function loadDetail(id) {
  detailId = id;
  const s = last?.staff.find((x) => x.id === id);
  document.querySelectorAll('.staff-card').forEach((c) => c.classList.toggle('sel', c.dataset.staff === id));
  $('detailCard').classList.remove('hidden');
  $('detailTitle').textContent = id === 'outside' ? 'Tin gửi ngoài tool' : `Tin ${s?.name || ''} đã nhắn`;
  if (s) {
    $('detailSum').innerHTML = [
      `<b>${s.sent}</b> tin`,
      `<b>${s.customers}</b> khách`,
      `rep trung bình ${speed(s.reply.avg)}`,
      `trung vị ${speed(s.reply.median)}`,
      `chậm nhất ${speed(s.reply.max)}`,
    ].join(' · ');
  }
  const { items } = await api(`/api/staff-log?user=${encodeURIComponent(id)}&from=${range.from}&to=${range.to}${pq()}`);
  detailItems = items;
  renderDetail();
}

function renderDetail() {
  const slowOnly = $('slowOnly').checked;
  const list = slowOnly ? detailItems.filter((i) => i.wait != null && i.wait > 30 * 60e3) : detailItems;
  $('detailTable').innerHTML = list.length
    ? `<tr><th>Lúc gửi</th>${page ? '' : '<th>Page</th>'}<th>Khách</th><th class="num">Khách đã chờ</th><th>Tin nhắn</th></tr>` +
      list.map((i) => `
        <tr>
          <td style="white-space:nowrap">${fmtTime(i.t)}</td>
          ${page ? '' : `<td class="small" style="white-space:nowrap">${pageDot(i.page)}${esc(pageName(i.page)).slice(0, 22)}</td>`}
          <td><b>${esc(i.name)}</b></td>
          <td class="num" title="${i.raw != null ? 'Tính thẳng từ lúc khách nhắn: ' + fmtDur(i.raw) : 'Tin nhắn thêm, không phải trả lời'}">${i.wait != null ? speed(i.wait) : '<span class="muted">nhắn thêm</span>'}</td>
          <td class="msg-cell">${esc(i.x)}</td>
        </tr>`).join('')
    : `<tr><td class="muted">${slowOnly ? 'Không có tin rep chậm.' : 'Chưa nhắn tin nào trong khoảng này.'}</td></tr>`;
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-staff]');
  if (!el) return;
  e.preventDefault();
  loadDetail(el.dataset.staff).catch((err) => alert(err.message));
  $('detailCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('closeDetail').onclick = () => {
  detailId = null;
  $('detailCard').classList.add('hidden');
  document.querySelectorAll('.staff-card').forEach((c) => c.classList.remove('sel'));
};
$('slowOnly').onchange = renderDetail;

/* ---------------------------- Dòng thời gian ---------------------------- */

async function loadTimeline() {
  const from = fromInput($('tlDay').value);
  const to = from + 864e5;
  const { users } = await api(`/api/timeline?from=${from}&to=${to}${pq()}`);
  const x = (ts) => ((ts - from) / 864e5) * 100;
  const axis = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${h}h</span>`).join('');
  $('timeline').innerHTML = `<div></div><div class="tl-axis">${axis}</div>` + (users.length
    ? users.map((u) => `
      <div><b>${esc(u.name)}</b></div>
      <div class="tl-bar">
        ${u.sessions.map((s) => `<div class="tl-sess" style="left:${x(s.s)}%;width:${x(s.e) - x(s.s)}%;opacity:${0.35 + 0.65 * s.active}"
            title="${fmtTime(s.s)} → ${fmtTime(s.e)} (${fmtDur(s.e - s.s)}, có thao tác ${Math.round(s.active * 100)}%)"></div>`).join('')}
        ${u.sent.map((t) => `<div class="tl-tick" style="left:${x(t)}%" title="Gửi tin lúc ${fmtTime(t)}"></div>`).join('')}
      </div>`).join('')
    : '<div></div><div class="muted">Chưa có nhân viên</div>');
}

/* ------------------------------ Nhân viên ------------------------------ */

async function loadUsers() {
  const { users } = await api('/api/users');
  $('userTable').innerHTML = '<tr><th>Tên</th><th>Đăng nhập</th><th>Vai trò</th><th>Trạng thái</th><th></th></tr>' +
    users.map((u) => `
      <tr>
        <td><b>${esc(u.name)}</b></td>
        <td>@${esc(u.username)}</td>
        <td>${u.role === 'admin' ? 'Quản lý' : 'Nhân viên'}</td>
        <td>${u.disabled ? '<span class="bad">Đã khóa</span>' : u.online ? '<span class="dot on"></span>Đang online' : '<span class="muted">Offline</span>'}</td>
        <td class="toolbar">
          <button data-act="pw" data-id="${u.id}">Đổi mật khẩu</button>
          <button data-act="rename" data-id="${u.id}">Đổi tên</button>
          <button data-act="toggle" data-id="${u.id}" data-dis="${u.disabled ? 1 : 0}">${u.disabled ? 'Mở khóa' : 'Khóa'}</button>
        </td>
      </tr>`).join('');
}

$('userTable').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const id = b.dataset.id;
  let patch = null;
  if (b.dataset.act === 'pw') {
    const pw = prompt('Mật khẩu mới (ít nhất 6 ký tự):');
    if (pw) patch = { password: pw };
  } else if (b.dataset.act === 'rename') {
    const name = prompt('Tên hiển thị mới:');
    if (name) patch = { name };
  } else {
    const dis = b.dataset.dis !== '1';
    if (!dis || confirm('Khóa tài khoản này? Nhân viên sẽ không đăng nhập được nữa, số liệu cũ vẫn giữ.')) patch = { disabled: dis };
  }
  if (!patch) return;
  try {
    await api('/api/users/' + id, patch);
    loadUsers();
    loadStats();
  } catch (err) {
    alert(err.message);
  }
});

$('addForm').onsubmit = async (e) => {
  e.preventDefault();
  $('addErr').textContent = '';
  try {
    await api('/api/users', { name: $('nName').value, username: $('nUser').value, password: $('nPass').value, role: $('nRole').value });
    e.target.reset();
    loadUsers();
    loadStats();
    loadTimeline();
  } catch (err) {
    $('addErr').textContent = err.message;
  }
};

/* ------------------------------- Page ------------------------------- */

function renderPages(all) {
  const on = all.filter((p) => p.enabled);
  $('syncInfo').innerHTML = syncText(on);
  if (!on.some((p) => p.id === page)) page = on[0]?.id || '';
  $('pageSel').innerHTML = on.map((p) => `<option value="${esc(p.id)}" ${p.id === page ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  $('pageTable').innerHTML = '<tr><th>Page</th><th>Lấy tin</th><th></th></tr>' + all.map((p) => `
    <tr>
      <td><b>${esc(p.name)}</b> <span class="small muted">${esc(p.id)}</span></td>
      <td>${!p.enabled ? '<span class="muted">Đã tắt</span>'
        : !p.hasToken ? '<span class="bad">Chưa có token</span>'
        : p.lastError ? `<span class="bad">Lỗi: ${esc(p.lastError)}</span>`
        : p.lastOk ? `<span class="ok">OK</span> <span class="small muted">${fmtTime(p.lastOk)}</span>` : 'Đang tải lần đầu…'}</td>
      <td><button data-pg="${esc(p.id)}" data-on="${p.enabled ? 0 : 1}">${p.enabled ? 'Tắt' : 'Bật'}</button></td>
    </tr>`).join('');
}

async function loadStatus() {
  renderPages((await api('/api/status')).pages);
}

$('pageTable').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-pg]');
  if (!b) return;
  b.disabled = true;
  try {
    renderPages((await api('/api/pages/' + b.dataset.pg, { enabled: b.dataset.on === '1' })).pages);
    loadStats();
  } catch (err) {
    alert(err.message);
    b.disabled = false;
  }
});

$('pageSel').onchange = () => {
  page = $('pageSel').value;
  localStorage.setItem('pageFilter', page);
  loadStats().catch((e) => alert(e.message));
  loadTimeline().catch(() => {});
};

/* -------------------------------- Bắt đầu -------------------------------- */

function showView(v) {
  document.querySelectorAll('.view').forEach((x) => x.classList.toggle('hidden', x.dataset.view !== v));
  $('setupBtn').classList.toggle('hidden', v === 'setup');
  if (v === 'setup') loadUsers().catch(() => {});
}
document.querySelectorAll('button[data-v]').forEach((b) => (b.onclick = () => showView(b.dataset.v)));

function setRange(r, btn) {
  range = r;
  document.querySelectorAll('#ranges button[data-r]').forEach((x) => x.classList.toggle('on', x === btn));
  $('dFrom').value = toInput(r.from);
  $('dTo').value = toInput(r.to - 1);
  // Xem 1 ngày thì dòng thời gian online cũng nhảy theo ngày đó
  if (r.to - r.from <= 864e5) {
    $('tlDay').value = toInput(r.from);
    loadTimeline().catch(() => {});
  }
  loadStats().catch((e) => alert(e.message));
}

document.querySelectorAll('#ranges button[data-r]').forEach((b) => {
  b.onclick = () => setRange(presetRange(b.dataset.r), b);
});
$('applyRange').onclick = () => {
  if (!$('dFrom').value || !$('dTo').value) return;
  setRange({ from: fromInput($('dFrom').value), to: fromInput($('dTo').value) + 864e5 }, null);
};
$('tlDay').onchange = () => loadTimeline().catch((e) => alert(e.message));
$('syncBtn').onclick = async () => {
  $('syncBtn').disabled = true;
  try {
    const r = await api('/api/sync-now', {});
    renderPages(r.pages);
    await loadStats();
  } finally {
    $('syncBtn').disabled = false;
  }
};

(async () => {
  const { user } = await api('/api/me');
  $('meName').textContent = user.name;
  await loadStatus();
  setRange(presetRange('today'), document.querySelector('#ranges button[data-r="today"]'));
  setInterval(() => {
    loadStats().catch(() => {});
    loadStatus().catch(() => {});
  }, 30e3);
})();
