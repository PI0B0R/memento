# Memento: prototyp MVP

Działający prototyp aplikacji: panel Pary Młodej (i świadka) oraz aparat gościa otwierany z osobistego linku SMS.

## Uruchomienie (Windows, macOS, Linux)

1. Zainstaluj **Node.js 20 lub nowszy** (wersja LTS z https://nodejs.org).
2. Otwórz terminal (na Windows: PowerShell) w tym folderze (`memento\app`).
3. Wpisz:
   ```
   npm install
   npm run dev
   ```
4. Otwórz w przeglądarce **http://localhost:3000/admin**.

W terminalu pojawi się też adres typu `http://192.168.x.x:3000/admin`. Pod nim aplikacja działa z telefonu podłączonego do **tej samej sieci Wi-Fi**. Jeśli Windows zapyta o zaporę, kliknij „Zezwól”.

## Jak przetestować w 3 minuty

1. W panelu załóż album (imiona, data, godzina ceremonii). Zapisz link do panelu, który się pokaże.
2. Wklej kilku gości, np.:
   ```
   Marek Nowak	600 123 456
   Basia Kowalska;512-345-678
   ```
3. Kliknij **Cykl 1: zaproszenie** (tryb demo jest zaznaczony, więc SMS-y „wychodzą” co 2–4 sekundy).
4. W **Historii SMS** kliknij link gościa. Najlepiej otwórz go na telefonie (adres z IP zamiast `localhost`) albo w oknie prywatnym przeglądarki.
5. Kliknij **Zaczynamy**, potem **Zrób zdjęcie**. Na telefonie otworzy się zwykły aparat. Po zdjęciu spada kokardka i pojawia się podziękowanie.
6. Wróć do panelu: zdjęcie jest w albumie, można pobrać ZIP z folderami według gości.

Test bez zasięgu: włącz tryb samolotowy, zrób zdjęcie, zamknij stronę, wyłącz tryb samolotowy i otwórz link ponownie. Zdjęcie dojdzie.

## Co już działa

- **Panel pary/świadka**: zakładanie albumu, import gości wklejonych z Excela (sam rozpoznaje kolumny i poprawia numery), lista gości ze statusem, „+10 klatek”, unieważnianie linku, tryb kościół (auto/wł./wył.), galeria z ukrywaniem zdjęć, ZIP z folderami według gości (`Marek_19-14_01.jpg`).
- **SMS-y w 3 cyklach**: cykl 1 do wszystkich, cykl 2 tylko do osób bez zdjęć, cykl 3 do osób z niewysłanymi zdjęciami lub bez żadnego. Maks. 3 SMS-y na osobę, wysyłka z przerwami, cisza nocna 23:00–8:00, przycisk „Wstrzymaj”. Stałe szablony treści.
- **Aparat gościa**: osobisty link (token znika z paska adresu), ekran powitalny z licencją w jednym zdaniu, natywny aparat telefonu, kompresja do ok. 3200 px, kokardka i konfetti, podziękowanie z imieniem, licznik klatek, „Zaproś osobę obok”.
- **Kolejka offline**: zdjęcia zapisują się w telefonie (IndexedDB) i wysyłają po powrocie zasięgu lub ponownym otwarciu linku. Na Androidzie przez HTTPS również w tle (Background Sync). Aplikacja zgłasza serwerowi, ile zdjęć czeka.
- **Bezpieczeństwo**: w bazie tylko hash tokenu (plus kopia zaszyfrowana do ponownej wysyłki), sesja w ciasteczku HttpOnly, maks. 3 urządzenia na link, limit klatek i tempa per gość (nie per IP), sprawdzanie, czy plik to naprawdę zdjęcie, maks. 15 MB, brak duplikatów przy ponownej wysyłce.

## Prawdziwe SMS-y

Domyślnie SMS-y są symulowane (widać je w panelu i w terminalu). Żeby wysyłać przez SMSAPI.pl, przed `npm run dev` ustaw (PowerShell):
```
$env:SMSAPI_TOKEN="twój_token_z_smsapi"
$env:SMSAPI_SENDER="AniaTomek"   # zarejestrowana nazwa nadawcy, opcjonalnie
```
Uwaga: integracja z SMSAPI jest napisana, ale **nie była testowana na prawdziwym koncie**. Linki w SMS-ach używają adresu, z którego otwierasz panel, więc do prawdziwej wysyłki aplikacja musi stać pod publicznym adresem (patrz niżej).

## HTTPS i dostęp z internetu (opcjonalnie)

Aparat działa przez zwykłe `http://` w sieci lokalnej. Wysyłka w tle na Androidzie i publiczne linki wymagają HTTPS. Najprościej przez tunel Cloudflare:
```
cloudflared tunnel --url http://localhost:3000
```
(program `cloudflared` do pobrania ze strony Cloudflare). Panel otwieraj wtedy pod adresem `https://…trycloudflare.com/admin`.

## Wersja live na Railway (stały adres HTTPS)

1. Załóż konto na https://railway.com (logowanie przez GitHub).
2. **New Project → Deploy from GitHub repo → PI0B0R/memento.**
3. W usłudze dodaj **Volume** (dysk) z punktem montowania `/app/data`.
4. W zakładce **Variables** ustaw:
   - `DATA_DIR` = `/app/data`
   - `MEMENTO_SECRET` = długi losowy ciąg znaków (szyfruje tokeny gości)
   - `CREATE_KEY` = hasło, bez którego nikt obcy nie założy albumu na Twoim serwerze
5. W **Settings → Networking** kliknij **Generate Domain**. Dostaniesz adres `https://…up.railway.app`.
6. Otwórz `https://…up.railway.app/admin`, wpisz `CREATE_KEY` w polu „Kod dostępu” i załóż album.

SMS-y zostają w symulacji, dopóki nie ustawisz `SMSAPI_TOKEN`. Każdy push na GitHub automatycznie aktualizuje wersję live.

## Testy

```
npm test        # 33 testy end-to-end API (wesele, goście, sesje, upload, limity, SMS, ZIP)
npm run check   # sprawdzenie typów TypeScript
```

## Dane

Wszystko zapisuje się w folderze `data/` (baza `db.json`, zdjęcia, klucz szyfrujący `secret.key`). Żeby zacząć od zera, zatrzymaj serwer i usuń folder `data`.

## Czego jeszcze nie ma (kolejne etapy)

- AI Sorter (miniatury, odrzucanie rozmazanych, grupowanie serii, tytuły zdjęć).
- Panel sali i pakiety hurtowe, płatności (Stripe/P24), logowanie linkiem z maila.
- Konfiguracja ze zdjęcia zaproszenia, kolory albumu dopasowane do zaproszeń.
- Harmonogram wesela z automatycznymi godzinami cykli SMS i przypomnieniami, zadania fotograficzne, życzenia wideo, odsłona albumu rano.
- Aplikacja dla pary z wyborem gości z kontaktów (iPhone i Android).
- Produkcyjna infrastruktura: Cloudflare Workers + R2 + PostgreSQL zamiast pliku JSON i dysku lokalnego.

## Struktura

```
src/server.ts      API i serwowanie stron
src/db.ts          magazyn danych (JSON, do zamiany na PostgreSQL)
src/sms.ts         cykle SMS, kolejka z przerwami, SMSAPI
src/util.ts        tokeny, szyfrowanie, parser listy gości, rate limiting
src/smoke-test.ts  testy end-to-end
public/guest.*     aparat gościa
public/queue.js    kolejka offline (IndexedDB)
public/sw.js       wysyłka w tle (Android)
public/admin.*     panel pary/świadka
```
