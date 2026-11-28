'use strict';

/*
 * Secret Santa as a service.
 *  - Any team creates a "room" (its own event, dates, organiser, members and draw).
 *  - People join with the room code or an emailed invite link.
 *  - Locally: `npm start`, rooms stored in data/rooms/*.json.
 *  - Hosted:  set UPSTASH_REDIS_REST_URL/TOKEN to store rooms in Upstash Redis.
 *  The Express app is also exported, so it can run on serverless platforms.
 */

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieSession = require('cookie-session');
const dotenv = require('dotenv');
const ExcelJS = require('exceljs');
const nodemailer = require('nodemailer');
const { Redis } = require('@upstash/redis');
const mailTpl = require('./emails');

const ENV_PATH = path.join(__dirname, '.env');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ROOMS_DIR = path.join(DATA_DIR, 'rooms');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const LEGACY_DB = path.join(DATA_DIR, 'db.json');
const DAY_MS = 24 * 60 * 60 * 1000;
const LUNCH = { veg: 'Veg', nonveg: 'Non-veg', skip: 'Skipping lunch' };
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

dotenv.config({ path: ENV_PATH });

// ===========================================================================
// Platform config (env). Event details now live in each room.
// ===========================================================================
function cfg() {
  let fileEnv = {};
  try {
    fileEnv = dotenv.parse(fs.readFileSync(ENV_PATH));
  } catch {
    /* no .env file: use the real environment variables */
  }
  const get = (k, d = '') => {
    const v = fileEnv[k] ?? process.env[k];
    return v === undefined || v === '' ? d : String(v).trim();
  };
  return {
    platformUser: get('ADMIN_USERNAME'),
    platformPass: get('ADMIN_PASSWORD'),
    allowRoomCreation: get('ALLOW_ROOM_CREATION', 'yes').toLowerCase() !== 'no',
    smtp: {
      host: process.env.SMTP_DISABLED === '1' ? '' : get('SMTP_HOST'),
      port: Number(get('SMTP_PORT', '587')),
      secure: get('SMTP_SECURE', 'false').toLowerCase() === 'true',
      user: get('SMTP_USER'),
      pass: get('SMTP_PASS'),
      from: get('MAIL_FROM'),
    },
    appUrl: get('APP_URL'),
    // only used once, to migrate the old single-event setup into a room
    legacy: {
      teamName: get('TEAM_NAME'),
      eventName: get('EVENT_NAME', 'Secret Santa'),
      eventDate: get('EVENT_DATE'),
      eventNote: get('EVENT_NOTE'),
      budget: get('GIFT_BUDGET'),
      timezone: get('TIMEZONE', 'Asia/Kolkata'),
      pickStart: get('PICK_START'),
      signupStart: get('SIGNUP_START'),
      allowedDomains: get('ALLOWED_EMAIL_DOMAINS'),
    },
  };
}
const baseUrl = (req) => {
  const url = cfg().appUrl || process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (!url) return `${req.protocol}://${req.get('host')}`;
  return `${/^https?:\/\//i.test(url) ? '' : 'https://'}${url}`.replace(/\/+$/, '');
};

// ===========================================================================
// Storage: Upstash Redis when configured, otherwise JSON files.
// ===========================================================================
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const redis = REDIS_URL && REDIS_TOKEN ? new Redis({ url: REDIS_URL, token: REDIS_TOKEN, automaticDeserialization: false }) : null;
const RKEY = process.env.REDIS_KEY_PREFIX || 'secret-santa';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const httpError = (status, message) => Object.assign(new Error(message), { status });

let storageChecked = false;
function assertStorage() {
  if (redis || storageChecked) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.accessSync(DATA_DIR, fs.constants.W_OK);
    storageChecked = true;
  } catch {
    throw httpError(500, 'Storage is not set up. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or give the app a writable DATA_DIR.');
  }
}
const validCode = (c) => /^[A-Z2-9]{6}$/.test(String(c || ''));
const roomFile = (code) => path.join(ROOMS_DIR, code + '.json');

function normalizeRoom(r) {
  r.config = Object.assign(
    { teamName: '', eventName: 'Secret Santa', eventDate: '', eventNote: '', budget: '', timezone: 'Asia/Kolkata', joinStart: '', joinEnd: '', pickStart: '', allowedDomains: [], joinMode: 'code' },
    r.config || {}
  );
  if (!r.config.joinStart) r.config.joinStart = dayInTz(new Date(r.createdAt || Date.now()), r.config.timezone);
  if (!r.config.joinEnd && DAY_RE.test(r.config.pickStart)) r.config.joinEnd = shiftDay(r.config.pickStart, -1);
  delete r.config.pickEnd;
  r.participants = r.participants || [];
  r.participants.forEach((p) => {
    delete p.wishlist;
    if (p.lunch === undefined) p.lunch = null;
    if (p.giftReady === undefined) p.giftReady = false;
    if (!p.role) p.role = 'member';
    if (p.inDraw === undefined) p.inDraw = true;
    if (p.hint === undefined) p.hint = '';
  });
  r.invites = r.invites || [];
  r.draw = r.draw || null;
  r.settings = Object.assign({ pickMode: null, revealToAll: false, signupsClosed: false }, r.settings || {});
  r.exclusions = r.exclusions || [];
  r.messages = r.messages || [];
  return r;
}

async function loadRoom(code) {
  assertStorage();
  if (!validCode(code)) return null;
  if (redis) {
    const v = await redis.get(`${RKEY}:room:${code}`);
    return v ? normalizeRoom(typeof v === 'string' ? JSON.parse(v) : v) : null;
  }
  if (!fs.existsSync(roomFile(code))) return null;
  return normalizeRoom(JSON.parse(fs.readFileSync(roomFile(code), 'utf8')));
}

async function saveRoom(room) {
  if (redis) {
    await redis.set(`${RKEY}:room:${room.code}`, JSON.stringify(room));
    await redis.sadd(`${RKEY}:rooms`, room.code);
    return;
  }
  fs.mkdirSync(ROOMS_DIR, { recursive: true });
  const tmp = roomFile(room.code) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(room, null, 2));
  fs.renameSync(tmp, roomFile(room.code));
}

async function listRoomCodes() {
  assertStorage();
  await migrateLegacy();
  if (redis) return (await redis.smembers(`${RKEY}:rooms`)) || [];
  if (!fs.existsSync(ROOMS_DIR)) return [];
  return fs.readdirSync(ROOMS_DIR).filter((f) => /^[A-Z2-9]{6}\.json$/.test(f)).map((f) => f.slice(0, 6));
}

async function deleteRoom(code) {
  if (redis) {
    await redis.del(`${RKEY}:room:${code}`);
    await redis.srem(`${RKEY}:rooms`, code);
    return;
  }
  if (fs.existsSync(roomFile(code))) fs.unlinkSync(roomFile(code));
}

