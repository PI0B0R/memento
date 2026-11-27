// SMS-y w 3 cyklach, wysyłane falami z przerwami, maks. 3 na osobę, bez ciszy nocnej.
import { db, save, type Guest, type SmsCycle, type SmsMessage, type WeddingEvent } from './db.js';
import { decrypt, newId, warsawHour } from './util.js';

export const MAX_SMS_PER_GUEST = 3;
export const QUIET_FROM = 23; // 23:00
export const QUIET_TO = 8; // 8:00

export function guestLink(origin: string, ev: WeddingEvent, g: Guest): string {
  return `${origin}/w/${ev.slug}#t=${decrypt(g.tokenEnc)}`;
}

/** Stałe szablony. Para nie wpisuje dowolnej treści (ochrona przed spamem i phishingiem). */
export function smsText(cycle: SmsCycle, ev: WeddingEvent, g: Guest | null, link: string): string {
  const imie = g?.firstName ?? '';
  switch (cycle) {
    case 1: return `${imie}, ${ev.coupleNames} zapraszają Cię do wspólnego albumu z wesela. Twój osobisty aparat: ${link}`;
    case 2: return `${imie}, zaraz najpiękniejsze chwile wesela ${ev.coupleNames}! Twój aparat czeka: ${link}`;
    case 3: return `${imie}, dziękujemy za wczoraj! Masz jeszcze zdjęcia z wesela ${ev.coupleNames}? Dodaj je tutaj: ${link}`;
    default: return `Test Memento: tak goście zobaczą zaproszenie od ${ev.coupleNames}. Link: ${link}`;
  }
}

/** Kto dostaje dany cykl. Cykl 2 i 3 tylko do części osób. */
export function eligibleGuests(ev: WeddingEvent, cycle: 1 | 2 | 3): { guests: Guest[]; skipped: Record<string, number> } {
  const skipped: Record<string, number> = {};
  const skip = (r: string) => { skipped[r] = (skipped[r] ?? 0) + 1; };
  const guests = db.guests.filter((g) => {
    if (g.eventId !== ev.id) return false;
    if (!g.phone) { skip('brak numeru'); return false; }
    const mine = db.sms.filter((m) => m.guestId === g.id && m.cycle !== 0);
    if (mine.some((m) => m.cycle === cycle)) { skip('już wysłany ten cykl'); return false; }
    if (mine.length >= MAX_SMS_PER_GUEST) { skip('limit 3 SMS'); return false; }
    if (cycle === 2 && g.used > 1) { skip('aktywny gość (ma zdjęcia)'); return false; }
    if (cycle === 3 && !(g.pending > 0 || g.used === 0)) { skip('wszystko wysłane'); return false; }
    return true;
  });
  return { guests, skipped };
}

export function isQuietHours(d = new Date()): boolean {
  const h = warsawHour(d);
  return h >= QUIET_FROM || h < QUIET_TO;
}

/** Najbliższa 8:00 w Warszawie, jeśli teraz jest cisza nocna. */
function afterQuiet(d: Date): Date {
  const t = new Date(d);
  while (isQuietHours(t)) t.setTime(t.getTime() + 5 * 60_000);
  return t;
}

export interface EnqueueOptions { origin: string; demo: boolean; spreadMinutes?: number }

/**
 * Kolejkuje cykl SMS. Tryb demo: przerwy 2–4 s i bez ciszy nocnej.
 * Tryb normalny: wiadomości rozłożone równomiernie na `spreadMinutes` (domyślnie 60) z losowym przesunięciem.
 */
export function enqueueCycle(ev: WeddingEvent, cycle: 1 | 2 | 3, opt: EnqueueOptions) {
  const { guests, skipped } = eligibleGuests(ev, cycle);
  let at = opt.demo ? new Date() : afterQuiet(new Date());
  const spreadMs = (opt.spreadMinutes ?? 60) * 60_000;
  const gap = guests.length ? spreadMs / guests.length : 0;
  const created: SmsMessage[] = [];
  for (const g of guests) {
    const link = guestLink(opt.origin, ev, g);
    const jitter = opt.demo ? 2000 + Math.random() * 2000 : gap * (0.7 + Math.random() * 0.6);
    at = new Date(at.getTime() + jitter);
    if (!opt.demo) at = afterQuiet(at);
    const m: SmsMessage = { id: newId(), eventId: ev.id, guestId: g.id, cycle, to: g.phone!, message: smsText(cycle, ev, g, link),
      link, status: 'queued', scheduledAt: at.toISOString(), sentAt: null, error: null };
    db.sms.push(m);
    created.push(m);
  }
  save();
  return { queued: created.length, skipped, firstAt: created[0]?.scheduledAt ?? null, lastAt: created.at(-1)?.scheduledAt ?? null };
}

// --- Dostawcy SMS ---
type Provider = (to: string, text: string) => Promise<void>;

const logProvider: Provider = async (to, text) => {
  console.log(`[SMS symulacja] → ${to}: ${text}`);
};

/** SMSAPI.pl. Włączane zmienną SMSAPI_TOKEN. Nieprzetestowane na prawdziwym koncie. */
const smsapiProvider: Provider = async (to, text) => {
  const body = new URLSearchParams({ to: to.replace(/^\+/, ''), message: text, format: 'json', encoding: 'utf-8' });
  if (process.env.SMSAPI_SENDER) body.set('from', process.env.SMSAPI_SENDER);
  const r = await fetch('https://api.smsapi.pl/sms.do', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.SMSAPI_TOKEN}` }, body,
  });
  const j = (await r.json().catch(() => ({}))) as { error?: number; message?: string };
  if (!r.ok || j.error) throw new Error(`SMSAPI: ${j.message ?? r.status}`);
};

export const providerName = process.env.SMSAPI_TOKEN ? 'smsapi' : 'symulacja';
const provider: Provider = process.env.SMSAPI_TOKEN ? smsapiProvider : logProvider;

let busy = false;
/** Co sekundę wysyła jedną zaległą wiadomość (naturalne przerwy, brak „wszystkich naraz”). */
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const now = Date.now();
    const next = db.sms.find((m) => m.status === 'queued' && Date.parse(m.scheduledAt) <= now
      && !db.events.find((e) => e.id === m.eventId)?.smsPaused);
    if (!next) return;
    try {
      await provider(next.to, next.message);
      next.status = 'sent';
      next.sentAt = new Date().toISOString();
    } catch (e) {
      next.status = 'failed';
      next.error = (e as Error).message;
    }
    save();
  } finally {
    busy = false;
  }
}

export function startSmsWorker(): NodeJS.Timeout {
  return setInterval(tick, 1000);
}

export function sendTest(ev: WeddingEvent, to: string, origin: string): SmsMessage {
  const link = `${origin}/w/${ev.slug}`;
  const m: SmsMessage = { id: newId(), eventId: ev.id, guestId: null, cycle: 0, to, message: smsText(0, ev, null, link), link,
    status: 'queued', scheduledAt: new Date().toISOString(), sentAt: null, error: null };
  db.sms.push(m);
  save();
  return m;
}
