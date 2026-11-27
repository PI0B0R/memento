import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

export const newId = (): string => crypto.randomUUID();
/** 128 bitów losowości, bezpieczne w URL. */
export const newToken = (): string => crypto.randomBytes(16).toString('base64url');
export const sha256 = (s: string): string => crypto.createHash('sha256').update(s).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

// --- Szyfrowanie tokenów (żeby wyciek pliku bazy nie dawał gotowych linków) ---
function loadKey(): Buffer {
  if (process.env.MEMENTO_SECRET) return crypto.createHash('sha256').update(process.env.MEMENTO_SECRET).digest();
  const f = path.join(DATA_DIR, 'secret.key');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'));
  return Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
}
const KEY = loadKey();

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split('.').map((s) => Buffer.from(s, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

// --- Polskie znaki → ASCII (nazwy plików, slugi) ---
const PL: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z',
  Ą: 'A', Ć: 'C', Ę: 'E', Ł: 'L', Ń: 'N', Ó: 'O', Ś: 'S', Ź: 'Z', Ż: 'Z' };
export function translit(s: string): string {
  return s.replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (ch) => PL[ch] ?? ch)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '');
}
export function fileSafe(s: string): string {
  return translit(s).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Gosc';
}
export function makeSlug(coupleNames: string): string {
  const base = translit(coupleNames).toLowerCase().replace(/\bi\b/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${base || 'wesele'}-${crypto.randomBytes(3).toString('hex')}`;
}

// --- Numery telefonów ---
/** Zwraca numer w formacie E.164 albo null. Numery 9-cyfrowe traktuje jako polskie. */
export function normalizePhone(raw: string): string | null {
  let s = raw.trim().replace(/[\s\-().]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (/^\d{9}$/.test(s)) return '+48' + s;
  if (/^48\d{9}$/.test(s)) return '+' + s;
  if (/^\+\d{8,15}$/.test(s)) return s;
  return null;
}

export interface ParsedGuest { firstName: string; lastName: string; phone: string | null; line: string }
export interface ParseResult { guests: ParsedGuest[]; skipped: { line: string; reason: string }[] }

/**
 * Parsuje listę wklejoną z Excela / Google Sheets / CSV albo pisaną ręcznie.
 * Obsługuje: "Jan Kowalski 600 123 456", "Jan;Kowalski;600123456", kolumny z tabulatorami.
 */
export function parseGuestList(text: string): ParseResult {
  const out: ParseResult = { guests: [], skipped: [] };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const phoneMatch = line.match(/(\+?\d[\d \-().]{7,}\d)/);
    const phone = phoneMatch ? normalizePhone(phoneMatch[1]) : null;
    let rest = phoneMatch ? line.replace(phoneMatch[1], ' ') : line;
    rest = rest.split(/[\t;,|]+/).map((p) => p.trim()).filter((p) => p && !/^\d+$/.test(p)).join(' ');
    const words = rest.split(/\s+/).filter(Boolean);
    if (!phoneMatch && /imi|nazw|telefon|phone|name/i.test(line)) { out.skipped.push({ line, reason: 'nagłówek' }); continue; }
    if (words.length === 0) { out.skipped.push({ line, reason: 'brak imienia' }); continue; }
    if (phoneMatch && !phone) { out.skipped.push({ line, reason: 'nieprawidłowy numer' }); continue; }
    out.guests.push({ firstName: cap(words[0]), lastName: words.slice(1).map(cap).join(' '), phone, line });
  }
  return out;
}
const cap = (w: string) => w.charAt(0).toLocaleUpperCase('pl') + w.slice(1);

// --- Rate limiting: token bucket per klucz (np. per gość, NIE per IP: na sali wszyscy mają to samo IP) ---
const buckets = new Map<string, { tokens: number; at: number }>();
export function rateLimit(key: string, burst: number, perSecond: number): boolean {
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: burst, at: now };
  b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * perSecond);
  b.at = now;
  if (b.tokens < 1) { buckets.set(key, b); return false; }
  b.tokens -= 1;
  buckets.set(key, b);
  return true;
}

// --- Czas w strefie Europe/Warsaw ---
export function warsawHM(iso: string): string {
  const parts = new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
  const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h}-${m}`;
}
export function warsawHour(d = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', hour12: false }).format(d)) % 24;
}

/** Wykrywa typ pliku po pierwszych bajtach (nie ufamy nagłówkowi Content-Type). */
export function sniffImage(buf: Uint8Array): { mime: string; ext: string } | null {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  const ascii = (a: number, b: number) => Buffer.from(buf.slice(a, b)).toString('ascii');
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (ascii(4, 8) === 'ftyp' && /hei|mif|avi/.test(ascii(8, 12))) return { mime: 'image/heic', ext: 'heic' };
  return null;
}
