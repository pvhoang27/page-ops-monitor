'use strict';
const crypto = require('crypto');
const db = require('./db');

const COOKIE = 'gs_sid';
const TTL = 30 * 864e5;

const users = () => db.load('users', []);
const sessions = () => db.load('sessions', {});

function hash(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}

function verify(pw, stored) {
  const [salt, h] = String(stored).split(':');
  const a = Buffer.from(h || '', 'hex');
  const b = crypto.scryptSync(String(pw), salt || '', 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, role: u.role, disabled: !!u.disabled, createdAt: u.createdAt };
}

function checkPassword(pw) {
  if (!pw || String(pw).length < 6) throw new Error('Mật khẩu ít nhất 6 ký tự');
}

function createUser({ username, name, password, role = 'staff' }) {
  username = String(username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    throw new Error('Tên đăng nhập 3–32 ký tự, chỉ gồm chữ không dấu, số, dấu . _ -');
  }
  if (users().some((u) => u.username === username)) throw new Error('Tên đăng nhập đã có');
  checkPassword(password);
  const u = {
    id: 'u_' + crypto.randomBytes(6).toString('hex'),
    username,
    name: String(name || username).trim().slice(0, 60),
    role: role === 'admin' ? 'admin' : 'staff',
    pw: hash(password),
    createdAt: Date.now(),
  };
  users().push(u);
  db.save('users');
  return u;
}

function updateUser(id, patch, actor) {
  const u = users().find((x) => x.id === id);
  if (!u) throw new Error('Không thấy nhân viên');
  const admins = users().filter((x) => x.role === 'admin' && !x.disabled);
  const losesAdmin = (patch.disabled === true || patch.role === 'staff') && u.role === 'admin';
  if (losesAdmin && admins.length <= 1) throw new Error('Phải còn ít nhất 1 tài khoản quản lý');
  if (patch.disabled === true && actor?.id === id) throw new Error('Không tự khóa chính mình được');

  if (patch.name != null) u.name = String(patch.name).trim().slice(0, 60) || u.name;
  if (patch.role != null) u.role = patch.role === 'admin' ? 'admin' : 'staff';
  if (patch.disabled != null) u.disabled = !!patch.disabled;
  if (patch.password) {
    checkPassword(patch.password);
    u.pw = hash(patch.password);
    // Đổi mật khẩu thì đăng xuất mọi nơi
    const s = sessions();
    for (const [t, v] of Object.entries(s)) if (v.u === id) delete s[t];
    db.save('sessions');
  }
  db.save('users');
  return u;
}

// Chặn đoán mật khẩu: tối đa 10 lần sai / 10 phút / IP
const fails = new Map();
function tooMany(ip) {
  const f = fails.get(ip);
  return f && f.n >= 10 && Date.now() - f.at < 10 * 60e3;
}
function noteFail(ip) {
  const f = fails.get(ip);
  if (!f || Date.now() - f.at > 10 * 60e3) fails.set(ip, { n: 1, at: Date.now() });
  else f.n++;
}

function login(username, password, ip) {
  if (tooMany(ip)) throw new Error('Sai quá nhiều lần, thử lại sau 10 phút');
  const u = users().find((x) => x.username === String(username || '').trim().toLowerCase());
  if (!u || u.disabled || !verify(password, u.pw)) {
    noteFail(ip);
    throw new Error('Sai tên đăng nhập hoặc mật khẩu');
  }
  fails.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  const s = sessions();
  const now = Date.now();
  for (const [t, v] of Object.entries(s)) if (v.exp < now) delete s[t];
  s[token] = { u: u.id, exp: now + TTL };
  db.save('sessions');
  return { token, user: u };
}

function logout(token) {
  delete sessions()[token];
  db.save('sessions');
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function attachUser(req, res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  const s = token && sessions()[token];
  if (s && s.exp > Date.now()) {
    const u = users().find((x) => x.id === s.u);
    if (u && !u.disabled) {
      req.user = u;
      req.sid = token;
    }
  }
  next();
}

function setCookie(res, token) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${TTL / 1000}`);
}
function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Chỉ quản lý mới xem được' });
  next();
}

module.exports = {
  users, publicUser, createUser, updateUser, login, logout,
  attachUser, setCookie, clearCookie, requireUser, requireAdmin,
};