async function backup(room, reason) {
  const at = new Date().toISOString();
  if (redis) {
    const k = `${RKEY}:backups:${room.code}`;
    await redis.lpush(k, JSON.stringify({ at, reason, room }));
    await redis.ltrim(k, 0, 29);
    return;
  }
  const dir = path.join(BACKUP_DIR, room.code);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${at.replace(/[:.]/g, '-').slice(0, 19)}-${reason}.json`), JSON.stringify(room, null, 2));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  files.slice(0, Math.max(0, files.length - 30)).forEach((f) => fs.unlinkSync(path.join(dir, f)));
}

async function newRoomCode() {
  for (let i = 0; i < 50; i++) {
    const code = Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
    if (!(await loadRoom(code))) return code;
  }
  throw httpError(500, 'Could not create a room code. Please try again.');
}

// Locks: Redis SET NX per room across serverless instances; a promise chain locally.
let localChain = Promise.resolve();
async function withLock(name, fn) {
  if (!redis) {
    const run = localChain.then(fn, fn);
    localChain = run.catch(() => {});
    return run;
  }
  const token = crypto.randomUUID();
  const key = `${RKEY}:lock:${name}`;
  for (let i = 0; i < 80; i++) {
    if (await redis.set(key, token, { nx: true, px: 8000 })) {
      try {
        return await fn();
      } finally {
        if ((await redis.get(key)) === token) await redis.del(key);
      }
    }
    await sleep(100);
  }
  throw httpError(503, 'The server is busy. Please try again.');
}

// Read-modify-write a room under its lock. `save()` persists changes.
function txRoom(code, fn) {
  return withLock('room:' + code, async () => {
    const room = await loadRoom(code);
    if (!room) throw httpError(404, 'Room not found. Check the room code.');
    const today = new Date().toISOString().slice(0, 10);
    if (room.lastBackupDay !== today && room.participants.length) {
      await backup(room, 'daily');
      room.lastBackupDay = today;
      await saveRoom(room);
    }
    return fn(room, () => saveRoom(room));
  });
}

// One-time migration of the old single-event data into a room.
let migrated = false;
async function migrateLegacy() {
  if (migrated) return;
  migrated = true;
  let legacy = null;
  if (redis) {
    const v = await redis.get(`${RKEY}:db`);
    if (v) legacy = typeof v === 'string' ? JSON.parse(v) : v;
  } else if (fs.existsSync(LEGACY_DB)) {
    legacy = JSON.parse(fs.readFileSync(LEGACY_DB, 'utf8'));
  }
  if (!legacy) return;
  const L = cfg().legacy;
  const room = normalizeRoom({
    ...legacy,
    code: await newRoomCode(),
    createdAt: legacy.createdAt || new Date().toISOString(),
    config: {
      teamName: L.teamName,
      eventName: L.eventName,
      eventDate: L.eventDate,
      eventNote: L.eventNote,
      budget: L.budget,
      timezone: L.timezone,
      pickStart: L.pickStart,
      joinStart: L.signupStart,
      joinEnd: L.pickStart && DAY_RE.test(L.pickStart) ? shiftDay(L.pickStart, -1) : '',
      allowedDomains: L.allowedDomains.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
      joinMode: 'code',
    },
  });
  delete room.lastBackupDay;
  await saveRoom(room);
  if (redis) await redis.rename(`${RKEY}:db`, `${RKEY}:db-migrated`);
  else fs.renameSync(LEGACY_DB, LEGACY_DB + '.migrated');
  console.log(`Migrated the previous event into room ${room.code}. Open /platform to manage it.`);
}

// ===========================================================================
// Dates: "2026-12-04" means midnight in the room's timezone
// ===========================================================================
function tzOffsetMs(date, tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date);
  const g = (t) => Number(parts.find((p) => p.type === t).value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - date.getTime();
}
function parseDay(s, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return null;
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  try {
    return new Date(guess - tzOffsetMs(new Date(guess), tz));
  } catch {
    return new Date(guess);
  }
}
const validTz = (tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
// 'YYYY-MM-DD' for a moment, as seen in a timezone
function dayInTz(date, tz) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}
function shiftDay(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const fmtDay = (s, tz) => {
  const d = parseDay(s, tz);
  return d ? d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: tz }) : s;
};

function pickState(room) {
  const c = room.config;
  const mode = room.settings.pickMode || 'auto';
  const start = parseDay(c.pickStart, c.timezone);
  const end = parseDay(c.eventDate, c.timezone); // picking closes as exchange day begins
  const now = Date.now();
  let state;
  if (mode === 'open') state = 'open';
  else if (mode === 'closed') state = 'closed';
  else if (!start || now < start.getTime()) state = 'not-started';
  else if (end && now >= end.getTime()) state = 'ended';
  else state = 'open';
  return { mode, state, open: state === 'open', start: start ? start.toISOString() : null, end: end ? end.toISOString() : null };
}

// Joining: open from joinStart to the end of joinEnd. Always closed once picking opens,
// or when the organiser closes it early.
function signupWindow(room) {
  const c = room.config;
  const ps = pickState(room);
  const start = parseDay(c.joinStart, c.timezone) || new Date(room.createdAt);
  const endDay = parseDay(c.joinEnd, c.timezone);
  const closes = endDay ? new Date(endDay.getTime() + DAY_MS) : ps.start ? new Date(ps.start) : null;
  const now = Date.now();
  let state = 'open';
  if (room.settings.signupsClosed || ps.state === 'open' || ps.state === 'ended') state = 'closed';
  else if (now < start.getTime()) state = 'not-started';
  else if (closes && now >= closes.getTime()) state = 'closed';
  return { start, closes, state };
}

// ===========================================================================
// Helpers
// ===========================================================================
function hashSecret(secret, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(secret, salt, 32).toString('hex') };
}
function checkSecret(secret, p) {
  const { hash } = hashSecret(secret, p.pinSalt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(p.pinHash, 'hex'));
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
const tempPassword = () => crypto.randomBytes(6).toString('base64url').slice(0, 8);
const normEmail = (e) => String(e || '').trim().toLowerCase();
const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const validPassword = (pw) => typeof pw === 'string' && pw.length >= 6 && pw.length <= 64;
const normCode = (c) => String(c || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

function emailError(room, email) {
  if (!EMAIL_RE.test(email)) return 'Please enter a valid email.';
  const d = room.config.allowedDomains;
  if (d.length && !d.includes(email.split('@')[1])) return `This room only accepts ${d.map((x) => '@' + x).join(' or ')} emails.`;
  return null;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newMember({ name, email, password, lunch, role = 'member', inDraw = true }) {
  const { salt, hash } = hashSecret(password);
  return { id: crypto.randomUUID(), name, email, lunch: lunch || null, giftReady: false, pinSalt: salt, pinHash: hash, signedUpAt: new Date().toISOString(), pickedAt: null, role, inDraw };
}

// Validates and normalises room details from a form.
function readRoomConfig(body, base = {}) {
  const c = { ...base };
  const set = (k, v) => (c[k] = v);
  if ('teamName' in body) set('teamName', clean(body.teamName, 80));
  if ('eventName' in body) set('eventName', clean(body.eventName, 80) || 'Secret Santa');
  if ('eventNote' in body) set('eventNote', clean(body.eventNote, 120));
  if ('budget' in body) set('budget', clean(body.budget, 40));
  for (const k of ['joinStart', 'joinEnd', 'pickStart', 'eventDate']) if (k in body) set(k, String(body[k] || '').trim());
  delete c.pickEnd;
  if ('timezone' in body) set('timezone', String(body.timezone || '').trim() || 'Asia/Kolkata');
  if ('allowedDomains' in body) {
    set('allowedDomains', String(body.allowedDomains || '').split(/[,\s]+/).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)).slice(0, 5));
  }
  if ('joinMode' in body) set('joinMode', body.joinMode === 'invite' ? 'invite' : 'code');

  // safe defaults for optional fields the caller left out
  if (!Array.isArray(c.allowedDomains)) c.allowedDomains = [];
  if (c.joinMode !== 'invite') c.joinMode = 'code';
  if (!c.timezone) c.timezone = 'Asia/Kolkata';
  if (!c.eventName) c.eventName = 'Secret Santa';
  for (const k of ['eventNote', 'budget']) if (typeof c[k] !== 'string') c[k] = '';

  if (!c.teamName) throw httpError(400, 'Please enter your team name.');
  for (const [k, label] of [['joinStart', 'date joining opens'], ['joinEnd', 'date joining closes'], ['pickStart', 'date picking opens'], ['eventDate', 'exchange day']]) {
    if (!DAY_RE.test(c[k] || '')) throw httpError(400, `Please choose the ${label}.`);
  }
  if (c.joinStart > c.joinEnd) throw httpError(400, 'Joining must open on or before the day it closes.');
  if (c.joinEnd >= c.pickStart) throw httpError(400, 'Joining must close before picking opens (the draw is fixed once people start picking).');
  if (c.pickStart >= c.eventDate) throw httpError(400, 'Picking must open before the exchange day.');
  if (!validTz(c.timezone)) throw httpError(400, 'Unknown timezone.');
  return c;
}

// ---------- draw (only members with inDraw) ----------
const drawn = (room) => room.participants.filter((p) => p.inDraw);
const isExcluded = (room, a, b) => room.exclusions.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

function makeDraw(room) {
  const ids = drawn(room).map((p) => p.id);
  for (let attempt = 0; attempt < 5000; attempt++) {
    const order = shuffle(ids);
    if (order.every((id, i) => !isExcluded(room, id, order[(i + 1) % order.length]))) {
      const assignments = {};
      order.forEach((id, i) => (assignments[id] = order[(i + 1) % order.length]));
      return { createdAt: new Date().toISOString(), assignments };
    }
  }
  return null;
}
function drawIsCurrent(room) {
  if (!room.draw) return false;
  const ids = new Set(drawn(room).map((p) => p.id));
  const keys = Object.keys(room.draw.assignments);
  return keys.length === ids.size && keys.every((k) => ids.has(k) && ids.has(room.draw.assignments[k]));
}
function ensureDraw(room) {
  if (drawIsCurrent(room)) return null;
  const list = drawn(room);
  if (list.length < 3) return 'We need at least 3 people in the draw before names can be picked.';
  if (list.some((p) => p.pickedAt)) return 'The participant list changed after picking started. Please contact the organiser.';
  const d = makeDraw(room);
  if (!d) return 'The organiser’s pairing rules make a draw impossible. Please contact the organiser.';
  room.draw = d;
  room.messages = [];
  return null;
}
function insertIntoDraw(room, np) {
  const a = room.draw.assignments;
  for (const x of shuffle(drawn(room).filter((p) => p.id !== np.id && !p.pickedAt))) {
    const y = a[x.id];
    if (!isExcluded(room, x.id, np.id) && !isExcluded(room, np.id, y)) {
      a[x.id] = np.id;
      a[np.id] = y;
      return true;
    }
  }
  return false;
}
const anyPicked = (room) => room.participants.some((p) => p.pickedAt);

// ---------- password-guessing throttle (best effort, per instance) ----------
const failures = new Map();
const isLocked = (key) => {
  const f = failures.get(key);
  return f && f.until > Date.now();
};
function recordFailure(key, max = 5, lockMs = 10 * 60 * 1000) {
  const f = failures.get(key) || { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= max) {
    f.until = Date.now() + lockMs;
    f.count = 0;
  }
  failures.set(key, f);
}
const clearFailures = (key) => failures.delete(key);

// ---------- email (optional) ----------
async function sendMail(to, { subject, text, html }) {
  const c = cfg();
  if (!c.smtp.host) return false;
  const t = nodemailer.createTransport({ host: c.smtp.host, port: c.smtp.port, secure: c.smtp.secure, auth: c.smtp.user ? { user: c.smtp.user, pass: c.smtp.pass } : undefined });
  await t.sendMail({ from: c.smtp.from || c.smtp.user, to, subject, text, html });
  return true;
}
const emailEnabled = () => Boolean(cfg().smtp.host);

// Resend's HTTP API sends up to 100 emails per call (the free plan allows ~2 calls/second),
// so big invite lists finish well inside serverless time limits. Other SMTP providers are sent
// one by one through a pooled, rate-limited connection.
const resendKey = (c) => process.env.RESEND_API_KEY || (/resend\.com$/i.test(c.smtp.host) ? c.smtp.pass : '');
async function sendBatch(list) {
  list = list.slice();
  const c = cfg();
  if (!c.smtp.host || !list.length) return { sent: 0, failed: list.map((m) => m.to) };
  const from = c.smtp.from || c.smtp.user;
  const key = resendKey(c);
  let sent = 0;
  const failed = [];
  const viaSmtp = []; // API unreachable (e.g. a network that intercepts HTTPS): fall back to SMTP
  if (key) {
    for (let i = 0; i < list.length; i += 100) {
      const chunk = list.slice(i, i + 100);
      try {
        const r = await fetch('https://api.resend.com/emails/batch', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(chunk.map((m) => ({ from, to: [m.to], subject: m.subject, html: m.html, text: m.text }))),
        });
        if (r.ok) sent += chunk.length;
        else {
          console.error('Resend batch failed:', r.status, (await r.text()).slice(0, 300));
          failed.push(...chunk.map((m) => m.to));
        }
      } catch (e) {
        console.error('Resend API unreachable, falling back to SMTP:', (e.cause && e.cause.code) || e.message);
        viaSmtp.push(...chunk);
      }
      if (i + 100 < list.length) await sleep(600);
    }
    if (!viaSmtp.length) return { sent, failed };
    list = viaSmtp;
  }
  const t = nodemailer.createTransport({ host: c.smtp.host, port: c.smtp.port, secure: c.smtp.secure, auth: c.smtp.user ? { user: c.smtp.user, pass: c.smtp.pass } : undefined, pool: true, maxConnections: 2, rateDelta: 1000, rateLimit: 2 });
  for (const m of list) {
    try {
      await t.sendMail({ from, to: m.to, subject: m.subject, text: m.text, html: m.html });
      sent++;
    } catch {
      failed.push(m.to);
    }
  }
  t.close();
  return { sent, failed };
}

// Anti-abuse: every room has a daily and a lifetime cap on emails it can trigger.
const EMAIL_DAILY_CAP = Number(process.env.EMAIL_DAILY_CAP) || 150;
const EMAIL_TOTAL_CAP = Number(process.env.EMAIL_TOTAL_CAP) || 500;
function reserveEmails(room, n) {
  const today = new Date().toISOString().slice(0, 10);
  const q = (room.emailQuota = room.emailQuota || { day: today, today: 0, total: 0 });
  if (q.day !== today) Object.assign(q, { day: today, today: 0 });
  if (q.total + n > EMAIL_TOTAL_CAP) throw httpError(429, `This room has reached its email limit (${EMAIL_TOTAL_CAP} emails). Use Copy link for the rest.`);
  if (q.today + n > EMAIL_DAILY_CAP) throw httpError(429, `That would go over today's email limit for this room (${EMAIL_DAILY_CAP - q.today} left today). Send fewer, or try again tomorrow.`);
  q.today += n;
  q.total += n;
}

