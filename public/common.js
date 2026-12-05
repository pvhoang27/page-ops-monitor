'use strict';

async function api(url, body) {
  const opts = body === undefined
    ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(url, opts);
  if (res.status === 401) {
    location.href = '/login';
    throw new Error('Chưa đăng nhập');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Lỗi ' + res.status);
  return json;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 75000 -> "1 phút 15 giây", 5400000 -> "1 giờ 30 phút" */
function fmtDur(ms) {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return s + ' giây';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' phút' + (s % 60 && m < 10 ? ' ' + (s % 60) + ' giây' : '');
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' giờ' + (m % 60 ? ' ' + (m % 60) + ' phút' : '');
  const d = Math.floor(h / 24);
  return d + ' ngày' + (h % 24 ? ' ' + (h % 24) + ' giờ' : '');
}

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const hm = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return hm;
  return hm + ' ' + d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

/* ------------------------------- Page ------------------------------- */

const PAGE_COLORS = ['#1565c0', '#2e7d32', '#c62828', '#6a1b9a', '#ef6c00', '#00838f', '#ad1457', '#4e342e'];
let _pages = [];
/** Ghi nhớ danh sách Page để tô màu / lấy tên. Gọi mỗi khi tải lại danh sách. */
function syncText(pages) {
  _pages = pages;
  const errs = pages.filter((p) => p.lastError);
  if (errs.length) {
    return `<span class="bad" title="${esc(errs.map((p) => p.name + ': ' + p.lastError).join('\n'))}">⚠ Lỗi lấy tin: ${esc(errs.map((p) => p.name).join(', '))}</span>`;
  }
  const oks = pages.map((p) => p.lastOk).filter(Boolean);
  if (!oks.length) return pages.length ? 'Đang tải tin nhắn lần đầu…' : '<span class="bad">Chưa có Page nào</span>';
  return 'Cập nhật ' + fmtTime(Math.min(...oks));
}
function pageName(id) {
  return _pages.find((p) => p.id === id)?.name || '';
}
function pageDot(id) {
  const i = _pages.findIndex((p) => p.id === id);
  return `<span class="dot" style="background:${PAGE_COLORS[(i < 0 ? 0 : i) % PAGE_COLORS.length]}"></span>`;
}

async function logout() {
  await api('/api/logout', {});
  location.href = '/login';
}
