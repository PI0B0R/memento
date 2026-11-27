import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { zipSync } from 'fflate';
import { db, save, DATA_DIR, type Guest, type WeddingEvent } from './db.js';
import { encrypt, fileSafe, makeSlug, newId, newToken, normalizePhone, parseGuestList, rateLimit, safeEqual, sha256, sniffImage, warsawHM } from './util.js';
import { enqueueCycle, guestLink, isQuietHours, providerName, sendTest, startSmsWorker } from './sms.js';

const PORT = Number(process.env.PORT ?? 3000);
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_DEVICES = 3;
const MAX_INVITES = 5;
const SESSION_DAYS = 3;

const app = new Hono();

// ---------- pomocnicze ----------
function origin(c: Context): string {
  const proto = c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '');
  return `${proto}://${c.req.header('x-forwarded-host') ?? c.req.header('host')}`;
}
const isHttps = (c: Context) => origin(c).startsWith('https://');

function churchActive(ev: WeddingEvent, now = new Date()): boolean {
  if (ev.churchOverride === 'on') return true;
  if (ev.churchOverride === 'off') return false;
  const start = new Date(`${ev.date}T${ev.ceremonyTime}:00`); // czas lokalny serwera (Polska)
  return now >= start && now.getTime() < start.getTime() + ev.ceremonyMinutes * 60_000;
}
const limitOf = (ev: WeddingEvent, g: Guest) => g.limitOverride ?? ev.photoLimit;

function newGuest(ev: WeddingEvent, p: { firstName: string; lastName?: string; phone?: string | null; source: Guest['source']; invitedBy?: string | null }): { guest: Guest; token: string } {
  const token = newToken();
  const guest: Guest = { id: newId(), eventId: ev.id, firstName: p.firstName.trim().slice(0, 40), lastName: (p.lastName ?? '').trim().slice(0, 60),
    phone: p.phone ?? null, tokenHash: sha256(token), tokenEnc: encrypt(token), source: p.source, invitedBy: p.invitedBy ?? null,
    invitesUsed: 0, used: 0, limitOverride: null, devices: [], pending: 0, firstSeenAt: null, lastSeenAt: null, consentAt: null,
    revokedCount: 0, createdAt: new Date().toISOString() };
  db.guests.push(guest);
  return { guest, token };
}

// ---------- autoryzacja ----------
function guestFromSession(c: Context): { guest: Guest; ev: WeddingEvent } | null {
  const sid = getCookie(c, 'msess');
  if (!sid) return null;
  const s = db.sessions.find((x) => x.id === sid);
  const guest = s && db.guests.find((g) => g.id === s.guestId);
  const ev = guest && db.events.find((e) => e.id === guest.eventId);
  return guest && ev ? { guest, ev } : null;
}

function adminEvent(c: Context): WeddingEvent | null {
  const ev = db.events.find((e) => e.id === c.req.param('eventId'));
  if (!ev) return null;
  const key = c.req.header('x-admin-key') ?? getCookie(c, `madm_${ev.id}`);
  return key && safeEqual(sha256(key), ev.adminKeyHash) ? ev : null;
}

// ---------- strony ----------
app.get('/w/:slug', serveStatic({ path: './public/guest.html' }));
app.get('/admin', serveStatic({ path: './public/admin.html' }));
app.use('/*', serveStatic({ root: './public' }));

// ---------- wydarzenie (w produkcji: tworzy sala w swoim panelu albo para po płatności) ----------
app.post('/api/events', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  // Na serwerze publicznym: tylko osoba znająca CREATE_KEY może zakładać albumy
  if (process.env.CREATE_KEY && !safeEqual(sha256(String(b.createKey ?? '')), sha256(process.env.CREATE_KEY))) {
    return c.json({ error: 'Nieprawidłowy kod dostępu.' }, 403);
  }
  const coupleNames = String(b.coupleNames ?? '').trim();
  const date = String(b.date ?? '');
  const ceremonyTime = String(b.ceremonyTime ?? '');
  if (!coupleNames || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(ceremonyTime)) {
    return c.json({ error: 'Podaj imiona pary, datę i godzinę ceremonii.' }, 400);
  }
  const adminKey = newToken();
  const ev: WeddingEvent = { id: newId(), slug: makeSlug(coupleNames), coupleNames: coupleNames.slice(0, 60), date, ceremonyTime,
    ceremonyMinutes: Math.min(240, Math.max(15, Number(b.ceremonyMinutes) || 60)),
    photoLimit: Math.min(200, Math.max(5, Number(b.photoLimit) || 40)),
    thankYou: String(b.thankYou || `${coupleNames} dziękują Ci, {imie}, za uchwycenie tej chwili!`).slice(0, 200),
    adminKeyHash: sha256(adminKey), churchOverride: 'auto', smsPaused: false, createdAt: new Date().toISOString() };
  db.events.push(ev);
  save();
  return c.json({ eventId: ev.id, adminKey, adminLink: `${origin(c)}/admin#e=${ev.id}&k=${adminKey}` });
});

