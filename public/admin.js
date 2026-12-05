'use strict';

const $ = (id) => document.getElementById(id);
let range = null;
let page = localStorage.getItem('pageFilter') || '';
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

/* ------------------------------ Thống kê 1 nhân viên ------------------------------ */

let staffSel = localStorage.getItem('staffSel') || '';
let userList = []; // từ /api/users
let onlineNow = {};

function renderStaffSel() {
  const active = userList.filter((u) => !u.disabled);
  // Nhân viên trước, quản lý sau
  active.sort((a, b) => (a.role === 'admin') - (b.role === 'admin') || a.name.localeCompare(b.name));
  const ids = active.map((u) => u.id).concat('outside');
  if (!ids.includes(staffSel)) staffSel = active[0]?.id || 'outside';
  const html = active.map((u) => `<option value="${esc(u.id)}" ${u.id === staffSel ? 'selected' : ''}>${u.online ? '🟢' : '⚪'} ${esc(u.name)} (@${esc(u.username)})${u.role === 'admin' ? ' · quản lý' : ''}</option>`).join('') +
    `<option value="outside" ${staffSel === 'outside' ? 'selected' : ''}>Ngoài tool (Business Suite, app Meta…)</option>`;
  if ($('staffSel').innerHTML !== html) $('staffSel').innerHTML = html;
}

$('staffSel').onchange = () => {
  staffSel = $('staffSel').value;
  localStorage.setItem('staffSel', staffSel);
  loadAll();
};

function loadAll() {
  loadStats().catch((e) => alert(e.message));
  loadTimeline().catch(() => {});
  loadDetail().catch(() => {});
}