// ===========================================================================
// App
// ===========================================================================
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '50kb' }));
const sessionSecret = process.env.SESSION_SECRET || crypto.createHash('sha256').update('secret-santa:' + (process.env.ADMIN_PASSWORD || 'local')).digest('hex');
app.use(cookieSession({ name: 'ss', keys: [sessionSecret], maxAge: 12 * 60 * 60 * 1000, httpOnly: true, sameSite: 'lax', secure: false }));
app.use((req, res, next) => {
  if (req.secure && req.sessionOptions) req.sessionOptions.secure = true;
  next();
});

// Page routes (hosts that serve /public directly can map these themselves).
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get('/admin/reveal', (req, res) => res.sendFile(path.join(__dirname, 'public', 'reveal.html')));
app.get('/platform', (req, res) => res.sendFile(path.join(__dirname, 'public', 'platform.html')));
app.use(express.static(path.join(__dirname, 'public')));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function publicStatus(room) {
  const c = room.config;
  const w = signupWindow(room);
  const list = drawn(room);
  return {
    code: room.code,
    teamName: c.teamName,
    eventName: c.eventName,
    eventDate: c.eventDate,
    eventNote: c.eventNote,
    budget: c.budget,
    timezone: c.timezone,
    allowedDomains: c.allowedDomains,
    joinMode: c.joinMode,
    signupState: w.state,
    joinStart: c.joinStart,
    joinEnd: c.joinEnd,
    pickStartDay: c.pickStart,
    signupStart: w.start.toISOString(),
    signupCloses: w.closes ? w.closes.toISOString() : null,
    pick: pickState(room),
    revealToAll: room.settings.revealToAll,
    participantCount: list.length,
    pickedCount: list.filter((p) => p.pickedAt).length,
  };
}

