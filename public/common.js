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

async function logout() {
  await api('/api/logout', {});
  location.href = '/login';
}