async function loadStats() {
  const d = await api(`/api/stats?from=${range.from}&to=${range.to}${pq()}`);
  onlineNow = d.online;
  const s = d.staff.find((x) => (staffSel === 'outside' ? x.outside : x.id === staffSel));
  const outside = staffSel === 'outside';
  $('tlCard').classList.toggle('hidden', outside);

  // Trạng thái hiện tại
  if (outside) {
    $('staffStatus').innerHTML = '<span class="muted">Tin Page gửi không qua tool, không biết ai gửi</span>';
  } else if (staffSel in d.online) {
    $('staffStatus').innerHTML = `<span class="ok"><span class="dot on"></span>Đang online</span>${d.online[staffSel] ? ` <span class="muted">· đang mở khách ${esc(d.online[staffSel])}</span>` : ''}`;
  } else {
    $('staffStatus').innerHTML = `<span class="muted"><span class="dot"></span>Offline${s?.lastSeen ? ' · lần cuối ' + fmtTime(s.lastSeen) : ''}</span>`;
  }

  if (!s) {
    $('kpis').innerHTML = '<div class="kpi"><div class="l">Không có số liệu</div><div class="v">—</div></div>';
    return;
  }
  const activePct = s.onlineMs ? s.activeMs / s.onlineMs : null;
  const slow = slowCount(s.reply);
  const tiles = outside ? [] : [
    ['Online', s.onlineMs ? fmtDur(s.onlineMs) : '—', s.firstSeen ? `${fmtTime(s.firstSeen)} → ${fmtTime(s.lastSeen)}` : 'chưa vào'],
    ['Có thao tác', activePct == null ? '—' : `<span class="${activePct < 0.5 ? 'warn' : ''}">${pct(activePct)}</span>`, s.onlineMs ? fmtDur(s.activeMs) + ' thật sự làm' : ''],
  ];
  tiles.push(
    ['Tin đã gửi', s.sent, `cho ${s.customers} khách`],
    ['Rep trung vị', speed(s.reply.median), `${s.reply.n} lượt rep · trung bình ${fmtDur(s.reply.avg)}`],
    ['Rep trong 5 phút', pct(s.reply.within5), s.reply.n ? `chậm nhất ${fmtDur(s.reply.max)}` : ''],
    ['Rep chậm > 30 phút', `<span class="${slow ? 'bad' : ''}">${slow}</span>`, slow ? 'tích "Chỉ tin rep chậm" bên dưới để xem' : ''],
  );
  $('kpis').innerHTML = tiles.map(([l, v, sub]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="small muted">${sub}</div></div>`).join('');
}


/* ----------------------------- Tin đã nhắn ----------------------------- */

let detailItems = [];

async function loadDetail() {
  const { items } = await api(`/api/staff-log?user=${encodeURIComponent(staffSel)}&from=${range.from}&to=${range.to}${pq()}`);
  detailItems = items;
  renderDetail();
}

function renderDetail() {
  const slowOnly = $('slowOnly').checked;
  const list = slowOnly ? detailItems.filter((i) => i.wait != null && i.wait > 30 * 60e3) : detailItems;
  $('detailTable').innerHTML = list.length
    ? '<tr><th>Lúc gửi</th><th>Khách</th><th class="num">Khách đã chờ</th><th>Tin nhắn</th></tr>' +
      list.map((i) => `
        <tr>
          <td style="white-space:nowrap">${fmtTime(i.t)}</td>
          <td><b>${esc(i.name)}</b></td>
          <td class="num" title="${i.raw != null ? 'Tính thẳng từ lúc khách nhắn: ' + fmtDur(i.raw) : 'Tin nhắn thêm, không phải trả lời'}">${i.wait != null ? speed(i.wait) : '<span class="muted">nhắn thêm</span>'}</td>
          <td class="msg-cell">${esc(i.x)}</td>
        </tr>`).join('')
    : `<tr><td class="muted">${slowOnly ? 'Không có tin rep chậm.' : 'Chưa nhắn tin nào trong khoảng này.'}</td></tr>`;
}
$('slowOnly').onchange = renderDetail;

/* ---------------------------- Giờ online theo ngày ---------------------------- */

async function loadTimeline() {
  if (staffSel === 'outside') return;
  const { users } = await api(`/api/timeline?from=${range.from}&to=${range.to}${pq()}`);
  const u = users.find((x) => x.id === staffSel) || { sessions: [], sent: [] };
  const axis = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${h}h</span>`).join('');
  const rows = [];
  // Mỗi ngày một dòng, ngày mới nhất trên cùng
  for (let day = range.to - 864e5; day >= range.from; day -= 864e5) {
    const end = day + 864e5;
    const x = (ts) => ((Math.min(Math.max(ts, day), end) - day) / 864e5) * 100;
    const sess = u.sessions.filter((s) => s.e > day && s.s < end);
    const sent = u.sent.filter((t) => t >= day && t < end);
    const total = sess.reduce((n, s) => n + Math.min(s.e, end) - Math.max(s.s, day), 0);
    const label = new Date(day).toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit' });
    rows.push(`
      <div><b>${label}</b><div class="small muted">${total ? fmtDur(total) : 'không vào'}</div></div>
      <div class="tl-bar">
        ${sess.map((s) => `<div class="tl-sess" style="left:${x(s.s)}%;width:${x(s.e) - x(s.s)}%;opacity:${0.35 + 0.65 * s.active}"
            title="${fmtTime(s.s)} → ${fmtTime(s.e)} (${fmtDur(s.e - s.s)}, có thao tác ${Math.round(s.active * 100)}%)"></div>`).join('')}
        ${sent.map((t) => `<div class="tl-tick" style="left:${x(t)}%" title="Gửi tin lúc ${fmtTime(t)}"></div>`).join('')}
      </div>`);
  }
  $('timeline').innerHTML = `<div></div><div class="tl-axis">${axis}</div>` + rows.join('');
}

/* ------------------------------ Nhân viên ------------------------------ */

async function loadUsers() {
  const { users } = await api('/api/users');
  userList = users;
  renderStaffSel();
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
  loadAll();
};

/* -------------------------------- Bắt đầu -------------------------------- */

function showView(v) {
  document.querySelectorAll('.view').forEach((x) => x.classList.toggle('hidden', x.dataset.view !== v));
  $('setupBtn').classList.toggle('hidden', v === 'setup');
  loadUsers().catch(() => {});
}
document.querySelectorAll('button[data-v]').forEach((b) => (b.onclick = () => showView(b.dataset.v)));

function setRange(r, btn) {
  range = r;
  document.querySelectorAll('#ranges button[data-r]').forEach((x) => x.classList.toggle('on', x === btn));
  $('dFrom').value = toInput(r.from);
  $('dTo').value = toInput(r.to - 1);
  loadAll();
}

document.querySelectorAll('#ranges button[data-r]').forEach((b) => {
  b.onclick = () => setRange(presetRange(b.dataset.r), b);
});
$('applyRange').onclick = () => {
  if (!$('dFrom').value || !$('dTo').value) return;
  setRange({ from: fromInput($('dFrom').value), to: fromInput($('dTo').value) + 864e5 }, null);
};
$('syncBtn').onclick = async () => {
  $('syncBtn').disabled = true;
  try {
    const r = await api('/api/sync-now', {});
    renderPages(r.pages);
    loadAll();
  } finally {
    $('syncBtn').disabled = false;
  }
};

(async () => {
  const { user } = await api('/api/me');
  $('meName').textContent = user.name;
  await loadStatus();
  await loadUsers();
  setRange(presetRange('today'), document.querySelector('#ranges button[data-r="today"]'));
  setInterval(() => {
    loadUsers().catch(() => {});
    loadStats().catch(() => {});
    loadStatus().catch(() => {});
  }, 30e3);
})();
