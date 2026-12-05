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

/* ------------------------------ Thống kê ------------------------------ */

async function loadStats() {
  const d = await api(`/api/stats?from=${range.from}&to=${range.to}${pq()}`);
  const t = d.total;
  const staffRows = d.staff.filter((s) => !s.outside);
  const allWaits = d.staff.reduce((n, s) => n + s.reply.n, 0);

  $('kpis').innerHTML = [
    ['Khách nhắn tới', t.customers],
    ['Tin khách gửi', t.customerMsgs],
    ['Tin Page gửi', t.pageMsgs],
    ['Lượt trả lời khách', allWaits],
    ['Khách đang chờ', d.waiting.length],
    ['Nhân viên có online', staffRows.filter((s) => s.onlineMs > 0).length],
  ].map(([l, v]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');

  const rawTip = (s) => `Tính thẳng từ lúc khách nhắn: trung bình ${fmtDur(s.replyRaw.avg)}, trung vị ${fmtDur(s.replyRaw.median)}`;
  $('staffTable').innerHTML = `
    <tr>
      <th>Nhân viên</th><th class="num">Online</th><th class="num">Có thao tác</th><th>Vào / ra</th>
      <th class="num">Tin đã gửi</th><th class="num">Số khách đã nhắn</th><th class="num">Lượt rep</th>
      <th class="num">Rep trung bình</th><th class="num">Rep trung vị</th><th class="num">Rep ≤ 5 phút</th><th class="num">Chậm nhất</th>
    </tr>` + d.staff.map((s) => `
    <tr class="${s.outside ? 'outside' : ''}">
      <td><b>${esc(s.name)}</b>${s.username ? ` <span class="small muted">@${esc(s.username)}</span>` : ''}</td>
      <td class="num">${s.outside ? '—' : fmtDur(s.onlineMs)}</td>
      <td class="num">${s.outside ? '—' : s.onlineMs ? `${fmtDur(s.activeMs)} <span class="small muted">(${pct(s.activeMs / s.onlineMs)})</span>` : '—'}</td>
      <td class="small">${s.firstSeen ? fmtTime(s.firstSeen) + ' → ' + fmtTime(s.lastSeen) : '—'}</td>
      <td class="num">${s.sent}</td>
      <td class="num">${s.customers}</td>
      <td class="num">${s.reply.n}</td>
      <td class="num" title="${esc(rawTip(s))}">${speed(s.reply.avg)}</td>
      <td class="num" title="${esc(rawTip(s))}">${speed(s.reply.median)}</td>
      <td class="num">${pct(s.reply.within5)}</td>
      <td class="num">${fmtDur(s.reply.max)}</td>
    </tr>`).join('');

  const now = Date.now();
  $('nWait').textContent = d.waiting.length ? `(${d.waiting.length})` : '';
  $('waitTable').innerHTML = d.waiting.length
    ? '<tr><th>Khách</th><th>Tin cuối</th><th>Nhắn lúc</th><th class="num">Đã chờ</th><th>Ai đang xem</th></tr>' +
      d.waiting.map((w) => `
        <tr>
          <td><b>${esc(w.name)}</b>${page ? '' : `<div class="small muted">${pageDot(w.page)}${esc(pageName(w.page))}</div>`}</td>
          <td class="muted">${esc(w.lastText.slice(0, 80)) || '[ảnh/tệp]'}</td>
          <td>${fmtTime(w.since)}</td>
          <td class="num">${speed(now - w.since)}</td>
          <td>${w.viewers.length ? esc(w.viewers.join(', ')) : '<span class="muted">Chưa ai</span>'}</td>
        </tr>`).join('')
    : '<tr><td class="muted">Không có khách nào đang chờ.</td></tr>';
}

/** Tô màu theo tốc độ: ≤5 phút xanh, ≤30 phút cam, còn lại đỏ. */
function speed(ms) {
  if (ms == null) return '—';
  const cls = ms <= 5 * 60e3 ? 'ok' : ms <= 30 * 60e3 ? 'warn' : 'bad';
  return `<span class="${cls}">${fmtDur(ms)}</span>`;
}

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

/* -------------------------------- Bắt đầu -------------------------------- */

function setRange(r, btn) {
  range = r;
  document.querySelectorAll('#ranges button[data-r]').forEach((x) => x.classList.toggle('on', x === btn));
  $('dFrom').value = toInput(r.from);
  $('dTo').value = toInput(r.to - 1);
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

function renderPages(all) {
  const on = all.filter((p) => p.enabled);
  $('syncInfo').innerHTML = syncText(on);
  if (page && !on.some((p) => p.id === page)) page = '';
  $('pageSel').innerHTML = '<option value="">Tất cả Page</option>' +
    on.map((p) => `<option value="${esc(p.id)}" ${p.id === page ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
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

document.querySelectorAll('#mainTabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('#mainTabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('hidden', v.dataset.view !== b.dataset.v));
  };
});

(async () => {
  const { user } = await api('/api/me');
  $('meName').textContent = user.name;
  $('tlDay').value = toInput(Date.now());
  await loadStatus();
  setRange(presetRange('today'), document.querySelector('#ranges button[data-r="today"]'));
  loadTimeline();
  loadUsers();
  setInterval(() => {
    loadStats().catch(() => {});
    loadStatus().catch(() => {});
    loadUsers().catch(() => {});
  }, 30e3);
})();