// ---------- panel pary / świadka ----------
const admin = new Hono();

admin.post('/:eventId/login', (c) => {
  const ev = adminEvent(c);
  if (!ev) return c.json({ error: 'Nieprawidłowy link do panelu.' }, 401);
  setCookie(c, `madm_${ev.id}`, c.req.header('x-admin-key')!, { httpOnly: true, sameSite: 'Lax', path: '/', secure: isHttps(c), maxAge: 60 * 60 * 24 * 30 });
  return c.json({ ok: true });
});

admin.use('/:eventId/*', async (c, next) => {
  if (c.req.path.endsWith('/login')) return next();
  if (!adminEvent(c)) return c.json({ error: 'Brak dostępu.' }, 401);
  return next();
});

admin.get('/:eventId', (c) => {
  const ev = adminEvent(c);
  if (!ev) return c.json({ error: 'Brak dostępu.' }, 401);
  const o = origin(c);
  const guests = db.guests.filter((g) => g.eventId === ev.id).map((g) => {
    const sms = db.sms.filter((m) => m.guestId === g.id);
    return { id: g.id, firstName: g.firstName, lastName: g.lastName, phone: g.phone, source: g.source,
      invitedBy: g.invitedBy ? db.guests.find((x) => x.id === g.invitedBy)?.firstName ?? null : null,
      used: g.used, limit: limitOf(ev, g), pending: g.pending, devices: g.devices.length,
      opened: !!g.firstSeenAt, lastSeenAt: g.lastSeenAt, link: guestLink(o, ev, g),
      smsCycles: sms.filter((m) => m.cycle > 0).map((m) => ({ cycle: m.cycle, status: m.status })) };
  });
  const photos = db.photos.filter((p) => p.eventId === ev.id);
  const { adminKeyHash: _omit, ...pub } = ev;
  return c.json({ event: pub, guestLinkBase: `${o}/w/${ev.slug}`, church: churchActive(ev), quietHours: isQuietHours(), smsProvider: providerName,
    stats: { guests: guests.length, opened: guests.filter((g) => g.opened).length, active: guests.filter((g) => g.used > 0).length,
      photos: photos.length, pending: guests.reduce((a, g) => a + g.pending, 0) },
    guests, sms: db.sms.filter((m) => m.eventId === ev.id).slice(-300).reverse() });
});

admin.patch('/:eventId/settings', async (c) => {
  const ev = adminEvent(c)!;
  const b = await c.req.json().catch(() => ({}));
  if (['auto', 'on', 'off'].includes(b.churchOverride)) ev.churchOverride = b.churchOverride;
  if (typeof b.smsPaused === 'boolean') ev.smsPaused = b.smsPaused;
  if (Number(b.photoLimit) >= 5) ev.photoLimit = Math.min(200, Number(b.photoLimit));
  if (typeof b.thankYou === 'string' && b.thankYou.trim()) ev.thankYou = b.thankYou.trim().slice(0, 200);
  save();
  return c.json({ ok: true });
});

admin.post('/:eventId/guests/import', async (c) => {
  const ev = adminEvent(c)!;
  const b = await c.req.json().catch(() => ({}));
  const parsed = parseGuestList(String(b.text ?? ''));
  const existing = new Set(db.guests.filter((g) => g.eventId === ev.id && g.phone).map((g) => g.phone));
  let added = 0;
  const skipped = [...parsed.skipped];
  for (const p of parsed.guests) {
    if (p.phone && existing.has(p.phone)) { skipped.push({ line: p.line, reason: 'duplikat numeru' }); continue; }
    newGuest(ev, { ...p, source: 'import' });
    if (p.phone) existing.add(p.phone);
    added++;
  }
  save();
  return c.json({ added, skipped });
});