app.get('/api/platform-info', (req, res) => res.json({ allowRoomCreation: cfg().allowRoomCreation, emailEnabled: emailEnabled() }));

// ===========================================================================
// Rooms: create, look up, join, sign in
// ===========================================================================
app.post(
  '/api/rooms',
  wrap(async (req, res) => {
    if (!cfg().allowRoomCreation) throw httpError(403, 'Creating new rooms is switched off.');
    const lockKey = 'create:' + req.ip;
    if (isLocked(lockKey)) throw httpError(429, 'Too many rooms created. Try again later.');
    recordFailure(lockKey, 10, 60 * 60 * 1000); // max 10 rooms per hour per IP

    const b = req.body || {};
    const name = clean(b.name, 60);
    const email = normEmail(b.email).slice(0, 120);
    if (name.length < 2) throw httpError(400, 'Please enter your full name.');
    if (!EMAIL_RE.test(email)) throw httpError(400, 'Please enter a valid email.');
    if (!validPassword(b.password)) throw httpError(400, 'Password must be at least 6 characters.');
    if (b.password !== b.confirm) throw httpError(400, 'Passwords do not match.');
    const inDraw = b.inDraw !== false;
    if (inDraw && !LUNCH[b.lunch]) throw httpError(400, 'Please choose your lunch preference.');
    const config = readRoomConfig(b);
    if (config.allowedDomains.length && !config.allowedDomains.includes(email.split('@')[1])) throw httpError(400, 'Your own email must match the allowed email domain.');

    const room = normalizeRoom({ code: await newRoomCode(), createdAt: new Date().toISOString(), config });
    const me = newMember({ name, email, password: b.password, lunch: inDraw ? b.lunch : b.lunch || null, role: 'organiser', inDraw });
    room.participants.push(me);
    await saveRoom(room);
    req.session.room = room.code;
    req.session.uid = me.id;
    res.json({ ok: true, code: room.code, link: `${baseUrl(req)}/?room=${room.code}` });
  })
);

app.get(
  '/api/rooms/:code',
  wrap(async (req, res) => {
    const code = normCode(req.params.code);
    const lockKey = 'lookup:' + req.ip;
    if (isLocked(lockKey)) throw httpError(429, 'Too many attempts. Try again in a few minutes.');
    const room = await loadRoom(code);
    if (!room) {
      recordFailure(lockKey, 20, 5 * 60 * 1000);
      throw httpError(404, 'No room with that code. Check it with your organiser.');
    }
    const status = publicStatus(room);
    const inv = req.query.invite ? room.invites.find((i) => i.token === req.query.invite) : null;
    const organiser = room.participants.find((p) => p.role === 'organiser');
    res.json({ ...status, organiserName: organiser ? organiser.name : null, invite: inv ? { email: inv.email, accepted: Boolean(inv.acceptedAt) } : null });
  })
);

