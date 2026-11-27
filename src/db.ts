// Prosty magazyn danych w pliku JSON (prototyp).
// W produkcji: PostgreSQL (Supabase/Neon), schemat w AUDYT_ARCHITEKTURY.md, sekcja 5.
import fs from 'node:fs';
import path from 'node:path';

export type ChurchOverride = 'auto' | 'on' | 'off';

export interface WeddingEvent {
  id: string;
  slug: string;
  coupleNames: string; // np. "Ania i Tomek"
  date: string; // YYYY-MM-DD
  ceremonyTime: string; // HH:MM
  ceremonyMinutes: number;
  photoLimit: number;
  thankYou: string; // szablon z {imie}
  adminKeyHash: string;
  churchOverride: ChurchOverride;
  smsPaused: boolean;
  createdAt: string;
}

export interface Guest {
  id: string;
  eventId: string;
  firstName: string;
  lastName: string;
  phone: string | null; // E.164
  tokenHash: string;
  tokenEnc: string; // zaszyfrowany token (do ponownego wysłania tego samego linku)
  source: 'import' | 'invited' | 'manual';
  invitedBy: string | null;
  invitesUsed: number;
  used: number; // zarezerwowane/przyjęte klatki
  limitOverride: number | null;
  devices: string[];
  pending: number; // ile zdjęć czeka w telefonie (zgłoszone przez aplikację)
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  consentAt: string | null;
  revokedCount: number;
  createdAt: string;
}

export interface Photo {
  id: string;
  eventId: string;
  guestId: string;
  clientUuid: string;
  file: string; // ścieżka względna w katalogu danych
  mime: string;
  bytes: number;
  capturedAtClient: string | null;
  receivedAt: string;
  hidden: boolean;
}

export type SmsCycle = 0 | 1 | 2 | 3; // 0 = test
export interface SmsMessage {
  id: string;
  eventId: string;
  guestId: string | null;
  cycle: SmsCycle;
  to: string;
  message: string;
  link: string;
  status: 'queued' | 'sent' | 'failed';
  scheduledAt: string;
  sentAt: string | null;
  error: string | null;
}

export interface Session {
  id: string;
  guestId: string;
  deviceId: string;
  createdAt: string;
}

interface Data {
  events: WeddingEvent[];
  guests: Guest[];
  photos: Photo[];
  sms: SmsMessage[];
  sessions: Session[];
}

export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

function load(): Data {
  if (!fs.existsSync(DB_FILE)) return { events: [], guests: [], photos: [], sms: [], sessions: [] };
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) as Data;
}

export const db: Data = load();

let saveTimer: NodeJS.Timeout | null = null;
/** Zapis z małym opóźnieniem, żeby seria zmian dała jeden zapis na dysk. */
export function save(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(flushNow, 50);
}
export function flushNow(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, DB_FILE);
}
process.on('exit', () => { if (saveTimer) flushNow(); });