admin.post('/:eventId/guests/:guestId/revoke', (c) => {
  const ev = adminEvent(c)!;
  const g = db.guests.find((x) => x.id === c.req.param('guestId') && x.eventId === ev.id);
  if (!g) return c.json({ error: 'Nie ma takiego gościa.' }, 404);
  const token = newToken();
  g.tokenHash = sha256(token);
  g.tokenEnc = encrypt(token);
  g.devices = [];
  g.revokedCount++;
  db.sessions = db.sessions.filter((s) => s.guestId !== g.id);
  save();
  return c.json({ ok: true, link: guestLink(origin(c), ev, g) });
});

admin.post('/:eventId/guests/:guestId/limit', async (c) => {
  const ev = adminEvent(c)!;
  const g = db.guests.find((x) => x.id === c.req.param('guestId') && x.eventId === ev.id);
  if (!g) return c.json({ error: 'Nie ma takiego gościa.' }, 404);
  const b = await c.req.json().catch(() => ({}));
  g.limitOverride = Math.min(500, limitOf(ev, g) + Math.max(1, Number(b.add) || 10));
  save();
  return c.json({ ok: true, limit: g.limitOverride });
});

admin.post('/:eventId/sms', async (c) => {
  const ev = adminEvent(c)!;
  const b = await c.req.json().catch(() => ({}));
  const cycle = Number(b.cycle);
  if (cycle !== 1 && cycle !== 2 && cycle !== 3) return c.json({ error: 'Cykl musi być 1, 2 albo 3.' }, 400);
  return c.json(enqueueCycle(ev, cycle, { origin: origin(c), demo: !!b.demo, spreadMinutes: Number(b.spreadMinutes) || 60 }));
});

admin.post('/:eventId/sms/test', async (c) => {
  const ev = adminEvent(c)!;
  const b = await c.req.json().catch(() => ({}));
  const to = normalizePhone(String(b.phone ?? ''));
  if (!to) return c.json({ error: 'Nieprawidłowy numer.' }, 400);
  return c.json(sendTest(ev, to, origin(c)));
});

function exportName(ev: WeddingEvent, photoId: string): string {
  const p = db.photos.find((x) => x.id === photoId)!;
  const g = db.guests.find((x) => x.id === p.guestId);
  const same = db.photos.filter((x) => x.guestId === p.guestId).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  const nn = String(same.findIndex((x) => x.id === p.id) + 1).padStart(2, '0');
  // Miejsce na tytuł z AI Sortera: {Imie}_{Tytul}_{HH-MM}_{nn}
  return `${fileSafe(g?.firstName ?? 'Gosc')}_${warsawHM(p.capturedAtClient ?? p.receivedAt)}_${nn}.${p.file.split('.').pop()}`;
}

admin.get('/:eventId/photos', (c) => {
  const ev = adminEvent(c)!;
  const photos = db.photos.filter((p) => p.eventId === ev.id).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).map((p) => {
    const g = db.guests.find((x) => x.id === p.guestId);
    return { id: p.id, guestId: p.guestId, guestName: g ? `${g.firstName} ${g.lastName}`.trim() : '?', capturedAt: p.capturedAtClient ?? p.receivedAt,
      hidden: p.hidden, bytes: p.bytes, exportName: exportName(ev, p.id) };
  });
  return c.json({ photos });
});

admin.get('/:eventId/photos/:photoId/file', (c) => {
  const ev = adminEvent(c)!;
  const p = db.photos.find((x) => x.id === c.req.param('photoId') && x.eventId === ev.id);
  if (!p) return c.text('Nie znaleziono', 404);
  return c.body(fs.readFileSync(path.join(DATA_DIR, p.file)), 200, { 'Content-Type': p.mime, 'Cache-Control': 'private, max-age=86400' });
});

admin.post('/:eventId/photos/:photoId/hide', (c) => {
  const ev = adminEvent(c)!;
  const p = db.photos.find((x) => x.id === c.req.param('photoId') && x.eventId === ev.id);
  if (!p) return c.json({ error: 'Nie znaleziono' }, 404);
  p.hidden = !p.hidden;
  save();
  return c.json({ hidden: p.hidden });
});