app.post(
  '/api/rooms/:code/signup',
  wrap(async (req, res) => {
    const code = normCode(req.params.code);
    await txRoom(code, async (room, save) => {
      const w = signupWindow(room);
      if (w.state === 'not-started') throw httpError(403, `Joining opens on ${fmtDay(room.config.joinStart, room.config.timezone)}.`);
      if (w.state === 'closed') throw httpError(403, 'Sign-ups for this room are closed. Please contact the organiser.');
      const b = req.body || {};
      if (b.available !== 'yes' && b.available !== 'no') throw httpError(400, 'Let us know if you are available on the day.');
      if (b.available === 'no') return res.json({ ok: true, stored: false, message: "No problem, we've noted you can't make it, so you won't be in the draw. Maybe next year!" });

      const name = clean(b.name, 60);
      const email = normEmail(b.email).slice(0, 120);
      const invite = b.invite ? room.invites.find((i) => i.token === b.invite) : null;
      if (room.config.joinMode === 'invite') {
        if (!invite) throw httpError(403, 'This room is invite-only. Use the link from your invitation email.');
        if (invite.email !== email) throw httpError(403, `This invite is for ${invite.email}.`);
      }
      if (name.length < 2) throw httpError(400, 'Please enter your full name.');
      const ee = emailError(room, email);
      if (ee) throw httpError(400, ee);
      if (!LUNCH[b.lunch]) throw httpError(400, 'Please choose your lunch preference.');
      if (!validPassword(b.password)) throw httpError(400, 'Password must be at least 6 characters.');
      if (b.password !== b.confirm) throw httpError(400, 'Passwords do not match.');
      if (room.participants.some((p) => p.email === email)) throw httpError(409, 'This email has already joined this room. Please sign in instead.');

      const me = newMember({ name, email, password: b.password, lunch: b.lunch });
      room.participants.push(me);
      const inv = invite || room.invites.find((i) => i.email === email);
      if (inv) inv.acceptedAt = new Date().toISOString();
      await save();
      req.session.room = room.code;
      req.session.uid = me.id;

      sendMail(email, mailTpl.joined({ room, name, link: `${baseUrl(req)}/?room=${room.code}`, fmtDay })).catch((e) => console.error('Sign-up email failed:', e.message));
      res.json({ ok: true, stored: true, emailed: emailEnabled(), message: `You're in, ${name}! 🎉` });
    });
  })
);

app.post(
  '/api/rooms/:code/login',
  wrap(async (req, res) => {
    const code = normCode(req.params.code);
    const email = normEmail(req.body.email);
    const lockKey = `login:${code}:${email}`;
    if (isLocked(lockKey)) throw httpError(429, 'Too many wrong attempts. Try again in 10 minutes.');
    const room = await loadRoom(code);
    if (!room) throw httpError(404, 'No room with that code.');
    const me = room.participants.find((p) => p.email === email);
    if (!me || !validPassword(req.body.password) || !checkSecret(req.body.password, me)) {
      recordFailure(lockKey);
      throw httpError(401, 'Email or password is incorrect.');
    }
    clearFailures(lockKey);
    req.session.room = room.code;
    req.session.uid = me.id;
    res.json({ ok: true, organiser: me.role === 'organiser' });
  })
);

app.post('/api/logout', (req, res) => {
  if (req.session) {
    req.session.uid = null;
    if (!req.session.platform) req.session.room = null;
  }
  res.json({ ok: true });
});

// ===========================================================================
// Signed-in member
// ===========================================================================
const sessionRoom = (req) => (req.session && validCode(req.session.room) ? req.session.room : null);
const memberOf = (req, room) => (req.session && req.session.uid ? room.participants.find((p) => p.id === req.session.uid) : null);

function thread(room, giverId, receiverId, myRole) {
  return room.messages.filter((m) => m.giverId === giverId && m.receiverId === receiverId).map((m) => ({ mine: m.from === myRole, text: m.text, at: m.at }));
}

function myView(room, me) {
  const w = signupWindow(room);
  const current = drawIsCurrent(room);
  const byId = Object.fromEntries(room.participants.map((p) => [p.id, p]));
  const recipient = me.inDraw && me.pickedAt && current && byId[room.draw.assignments[me.id]] ? { name: byId[room.draw.assignments[me.id]].name } : null;
  let santa = null;
  if (current && me.inDraw) {
    const sid = Object.keys(room.draw.assignments).find((k) => room.draw.assignments[k] === me.id);
    santa = sid ? byId[sid] : null;
  }
  return {
    name: me.name,
    email: me.email,
    lunch: me.lunch,
    giftReady: me.giftReady,
    hint: me.hint,
    hintLocked: Boolean(room.settings.revealToAll),
    signedUpAt: me.signedUpAt,
    pickedAt: me.pickedAt,
    organiser: me.role === 'organiser',
    inDraw: me.inDraw,
    recipient,
    pick: pickState(room),
    canWithdraw: w.state === 'open' && !me.pickedAt && me.role !== 'organiser',
    revealToAll: room.settings.revealToAll,
    mySanta: room.settings.revealToAll && santa ? santa.name : null,
    chat: {
      giftee: recipient ? thread(room, me.id, room.draw.assignments[me.id], 'santa') : null,
      santa: santa && santa.pickedAt ? thread(room, santa.id, me.id, 'giftee') : null,
    },
  };
}

// Current room status + member (or nulls). Never throws for a missing session.
app.get(
  '/api/session',
  wrap(async (req, res) => {
    const code = sessionRoom(req);
    const room = code ? await loadRoom(code) : null;
    if (!room) return res.json({ room: null, me: null });
    const me = memberOf(req, room);
    res.json({ room: publicStatus(room), me: me ? myView(room, me) : null, platform: Boolean(req.session.platform) });
  })
);

const asMember = (fn) =>
  wrap(async (req, res) => {
    const code = sessionRoom(req);
    if (!code) throw httpError(401, 'Please sign in.');
    await txRoom(code, async (room, save) => {
      const me = memberOf(req, room);
      if (!me) throw httpError(401, 'Please sign in.');
      return fn(req, res, room, save, me);
    });
  });

app.put(
  '/api/me/lunch',
  asMember(async (req, res, room, save, me) => {
    if (!LUNCH[req.body.lunch]) throw httpError(400, 'Invalid lunch preference.');
    me.lunch = req.body.lunch;
    await save();
    res.json({ ok: true, me: myView(room, me) });
  })
);

app.put(
  '/api/me/gift-ready',
  asMember(async (req, res, room, save, me) => {
    if (!me.pickedAt) throw httpError(400, 'Pick your name first.');
    me.giftReady = Boolean(req.body.ready);
    await save();
    res.json({ ok: true, me: myView(room, me) });
  })
);

app.put(
  '/api/me/hint',
  asMember(async (req, res, room, save, me) => {
    if (!me.pickedAt) throw httpError(400, 'Pick your name first.');
    if (room.settings.revealToAll) throw httpError(403, 'The reveal is over, so clues are locked.');
    me.hint = clean(req.body.hint, 200);
    await save();
    res.json({ ok: true, me: myView(room, me) });
  })
);

app.post(
  '/api/me/withdraw',
  asMember(async (req, res, room, save, me) => {
    if (!myView(room, me).canWithdraw) throw httpError(403, 'You can only withdraw while sign-ups are open. Please contact the organiser.');
    room.participants = room.participants.filter((p) => p.id !== me.id);
    room.exclusions = room.exclusions.filter(([a, b]) => a !== me.id && b !== me.id);
    if (!anyPicked(room)) room.draw = null;
    await save();
    req.session.uid = null;
    res.json({ ok: true });
  })
);

app.post(
  '/api/me/pick',
  asMember(async (req, res, room, save, me) => {
    if (!me.inDraw) throw httpError(400, "You're organising this room but not taking part in the draw.");
    const ps = pickState(room);
    if (!ps.open) throw httpError(403, ps.state === 'ended' ? 'Picking has closed. Please contact the organiser.' : 'Picking is not open yet. Hang tight!');
    const err = ensureDraw(room);
    if (err) throw httpError(409, err);
    const alreadyPicked = Boolean(me.pickedAt);
    if (!alreadyPicked) me.pickedAt = new Date().toISOString();
    await save();
    res.json({ alreadyPicked, me: myView(room, me) });
  })
);

