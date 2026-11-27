// Test end-to-end bez przeglądarki: tworzy wesele, gości, sesję gościa, upload, limity, SMS, ZIP.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memento-test-'));
process.env.DATA_DIR = dir;
process.env.MEMENTO_NO_LISTEN = '1';
const { app } = await import('./server.js');
const { db, flushNow } = await import('./db.js');
const { enqueueCycle } = await import('./sms.js');

let pass = 0;
function ok(cond: unknown, msg: string) {
  if (!cond) { console.error('BŁĄD:', msg); process.exit(1); }
  pass++; console.log('ok -', msg);
}
const H = 'http://localhost:3000';
const req = (p: string, init: RequestInit = {}) => app.fetch(new Request(H + p, init));
const json = (b: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const jpeg = (n = 2000) => { const b = new Uint8Array(new ArrayBuffer(n)); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };

// 1. Wesele
let r = await req('/api/events', json({ coupleNames: 'Ania i Tomek', date: '2020-06-13', ceremonyTime: '14:00', photoLimit: 5 }));
const ev = await r.json() as { eventId: string; adminKey: string };
ok(r.status === 200 && ev.adminKey, 'tworzy wesele');
const A = { 'x-admin-key': ev.adminKey, 'Content-Type': 'application/json' };
ok((await req(`/api/admin/${ev.eventId}`)).status === 401, 'panel bez klucza = 401');

// 2. Import gości
r = await req(`/api/admin/${ev.eventId}/guests/import`, { method: 'POST', headers: A, body: JSON.stringify({ text:
  'Imię\tNazwisko\tTelefon\nMarek\tNowak\t600 123 456\t5\nbasia kowalska;512-345-678\nKuba Wiśniewski +48 501 222 333\nDuplikat Nowak 600123456\nZły Numer 12345678901234567' }) });
const imp = await r.json() as { added: number; skipped: { reason: string }[] };
ok(imp.added === 3, `importuje 3 gości (dodano ${imp.added})`);
ok(imp.skipped.some((s) => s.reason === 'duplikat numeru'), 'pomija duplikat numeru');
const marek = db.guests.find((g) => g.firstName === 'Marek')!;
ok(marek.phone === '+48600123456' && marek.lastName === 'Nowak', 'normalizuje numer i rozpoznaje kolumny');
ok(db.guests.find((g) => g.firstName === 'Basia')?.lastName === 'Kowalska', 'wielka litera w imieniu i nazwisku');

// 3. Sesja gościa z tokenu
const panel = await (await req(`/api/admin/${ev.eventId}`, { headers: A })).json() as { guests: { id: string; link: string; firstName: string }[] };
const link = panel.guests.find((g) => g.firstName === 'Marek')!.link;
const token = link.split('#t=')[1];
ok(!JSON.stringify(db).includes(token), 'surowy token nie jest zapisany w bazie');
r = await req('/api/guest/session', json({ token: 'zly-token', deviceId: 'd1' }));
ok(r.status === 401, 'zły token = 401');
r = await req('/api/guest/session', json({ token, deviceId: 'd1' }));
const cookie = r.headers.get('set-cookie')!.split(';')[0];
ok(r.status === 200 && cookie.startsWith('msess='), 'tworzy sesję gościa (cookie)');
const G = { cookie };
const me = await (await req('/api/guest/me', { headers: G })).json() as { firstName: string; remaining: number; thankYou: string };
ok(me.firstName === 'Marek' && me.remaining === 5 && me.thankYou.includes('Marek'), 'gość widzi swoje imię, limit i podziękowanie');

// 4. Upload: idempotencja, typ pliku, limit
const put = (id: string, body: Uint8Array<ArrayBuffer>) => req(`/api/guest/photos/${id}`, { method: 'PUT', headers: { ...G, 'Content-Type': 'image/jpeg', 'X-Captured-At': '2020-06-13T19:14:00Z' }, body });
const u1 = '11111111-1111-4111-8111-111111111111';
ok((await put(u1, jpeg())).status === 200, 'przyjmuje zdjęcie');
const dup = await (await put(u1, jpeg())).json() as { duplicate: boolean; remaining: number };
ok(dup.duplicate && dup.remaining === 4, 'ponowna wysyłka nie tworzy duplikatu i nie zjada limitu');
ok((await put('22222222-2222-4222-8222-222222222222', new TextEncoder().encode('<html>to nie zdjęcie</html>'))).status === 415, 'odrzuca plik, który nie jest zdjęciem');
ok(marek.used === 1, 'odrzucony plik zwalnia slot');
for (const d of '3456') await put(`${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`, jpeg());
r = await put('77777777-7777-4777-8777-777777777777', jpeg());
ok(r.status === 409, 'limit klatek egzekwowany na serwerze');
ok((await req(`/api/admin/${ev.eventId}/guests/${marek.id}/limit`, { method: 'POST', headers: A, body: '{"add":10}' })).status === 200, 'świadek dodaje klatki');
ok((await put('77777777-7777-4777-8777-777777777777', jpeg())).status === 200, 'po dodaniu klatek upload działa');

// 5. Urządzenia i unieważnienie
await req('/api/guest/session', json({ token, deviceId: 'd2' }));
await req('/api/guest/session', json({ token, deviceId: 'd3' }));
r = await req('/api/guest/session', json({ token, deviceId: 'd4' }));
ok(r.status === 403, 'blokuje 4. urządzenie na jednym linku');
await req(`/api/admin/${ev.eventId}/guests/${marek.id}/revoke`, { method: 'POST', headers: A });
ok((await req('/api/guest/session', json({ token, deviceId: 'd1' }))).status === 401, 'unieważniony link przestaje działać');
ok((await req('/api/guest/me', { headers: G })).status === 401, 'unieważnienie kończy sesje gościa');

// 6. Tryb kościół
const basia = db.guests.find((g) => g.firstName === 'Basia')!;
const blink = (await (await req(`/api/admin/${ev.eventId}`, { headers: A })).json() as typeof panel).guests.find((g) => g.firstName === 'Basia')!.link;
r = await req('/api/guest/session', json({ token: blink.split('#t=')[1], deviceId: 'b1' }));
const GB = { cookie: r.headers.get('set-cookie')!.split(';')[0] };
await req(`/api/admin/${ev.eventId}/settings`, { method: 'PATCH', headers: A, body: '{"churchOverride":"on"}' });
r = await req('/api/guest/photos/66666666-6666-4666-8666-666666666666', { method: 'PUT', headers: { ...GB, 'Content-Type': 'image/jpeg' }, body: jpeg() });
ok(r.status === 423, 'tryb kościół blokuje zdjęcia');
await req(`/api/admin/${ev.eventId}/settings`, { method: 'PATCH', headers: A, body: '{"churchOverride":"off"}' });

// 7. Zaproś osobę obok
r = await req('/api/guest/invite', { method: 'POST', headers: { ...GB, 'Content-Type': 'application/json' }, body: '{"firstName":"Ciocia Hela"}' });
const inv = await r.json() as { link: string };
ok(inv.link?.includes('#t='), 'gość może zaprosić osobę obok');
ok(db.guests.some((g) => g.source === 'invited' && g.invitedBy === basia.id), 'zaproszona osoba jest widoczna z informacją, kto ją zaprosił');

// 8. SMS w cyklach
const evObj = db.events[0];
const c1 = enqueueCycle(evObj, 1, { origin: H, demo: true });
ok(c1.queued === 3, `cykl 1 do wszystkich z numerem (${c1.queued}), zaproszona osoba bez numeru pominięta`);
ok(enqueueCycle(evObj, 1, { origin: H, demo: true }).queued === 0, 'ten sam cykl nie wychodzi drugi raz');
const c2 = enqueueCycle(evObj, 2, { origin: H, demo: true });
ok(c2.queued === 2 && c2.skipped['aktywny gość (ma zdjęcia)'] === 1, 'cykl 2 pomija aktywnych gości');
const times = db.sms.filter((m) => m.cycle === 1).map((m) => Date.parse(m.scheduledAt));
ok(times.every((t, i) => i === 0 || t - times[i - 1] >= 2000), 'SMS-y mają przerwy (min. 2 s w trybie demo)');
const spread = enqueueCycle(evObj, 3, { origin: H, demo: false, spreadMinutes: 60 });
ok(spread.queued >= 1, 'cykl 3 do gości bez zdjęć lub z niewysłanymi');
ok(db.sms.filter((m) => m.guestId === basia.id && m.cycle > 0).length <= 3, 'maks. 3 SMS-y na osobę');

// 9. Galeria i ZIP
const photos = await (await req(`/api/admin/${ev.eventId}/photos`, { headers: A })).json() as { photos: { exportName: string }[] };
ok(photos.photos.length === 6 && photos.photos.some((p) => /^Marek_\d{2}-\d{2}_0\d\.jpg$/.test(p.exportName)), 'nazwy eksportowe Imie_GG-MM_nr.jpg');
r = await req(`/api/admin/${ev.eventId}/export.zip`, { headers: A });
const zip = new Uint8Array(await r.arrayBuffer());
ok(r.status === 200 && zip[0] === 0x50 && zip[1] === 0x4b && new TextDecoder().decode(zip).includes('Marek_Nowak/'), 'ZIP z folderami według gości');

// 10. Strony
ok((await req('/w/' + evObj.slug)).status === 200, 'strona gościa się ładuje');
ok((await req('/admin')).status === 200, 'panel się ładuje');

console.log(`\nWszystkie testy przeszły: ${pass}`);
flushNow();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