/** ZIP z folderami według gości. Prototyp: w pamięci. Produkcja: strumieniowo w tle (patrz audyt 3.5). */
admin.get('/:eventId/export.zip', (c) => {
  const ev = adminEvent(c)!;
  const only = c.req.query('guest');
  const files: Record<string, Uint8Array> = {};
  for (const p of db.photos.filter((x) => x.eventId === ev.id && !x.hidden && (!only || x.guestId === only))) {
    const g = db.guests.find((x) => x.id === p.guestId);
    const folder = fileSafe(g ? `${g.firstName} ${g.lastName}` : 'Gosc');
    files[`${folder}/${exportName(ev, p.id)}`] = [new Uint8Array(fs.readFileSync(path.join(DATA_DIR, p.file))), { level: 0 }] as unknown as Uint8Array;
  }
  const zip = zipSync(files as never);
  const name = `Memento_${fileSafe(ev.coupleNames)}.zip`;
  return c.body(Buffer.from(zip), 200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"` });
});

app.route('/api/admin', admin);

// ---------- gość ----------
app.post('/api/guest/session', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const token = String(b.token ?? '');
  const deviceId = String(b.deviceId ?? '').slice(0, 64) || 'unknown';
  // Limit błędnych prób per IP (tylko nieudane próby, żeby nie blokować całej sali za jednym NAT-em)
  const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  const g = token ? db.guests.find((x) => safeEqual(x.tokenHash, sha256(token))) : undefined;
  if (!g) {
    if (!rateLimit(`badtoken:${ip}`, 20, 20 / 60)) return c.json({ error: 'Za dużo prób. Spróbuj za chwilę.' }, 429);
    return c.json({ error: 'Ten link jest nieaktywny. Poproś Parę Młodą lub świadka o nowy.' }, 401);
  }
  if (!g.devices.includes(deviceId)) {
    if (g.devices.length >= MAX_DEVICES) return c.json({ error: 'Ten link był już użyty na kilku telefonach. Poproś świadka o nowy link.' }, 403);
    g.devices.push(deviceId);
  }
  const sid = newToken();
  db.sessions.push({ id: sid, guestId: g.id, deviceId, createdAt: new Date().toISOString() });
  g.firstSeenAt ??= new Date().toISOString();
  g.lastSeenAt = new Date().toISOString();
  save();
  setCookie(c, 'msess', sid, { httpOnly: true, sameSite: 'Lax', path: '/', secure: isHttps(c), maxAge: 60 * 60 * 24 * SESSION_DAYS });
  return c.json({ ok: true });
});

app.get('/api/guest/me', (c) => {
  const s = guestFromSession(c);
  if (!s) return c.json({ error: 'Brak sesji.' }, 401);
  const { guest: g, ev } = s;
  const limit = limitOf(ev, g);
  return c.json({ firstName: g.firstName, coupleNames: ev.coupleNames, slug: ev.slug, date: ev.date,
    thankYou: ev.thankYou.replaceAll('{imie}', g.firstName), limit, used: g.used, remaining: Math.max(0, limit - g.used),
    church: churchActive(ev), consent: !!g.consentAt, invitesLeft: Math.max(0, MAX_INVITES - g.invitesUsed) });
});

app.post('/api/guest/consent', (c) => {
  const s = guestFromSession(c);
  if (!s) return c.json({ error: 'Brak sesji.' }, 401);
  s.guest.consentAt ??= new Date().toISOString();
  save();
  return c.json({ ok: true });
});

/** Mała informacja „mam X zdjęć w kolejce”. Przechodzi nawet przy słabym zasięgu. */
app.post('/api/guest/pending', async (c) => {
  const s = guestFromSession(c);
  if (!s) return c.json({ error: 'Brak sesji.' }, 401);
  const b = await c.req.json().catch(() => ({}));
  s.guest.pending = Math.max(0, Math.min(500, Number(b.pending) || 0));
  s.guest.lastSeenAt = new Date().toISOString();
  save();
  return c.json({ ok: true });
});