app.post(
  '/api/me/messages',
  asMember(async (req, res, room, save, me) => {
    const text = clean(req.body.text, 400);
    if (!text) throw httpError(400, 'Type a message first.');
    if (!drawIsCurrent(room)) throw httpError(409, 'Messaging opens once names are picked.');
    let giverId, receiverId, from;
    if (req.body.thread === 'giftee') {
      if (!me.pickedAt) throw httpError(400, 'Pick your name first.');
      giverId = me.id;
      receiverId = room.draw.assignments[me.id];
      from = 'santa';
    } else if (req.body.thread === 'santa') {
      giverId = Object.keys(room.draw.assignments).find((k) => room.draw.assignments[k] === me.id);
      const santa = room.participants.find((p) => p.id === giverId);
      if (!santa || !santa.pickedAt) throw httpError(400, "Your Secret Santa hasn't picked yet.");
      receiverId = me.id;
      from = 'giftee';
    } else {
      throw httpError(400, 'Unknown conversation.');
    }
    if (room.messages.filter((m) => m.giverId === giverId && m.receiverId === receiverId).length >= 100) throw httpError(429, 'This conversation has reached its message limit.');
    room.messages.push({ id: crypto.randomUUID(), giverId, receiverId, from, text, at: new Date().toISOString() });
    await save();
    res.json({ ok: true, me: myView(room, me) });
  })
);

// ===========================================================================
// Organiser console (organisers of the session's room, or the platform owner)
// ===========================================================================
const isOrganiser = (req, room) => {
  if (req.session && req.session.platform) return true;
  const me = memberOf(req, room);
  return Boolean(me && me.role === 'organiser');
};
const asOrganiser = (fn) =>
  wrap(async (req, res) => {
    const code = sessionRoom(req);
    if (!code) throw httpError(401, 'Please sign in to your room as an organiser.');
    await txRoom(code, async (room, save) => {
      if (!isOrganiser(req, room)) throw httpError(403, 'Only the room organiser can do that.');
      return fn(req, res, room, save);
    });
  });

function adminRows(room) {
  const byId = Object.fromEntries(room.participants.map((p) => [p.id, p]));
  const current = drawIsCurrent(room);
  return room.participants.map((p) => {
    const r = current && p.inDraw ? byId[room.draw.assignments[p.id]] : null;
    return { id: p.id, name: p.name, email: p.email, lunch: p.lunch, giftReady: p.giftReady, hint: p.hint, signedUpAt: p.signedUpAt, pickedAt: p.pickedAt, role: p.role, inDraw: p.inDraw, giftsTo: r ? r.name : null, giftsToEmail: r ? r.email : null };
  });
}
const inviteLink = (req, room, inv) => `${baseUrl(req)}/?room=${room.code}&invite=${inv.token}`;

app.get(
  '/api/admin/data',
  asOrganiser(async (req, res, room) => {
    const byId = Object.fromEntries(room.participants.map((p) => [p.id, p]));
    const me = memberOf(req, room);
    res.json({
      status: publicStatus(room),
      config: room.config,
      settings: room.settings,
      smtpEnabled: emailEnabled(),
      storage: redis ? 'redis' : 'file',
      joinLink: `${baseUrl(req)}/?room=${room.code}`,
      me: me ? { id: me.id, name: me.name, email: me.email } : { id: null, name: 'Platform owner', email: '' },
      platform: Boolean(req.session.platform),
      drawCreatedAt: drawIsCurrent(room) ? room.draw.createdAt : null,
      rows: adminRows(room),
      invites: room.invites.map((i) => ({ email: i.email, createdAt: i.createdAt, sentAt: i.sentAt, acceptedAt: i.acceptedAt, link: inviteLink(req, room, i) })),
      exclusions: room.exclusions.filter(([a, b]) => byId[a] && byId[b]).map(([a, b]) => ({ a, b, aName: byId[a].name, bName: byId[b].name })),
    });
  })
);

app.put(
  '/api/admin/room',
  asOrganiser(async (req, res, room, save) => {
    room.config = readRoomConfig(req.body || {}, room.config);
    await save();
    res.json({ ok: true });
  })
);

app.put(
  '/api/admin/settings',
  asOrganiser(async (req, res, room, save) => {
    if ('pickMode' in req.body) {
      const m = req.body.pickMode;
      if (!['auto', 'open', 'closed'].includes(m)) throw httpError(400, 'Invalid picking mode.');
      room.settings.pickMode = m === 'auto' ? null : m;
    }
    if ('revealToAll' in req.body) room.settings.revealToAll = Boolean(req.body.revealToAll);
    if ('signupsClosed' in req.body) room.settings.signupsClosed = Boolean(req.body.signupsClosed);
    await save();
    res.json({ ok: true });
  })
);

// ---------- invites ----------
app.post(
  '/api/admin/invites',
  asOrganiser(async (req, res, room, save) => {
    const emails = [...new Set(String(req.body.emails || '').split(/[\s,;]+/).map(normEmail).filter(Boolean))];
    if (!emails.length) throw httpError(400, 'Enter at least one email address.');
    if (emails.length > 200) throw httpError(400, 'Up to 200 invites at a time.');
    const added = [];
    const skipped = [];
    for (const email of emails) {
      const err = emailError(room, email);
      if (err) {
        skipped.push({ email, reason: err });
        continue;
      }
      if (room.participants.some((p) => p.email === email)) {
        skipped.push({ email, reason: 'Already joined' });
        continue;
      }
      let inv = room.invites.find((i) => i.email === email);
      if (!inv) {
        inv = { email, token: crypto.randomBytes(16).toString('base64url'), createdAt: new Date().toISOString(), sentAt: null, acceptedAt: null };
        room.invites.push(inv);
      }
      added.push(inv);
    }
    let sent = 0;
    let failed = [];
    if (emailEnabled() && added.length) {
      reserveEmails(room, added.length);
      const me = memberOf(req, room);
      const result = await sendBatch(added.map((inv) => ({ to: inv.email, ...mailTpl.invite({ room, organiserName: me ? me.name : null, link: inviteLink(req, room, inv), fmtDay }) })));
      sent = result.sent;
      failed = result.failed;
      const now = new Date().toISOString();
      added.filter((inv) => !failed.includes(inv.email)).forEach((inv) => (inv.sentAt = now));
    }
    await save();
    res.json({ ok: true, added: added.length, sent, failed, skipped, emailEnabled: emailEnabled(), links: added.map((i) => ({ email: i.email, link: inviteLink(req, room, i) })) });
  })
);

app.delete(
  '/api/admin/invites',
  asOrganiser(async (req, res, room, save) => {
    const email = normEmail(req.body.email);
    room.invites = room.invites.filter((i) => i.email !== email);
    await save();
    res.json({ ok: true });
  })
);

// ---------- members ----------
app.post(
  '/api/admin/participants',
  asOrganiser(async (req, res, room, save) => {
    const name = clean(req.body.name, 60);
    const email = normEmail(req.body.email).slice(0, 120);
    if (name.length < 2) throw httpError(400, 'Enter their full name.');
    const ee = emailError(room, email);
    if (ee) throw httpError(400, ee);
    if (room.participants.some((p) => p.email === email)) throw httpError(409, 'That email has already joined.');
    const password = tempPassword();
    const np = newMember({ name, email, password, lunch: LUNCH[req.body.lunch] ? req.body.lunch : null });
    np.addedByAdmin = true;
    const hadDraw = drawIsCurrent(room);
    const picked = anyPicked(room);
    await backup(room, 'add-participant');
    room.participants.push(np);
    let note = 'They can sign in and pick when picking is open.';
    if (hadDraw) {
      if (!insertIntoDraw(room, np)) throw httpError(409, 'Everyone has already picked, so there is no one to swap with. Reset the draw to include this person.');
      note = 'They were slotted into the existing draw without changing anyone who already picked.';
    } else if (picked) {
      throw httpError(409, 'The draw is out of sync. Reset the draw first.');
    } else {
      room.draw = null;
    }
    const inv = room.invites.find((i) => i.email === email);
    if (inv) inv.acceptedAt = new Date().toISOString();
    await save();
    res.json({ ok: true, password, note, code: room.code });
  })
);

app.delete(
  '/api/admin/participants/:id',
  asOrganiser(async (req, res, room, save) => {
    const p = room.participants.find((x) => x.id === req.params.id);
    if (!p) throw httpError(404, 'Participant not found.');
    if (p.inDraw && anyPicked(room)) throw httpError(409, 'Picking has already started. Reset the draw first to remove people.');
    if (p.role === 'organiser' && room.participants.filter((x) => x.role === 'organiser').length === 1) throw httpError(409, 'A room needs at least one organiser. Make someone else organiser first.');
    await backup(room, 'remove-participant');
    room.participants = room.participants.filter((x) => x.id !== p.id);
    room.exclusions = room.exclusions.filter(([a, b]) => a !== p.id && b !== p.id);
    if (p.inDraw) room.draw = null;
    await save();
    res.json({ ok: true });
  })
);

app.put(
  '/api/admin/participants/:id/role',
  asOrganiser(async (req, res, room, save) => {
    const p = room.participants.find((x) => x.id === req.params.id);
    if (!p) throw httpError(404, 'Participant not found.');
    const role = req.body.role === 'organiser' ? 'organiser' : 'member';
    if (role === 'member' && p.role === 'organiser' && room.participants.filter((x) => x.role === 'organiser').length === 1) throw httpError(409, 'A room needs at least one organiser.');
    p.role = role;
    await save();
    res.json({ ok: true });
  })
);