app.post('/api/guest/invite', async (c) => {
  const s = guestFromSession(c);
  if (!s) return c.json({ error: 'Brak sesji.' }, 401);
  const { guest: g, ev } = s;
  const b = await c.req.json().catch(() => ({}));
  const firstName = String(b.firstName ?? '').trim();
  if (!firstName) return c.json({ error: 'Wpisz imię osoby.' }, 400);
  if (g.invitesUsed >= MAX_INVITES) return c.json({ error: 'Wykorzystano limit zaproszeń.' }, 409);
  g.invitesUsed++;
  const { guest: ng } = newGuest(ev, { firstName, source: 'invited', invitedBy: g.id });
  save();
  return c.json({ link: guestLink(origin(c), ev, ng), firstName: ng.firstName });
});

app.put('/api/guest/photos/:clientUuid', async (c) => {
  const s = guestFromSession(c);
  if (!s) return c.json({ error: 'Brak sesji.' }, 401);
  const { guest: g, ev } = s;
  const clientUuid = c.req.param('clientUuid');
  if (!/^[0-9a-f-]{36}$/i.test(clientUuid)) return c.json({ error: 'Zły identyfikator.' }, 400);

  // Idempotencja: ponowna wysyłka tego samego zdjęcia nie tworzy duplikatu i nie zjada limitu
  if (db.photos.some((p) => p.guestId === g.id && p.clientUuid === clientUuid)) {
    return c.json({ ok: true, duplicate: true, remaining: Math.max(0, limitOf(ev, g) - g.used) });
  }
  if (churchActive(ev)) return c.json({ error: 'Trwa ceremonia.' }, 423);
  if (!rateLimit(`upload:${g.id}`, 10, 0.5)) return c.json({ error: 'Za szybko. Spróbuj za chwilę.' }, 429);
  const declared = Number(c.req.header('content-length') ?? 0);
  if (declared > MAX_BYTES) return c.json({ error: 'Plik za duży.' }, 413);
  if (g.used >= limitOf(ev, g)) return c.json({ error: 'limit', remaining: 0 }, 409);

  g.used++; // rezerwacja slotu przed zapisem (w Node to operacja atomowa w obrębie jednego wątku)
  try {
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_BYTES) throw Object.assign(new Error('Plik pusty albo za duży.'), { status: 413 });
    const kind = sniffImage(buf);
    if (!kind) throw Object.assign(new Error('To nie jest zdjęcie.'), { status: 415 });
    const id = newId();
    const rel = path.join('events', ev.id, 'raw', g.id, `${id}.${kind.ext}`);
    fs.mkdirSync(path.join(DATA_DIR, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(DATA_DIR, rel), buf);
    const cap = c.req.header('x-captured-at');
    db.photos.push({ id, eventId: ev.id, guestId: g.id, clientUuid, file: rel.split(path.sep).join('/'), mime: kind.mime, bytes: buf.length,
      capturedAtClient: cap && !Number.isNaN(Date.parse(cap)) ? new Date(cap).toISOString() : null, receivedAt: new Date().toISOString(), hidden: false });
    g.lastSeenAt = new Date().toISOString();
    save();
    // Tu w produkcji: wiadomość do kolejki → miniatura, pHash, AI Sorter
    return c.json({ ok: true, remaining: Math.max(0, limitOf(ev, g) - g.used) });
  } catch (e) {
    g.used--; // zwolnienie slotu
    save();
    const status = (e as { status?: number }).status ?? 500;
    return c.json({ error: (e as Error).message }, status as 413);
  }
});

app.post('/api/guest/logout', (c) => { deleteCookie(c, 'msess', { path: '/' }); return c.json({ ok: true }); });

// ---------- start ----------
export { app };

if (process.env.MEMENTO_NO_LISTEN !== '1') {
  startSmsWorker();
  serve({ fetch: app.fetch, port: PORT, hostname: '0.0.0.0' }, () => {
    const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
    console.log(`\nMemento działa.\n  Panel pary:      http://localhost:${PORT}/admin`);
    for (const ip of ips) console.log(`  Z telefonu (ta sama sieć Wi-Fi): http://${ip}:${PORT}/admin`);
    console.log(`  SMS: ${providerName === 'smsapi' ? 'SMSAPI.pl (prawdziwe SMS-y!)' : 'symulacja (linki widać w panelu)'}\n`);
  });
}