app.put(
  '/api/admin/participants/:id/draw',
  asOrganiser(async (req, res, room, save) => {
    const p = room.participants.find((x) => x.id === req.params.id);
    if (!p) throw httpError(404, 'Participant not found.');
    if (anyPicked(room)) throw httpError(409, 'Picking has started. Reset the draw first.');
    p.inDraw = Boolean(req.body.inDraw);
    if (p.inDraw && !p.lunch) p.lunch = null;
    room.draw = null;
    await save();
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/participants/:id/reset-pin',
  asOrganiser(async (req, res, room, save) => {
    const p = room.participants.find((x) => x.id === req.params.id);
    if (!p) throw httpError(404, 'Participant not found.');
    const pin = tempPassword();
    const { salt, hash } = hashSecret(pin);
    p.pinSalt = salt;
    p.pinHash = hash;
    await save();
    clearFailures(`login:${room.code}:${p.email}`);
    res.json({ ok: true, pin });
  })
);

app.post(
  '/api/admin/exclusions',
  asOrganiser(async (req, res, room, save) => {
    const { a, b } = req.body;
    const ids = new Set(drawn(room).map((p) => p.id));
    if (!ids.has(a) || !ids.has(b) || a === b) throw httpError(400, 'Choose two different people in the draw.');
    if (anyPicked(room)) throw httpError(409, 'Picking has started. Reset the draw before changing pairing rules.');
    if (isExcluded(room, a, b)) throw httpError(409, 'That rule already exists.');
    room.exclusions.push([a, b]);
    if (drawn(room).length >= 3 && !makeDraw(room)) throw httpError(409, 'With this rule no valid draw is possible. Try removing another rule.');
    room.draw = null;
    await save();
    res.json({ ok: true });
  })
);

app.delete(
  '/api/admin/exclusions',
  asOrganiser(async (req, res, room, save) => {
    const { a, b } = req.body;
    if (anyPicked(room)) throw httpError(409, 'Picking has started. Reset the draw before changing pairing rules.');
    room.exclusions = room.exclusions.filter(([x, y]) => !((x === a && y === b) || (x === b && y === a)));
    room.draw = null;
    await save();
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/draw/reset',
  asOrganiser(async (req, res, room, save) => {
    await backup(room, 'reset-draw');
    room.draw = null;
    room.messages = [];
    room.participants.forEach((p) => {
      p.pickedAt = null;
      p.giftReady = false;
      p.hint = '';
    });
    await save();
    res.json({ ok: true });
  })
);

app.get(
  '/api/admin/reveal',
  asOrganiser(async (req, res, room) => {
    if (!drawIsCurrent(room)) throw httpError(409, 'There is no draw yet. It is created when the first person picks.');
    const byId = Object.fromEntries(room.participants.map((p) => [p.id, p]));
    const a = room.draw.assignments;
    const keys = Object.keys(a);
    const start = req.query.random === '1' ? shuffle(keys)[0] : keys[0];
    const order = [];
    const seen = new Set();
    for (let cur = start; !seen.has(cur); cur = a[cur]) {
      seen.add(cur);
      order.push({ giver: byId[cur].name, receiver: byId[a[cur]].name, hint: byId[cur].hint || '', picked: Boolean(byId[cur].pickedAt) });
    }
    res.json({ eventName: room.config.eventName, teamName: room.config.teamName, order });
  })
);

app.post(
  '/api/admin/remind',
  asOrganiser(async (req, res, room, save) => {
    if (!emailEnabled()) throw httpError(400, 'Email is not set up on this server. Use Copy emails instead.');
    const filters = { all: () => true, unpicked: (p) => p.inDraw && !p.pickedAt, giftNotReady: (p) => p.pickedAt && !p.giftReady, noHint: (p) => p.pickedAt && !p.hint };
    const target = req.body.target;
    if (!filters[target]) throw httpError(400, 'Unknown reminder type.');

    const people = room.participants.filter(filters[target]);
    if (!people.length) return res.json({ ok: true, sent: 0, failed: [] });
    reserveEmails(room, people.length);
    await save();
    const { sent, failed } = await sendBatch(people.map((p) => ({ to: p.email, ...mailTpl.reminder({ room, name: p.name, kind: target, link: `${baseUrl(req)}/?room=${room.code}`, fmtDay }) })));
    res.json({ ok: true, sent, failed });
  })
);

app.get(
  '/api/admin/export',
  asOrganiser(async (req, res, room) => {
    const c = room.config;
    const rows = adminRows(room);
    const d = (iso) => (iso ? new Date(iso) : null);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Secret Santa';
    wb.created = new Date();
    const styleHeader = (ws) => {
      const h = ws.getRow(1);
      h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3A0D1F' } };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
    };
    const dt = { numFmt: 'dd-mmm-yyyy hh:mm' };
    const ps = wb.addWorksheet('Participants');
    ps.columns = [
      { header: '#', key: 'n', width: 5 },
      { header: 'Name', key: 'name', width: 26 },
      { header: 'Email', key: 'email', width: 34 },
      { header: 'Role', key: 'role', width: 12 },
      { header: 'In Draw?', key: 'inDraw', width: 10 },
      { header: 'Lunch', key: 'lunch', width: 16 },
      { header: 'Joined At', key: 'signedUpAt', width: 20, style: dt },
      { header: 'Picked?', key: 'picked', width: 10 },
      { header: 'Picked At', key: 'pickedAt', width: 20, style: dt },
      { header: 'Gift Ready?', key: 'giftReady', width: 12 },
    ];
    rows.forEach((r, i) =>
      ps.addRow({ n: i + 1, name: r.name, email: r.email, role: r.role === 'organiser' ? 'Organiser' : 'Member', inDraw: r.inDraw ? 'Yes' : 'No', lunch: LUNCH[r.lunch] || '–', signedUpAt: d(r.signedUpAt), picked: r.pickedAt ? 'Yes' : 'No', pickedAt: d(r.pickedAt), giftReady: r.giftReady ? 'Yes' : 'No' })
    );
    styleHeader(ps);
    const as = wb.addWorksheet('Who Got Whom');
    as.columns = [
      { header: 'Secret Santa', key: 'giver', width: 26 },
      { header: 'Santa Email', key: 'giverEmail', width: 34 },
      { header: 'Gives a Gift To', key: 'receiver', width: 26 },
      { header: 'Recipient Email', key: 'receiverEmail', width: 34 },
      { header: 'Has Picked?', key: 'picked', width: 12 },
      { header: 'Gift Ready?', key: 'giftReady', width: 12 },
      { header: 'Reveal Clue', key: 'hint', width: 50 },
    ];
    rows.filter((r) => r.giftsTo).forEach((r) => as.addRow({ giver: r.name, giverEmail: r.email, receiver: r.giftsTo, receiverEmail: r.giftsToEmail, picked: r.pickedAt ? 'Yes' : 'No', giftReady: r.giftReady ? 'Yes' : 'No', hint: r.hint || '' }));
    styleHeader(as);
    const ls = wb.addWorksheet('Lunch Summary');
    ls.columns = [
      { header: 'Preference', key: 'k', width: 20 },
      { header: 'Count', key: 'v', width: 10 },
    ];
    Object.entries(LUNCH).forEach(([k, label]) => ls.addRow({ k: label, v: rows.filter((r) => r.lunch === k).length }));
    ls.addRow({ k: 'Not specified', v: rows.filter((r) => !LUNCH[r.lunch]).length });
    ls.addRow({ k: 'Total people', v: rows.length });
    styleHeader(ls);
    const buf = await wb.xlsx.writeBuffer();
    const fileName = `${[c.teamName, c.eventName].filter(Boolean).join(' ').replace(/[^\w-]+/g, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(Buffer.from(buf));
  })
);

// ===========================================================================
// Platform owner (ADMIN_USERNAME / ADMIN_PASSWORD): see and manage all rooms
// ===========================================================================
const requirePlatform = (req, res, next) => (req.session && req.session.platform ? next() : res.status(401).json({ error: 'Please sign in.' }));

app.post('/api/platform/login', (req, res) => {
  const c = cfg();
  const lockKey = 'platform:' + req.ip;
  if (isLocked(lockKey)) return res.status(429).json({ error: 'Too many attempts. Try again in 10 minutes.' });
  if (!c.platformUser || !c.platformPass) return res.status(500).json({ error: 'Platform login is not configured.' });
  if (!(safeEqual(req.body.username || '', c.platformUser) && safeEqual(req.body.password || '', c.platformPass))) {
    recordFailure(lockKey);
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  clearFailures(lockKey);
  req.session.platform = true;
  res.json({ ok: true });
});
app.post('/api/platform/logout', (req, res) => {
  req.session = null;
  res.json({ ok: true });
});
app.get('/api/platform/me', (req, res) => res.json({ loggedIn: Boolean(req.session && req.session.platform) }));

app.get(
  '/api/platform/rooms',
  requirePlatform,
  wrap(async (req, res) => {
    const codes = await listRoomCodes();
    const rooms = [];
    for (const code of codes) {
      const r = await loadRoom(code);
      if (!r) continue;
      const org = r.participants.find((p) => p.role === 'organiser');
      rooms.push({
        code,
        teamName: r.config.teamName,
        eventName: r.config.eventName,
        eventDate: r.config.eventDate,
        createdAt: r.createdAt,
        members: r.participants.length,
        picked: r.participants.filter((p) => p.pickedAt).length,
        organiser: org ? `${org.name} (${org.email})` : '—',
      });
    }
    rooms.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    res.json({ rooms, emailEnabled: emailEnabled(), storage: redis ? 'redis' : 'file' });
  })
);

app.post(
  '/api/platform/rooms/:code/open',
  requirePlatform,
  wrap(async (req, res) => {
    const room = await loadRoom(normCode(req.params.code));
    if (!room) throw httpError(404, 'Room not found.');
    req.session.room = room.code;
    req.session.uid = null;
    res.json({ ok: true });
  })
);

app.delete(
  '/api/platform/rooms/:code',
  requirePlatform,
  wrap(async (req, res) => {
    const code = normCode(req.params.code);
    await withLock('room:' + code, async () => {
      const room = await loadRoom(code);
      if (!room) throw httpError(404, 'Room not found.');
      await backup(room, 'deleted');
      await deleteRoom(code);
    });
    res.json({ ok: true });
  })
);

// ===========================================================================
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (!err.status) console.error(err);
  if (res.headersSent) return;
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong on the server. Please try again.' });
});

module.exports = app;

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, async () => {
    try {
      await listRoomCodes(); // runs the one-time migration if needed
    } catch (e) {
      console.error(e.message);
    }
    console.log(`🎅 Secret Santa running at http://localhost:${PORT}  (storage: ${redis ? 'Upstash Redis' : 'local files'})`);
    console.log(`   Platform owner:  http://localhost:${PORT}/platform`);
  });
}
