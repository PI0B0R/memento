# Memento: audyt architektury i strategii produktu

*Perspektywa: Principal Software Architect + Product Strategist. Data: 27.11.2026.*
*Podstawa: specyfikacja „Project Specification & Execution Plan: Memento”. Folder projektu był pusty, więc audyt dotyczy samego planu, nie kodu.*

> **Uwaga o aktualności:** wsparcie API w przeglądarkach, cenniki modeli AI i bramek SMS zmieniają się co kilka miesięcy. Wszystkie liczby poniżej to rzędy wielkości do weryfikacji w Fazie 1 na fizycznych urządzeniach i w aktualnych cennikach.

---

## 0. Werdykt w skrócie (TL;DR)

Koncept jest dobry, a wyróżnik (atrybucja autora bez logowania) jest realny i trudny do skopiowania przez proste galerie QR. Plan ma jednak pięć założeń, które w obecnym brzmieniu **nie zadziałają albo narobią szkód**:

1. **„Background Sync na iOS” nie istnieje.** Safari nie obsługuje Background Sync ani Background Fetch. Na iPhone'ach (w Polsce ok. 1/3 gości, wśród par młodych więcej) upload odbywa się tylko wtedy, gdy strona jest na pierwszym planie. Trzeba zaprojektować UX pod to ograniczenie, a nie liczyć na API.
2. **Contact Picker API na iPhone'ach praktycznie nie istnieje** (tylko za flagą eksperymentalną). Para Młoda, która ma iPhone'a, a często ma, nie zobaczy głównej funkcji importu. Fallback musi być ścieżką równorzędną, nie awaryjną.
3. **Kamera przez `getUserMedia` daje gorsze zdjęcia niż natywny aparat** (rozdzielczość klatki wideo, brak HDR i nocnego trybu, niepewny flesz na iOS). Rekomenduję tryb hybrydowy z `<input capture>`.
4. **Prowizja 10% (ok. 40–60 zł) to za mało, żeby zmotywować menedżera sali**, a wypłacanie jej osobie fizycznej z pominięciem właściciela sali to ryzyko prawne. Sala potrzebuje czegoś innego: contentu marketingowego i opinii.
5. **Prawo autorskie do zdjęć należy do gości, nie do Pary Młodej**, a wizerunek z prywatnego wesela nie mieści się w wyjątku „publicznej imprezy”. Potrzebna jest jednozdaniowa licencja przy pierwszym uruchomieniu i jasna polityka wobec AI (transfer poza EOG, „zabawne” podpisy o ludziach).

Koszt AI dla 1500 zdjęć to po optymalizacji **poniżej 1–3 zł na wesele**. To nie jest problem do optymalizacji. Prawdziwe koszty i ryzyka leżą w SMS-ach, niezawodności uploadu i wsparciu w sobotę o 23:00.

---

## 1. Edge cases w przeglądarkach mobilnych

### 1.1 Kamera: `getUserMedia` vs natywny aparat

| Problem | iOS Safari | Android Chrome | Obejście |
|---|---|---|---|
| Jakość zdjęcia | Zrzut z `<video>` na `<canvas>` = rozdzielczość strumienia wideo (zwykle 1080p–4K, ale bez HDR, Deep Fusion, trybu nocnego). Na sali weselnej (słabe światło) różnica jest dramatyczna. | `ImageCapture.takePhoto()` daje pełną rozdzielczość sensora, ale jakość wciąż słabsza niż w natywnej aplikacji. | **Tryb hybrydowy** (niżej). |
| Flesz / latarka | Ograniczenie `torch` działa dopiero w nowszych wersjach iOS i nie na każdym modelu. Brak prawdziwego flesza do zdjęcia. | `applyConstraints({advanced:[{torch:true}]})` działa na większości telefonów, ale to latarka, nie flesz. | Traktować jako progressive enhancement, wykrywać przez `getCapabilities()`. Dla przedniej kamery „flesz ekranowy”: biały pełnoekranowy overlay na 150–300 ms. |
| Wybór obiektywu | iPhone z 2–3 tylnymi obiektywami zwraca kilka urządzeń w `enumerateDevices()`. `facingMode: "environment"` czasem wybiera ultraszeroki albo tele z gorszym autofokusem z bliska. | Podobnie na Samsungach/Xiaomi, etykiety urządzeń są puste do czasu nadania zgody. | Domyślnie `facingMode: {ideal:"environment"}`, bez wymuszania `deviceId`. Przełącznik obiektywów tylko jako opcja zaawansowana. |
| Uprawnienia | Safari domyślnie pyta o kamerę przy każdym nowym wejściu na stronę (ustawienie „Zapytaj”). Po odmowie nie da się ponownie wywołać promptu z JS. | Zgoda zapamiętywana per origin. Po „Blokuj” trzeba wejść w ustawienia strony. | Ekran „przed kamerą” z jednym dużym przyciskiem (prompt pojawia się po geście użytkownika). Instrukcja odblokowania per platforma, wykrywana po `NotAllowedError`. |
| Wyjście w tło | Po przełączeniu aplikacji strumień zamarza albo zostaje zatrzymany, a `<video>` pokazuje czarny ekran. | Strumień zwykle trwa, ale zjada baterię. | Na `visibilitychange`/`pagehide` zatrzymać tracki (`track.stop()`), na `pageshow`/`visible` ponownie wywołać `getUserMedia`. |
| Autoodtwarzanie | `<video>` musi mieć `playsinline muted autoplay`, inaczej otwiera się pełnoekranowy odtwarzacz. | Mniej restrykcyjne. | Zawsze te atrybuty. |
| Pamięć canvas | Safari ma twardy limit powierzchni i łącznej pamięci canvas. Duże canvasy (12–48 MP) potrafią zwrócić pusty obraz bez błędu. | Rzadziej, ale słabe telefony wyrzucają kartę z pamięci. | Skalować do maks. ok. 4000 px dłuższego boku, zwalniać canvas (`width=0`) po użyciu, używać `OffscreenCanvas`/`createImageBitmap` tam, gdzie są. |
| Przeglądarki wbudowane (in-app) | Link otwarty z Messengera, Instagrama lub Gmaila otwiera WKWebView. `getUserMedia` działa tam od iOS 14.3, ale zależnie od aplikacji bywa zablokowane. | WebView w aplikacjach (Facebook, niektóre klienty SMS) często **nie obsługuje** zgody na kamerę. Samsung Internet i przeglądarka MIUI mają własne bugi. | Wykrywać user-agenta in-app i pokazywać „Otwórz w Chrome/Safari” z instrukcją oraz przyciskiem kopiowania linku. Na Androidzie można próbować `intent://...#Intent;scheme=https;package=com.android.chrome;end`. |
| Bateria i temperatura | Ciągły podgląd kamery przez 6 godzin wesela grzeje telefon i drenuje baterię, a goście to zauważą. | To samo. | Wyłączać podgląd po 60–90 s bezczynności („Dotknij, aby wrócić do aparatu”). Nie trzymać kamery w tle. |

**Rekomendacja: tryb hybrydowy.**

- **Domyślnie** przycisk „Zrób zdjęcie” używa `<input type="file" accept="image/*" capture="environment">`. Otwiera natywny aparat systemu z pełną jakością, nocnym trybem, zoomem i fleszem. Po zrobieniu zdjęcia użytkownik wraca do PWA, gdzie odpala się animacja kokardki i pop-up. iOS przy `accept="image/*"` zwykle konwertuje HEIC do JPEG, ale backend i tak powinien obsługiwać HEIC.
- **Opcjonalnie** tryb „Aparat Memento” (`getUserMedia`) z nakładkami, licznikiem klatek i stylem „aparatu jednorazowego”. Ładniejszy marketingowo, gorszy technicznie.
- Test A/B w pilotażu: odsetek gości, którzy zrobili ≥1 zdjęcie, oraz ocena jakości przez Parę Młodą.

Dodatkowe pułapki przy zdjęciach:
- **EXIF**: zrzut przez canvas usuwa EXIF, w tym `DateTimeOriginal` i orientację. Czas wykonania trzeba zapisać po stronie klienta jako osobne pole (`captured_at` z `Date.now()`) **oraz** czas odbioru na serwerze, bo zegary telefonów potrafią być przestawione. Przy `<input capture>` EXIF zostaje. Orientację trzeba obsłużyć w workerze (`sharp().rotate()`), a GPS usunąć z kopii udostępnianych.
- **Rozmiar pliku**: 12–48 MP z nowych telefonów to 3–12 MB. Na słabym LTE na sali za miastem to dużo. Kompresja po stronie klienta do ok. 3000–4000 px i JPEG q≈0.85 daje 1,5–3 MB bez widocznej straty dla zdjęć z wesela. Oryginał bez kompresji można zrobić opcją „Wysoka jakość (Wi-Fi)”.

### 1.2 Kolejka offline: IndexedDB i (brak) Background Sync na iOS

**Fakty:**
- **Background Sync, Periodic Background Sync i Background Fetch działają tylko w przeglądarkach opartych na Chromium.** Safari (a więc każda przeglądarka na iOS, bo wszystkie używają WebKita) ich nie ma. Firefox też nie.
- iOS zawiesza JS karty w tle po kilku–kilkunastu sekundach. Trwający `fetch` może zostać przerwany w połowie.
- **ITP w Safari**: dane zapisane przez skrypty (IndexedDB, localStorage, Cache) mogą zostać usunięte po 7 dniach bez interakcji użytkownika z witryną. Na samo wesele to nie problem, ale jeśli gość robi zdjęcia offline, a potem nie otwiera linku przez tydzień, dane przepadną.
- **PWA dodana do ekranu głównego na iOS ma osobny magazyn danych niż Safari.** Kolejka zapisana w Safari jest niewidoczna w PWA i odwrotnie. Dlatego **nie zachęcać gości do „Dodaj do ekranu głównego”**. Dla gościa to strona, nie aplikacja.
- Limity miejsca: nowsze wersje Safari dają originom dużo więcej miejsca niż dawniej, ale przy małej ilości wolnego miejsca system czyści dane bez pytania. `navigator.storage.persist()` warto wywołać, choć na iOS nie daje gwarancji.
- `navigator.onLine` i zdarzenie `online` kłamią przy „sieci bez internetu” (Wi-Fi sali z portalem logowania, LTE z jedną kreską).

**Projekt kolejki odpornej na iOS:**

1. **Zapis natychmiastowy**: po zrobieniu zdjęcia zapis `Blob` + metadane (`client_uuid`, `captured_at`, `status: pending`) do IndexedDB **zanim** zacznie się animacja. Animacja maskuje czas zapisu.
2. **Upload od razu, na pierwszym planie**: nie czekać na „stabilne połączenie”. Próbować od razu, z timeoutem (np. 20–30 s) i exponential backoff z jitterem (2 s, 5 s, 15 s, 60 s…).
3. **Wyzwalacze wznowienia**: `visibilitychange → visible`, `pageshow`, `online`, `focus`, timer co 30 s, gdy strona jest widoczna, oraz każde zrobienie kolejnego zdjęcia. Ponowne otwarcie linku z SMS-a (ten sam origin) wznawia kolejkę.
4. **Idempotencja**: `client_uuid` generowany na telefonie jest kluczem idempotencji na serwerze. Ponowny upload tego samego zdjęcia nie tworzy duplikatu i nie zjada limitu.
5. **Małe porcje**: przy słabym zasięgu jeden plik 3 MB może nigdy nie przejść. Dla plików >5 MB stosować multipart/resumable upload (S3 multipart obsługiwany przez R2) albo po prostu agresywniej kompresować.
6. **Widoczny stan kolejki**: plakietka „3 zdjęcia czekają na wysłanie” plus prośba „Nie zamykaj tej karty, wyślemy je, gdy złapiesz zasięg”. Na końcu wesela (np. o 2:00) SMS przypominający: „Masz niewysłane zdjęcia? Otwórz link, a dokończymy wysyłkę”. Serwer wie, ile zdjęć zarezerwowano, a ile dotarło (patrz 2.3).
7. **Android jako bonus**: tam, gdzie jest Background Sync, zarejestrować `sync` w Service Workerze jako dodatkową warstwę, nie jako jedyny mechanizm.
8. **Kopia bezpieczeństwa (opcjonalnie)**: przy trybie `<input capture>` zdjęcie nie trafia do rolki aparatu. Można dać przycisk „Zapisz też u mnie” (Web Share API z plikiem → „Zapisz obraz”). To też buduje sympatię gościa.

### 1.3 Contact Picker API

- **Działa:** Chrome na Androidzie (od wersji 80), na HTTPS, wywołane gestem użytkownika. Zwraca imię/nazwisko i numery (`navigator.contacts.select(['name','tel'], {multiple:true})`).
- **Nie działa:** iOS Safari (tylko za flagą w Ustawieniach → Safari → Zaawansowane → Feature Flags, czego nikt nie włączy), desktop (żadna przeglądarka), Firefox.

**Fallbacki, w kolejności skuteczności dla Pary Młodej:**

1. **Wklej listę / import arkusza**: para młoda **prawie zawsze ma listę gości w Excelu lub Google Sheets** (do rozsadzenia i zaproszeń). Pole „wklej z Excela” z inteligentnym parsowaniem kolumn (imię, nazwisko, telefon) i importem CSV/XLSX. To powinna być **ścieżka główna na desktopie i iOS**, a nie fallback.
2. **Import vCard (.vcf)**: z iCloud.com (Kontakty → zaznacz → Eksportuj vCard), z macOS Kontakty, z Google Contacts. Instrukcja krok po kroku ze zrzutami ekranu.
3. **Contact Picker** tam, gdzie działa (Android Chrome), z wykrywaniem `'contacts' in navigator`.
4. **Ręczne dodawanie** z autouzupełnianiem i szybkim „Dodaj osobę towarzyszącą”.
5. **Samorejestracja gości** jako tryb dodatkowy: QR na stołach → gość wpisuje imię → dostaje token. Rozwiązuje to problem gości bez numeru na liście (osoby towarzyszące, dzieci, goście z zagranicy) i jest **planem B, gdy SMS-y nie dojdą**.

Przy imporcie: normalizacja numerów do E.164 (`libphonenumber-js`), deduplikacja (ten sam numer u dwóch osób, np. para gości z jednym telefonem), ostrzeżenie o numerach zagranicznych (inna cena SMS).

### 1.4 Dostarczalność SMS (ryzyko pominięte w specyfikacji)

- Polskie przepisy o zwalczaniu nadużyć w komunikacji elektronicznej sprawiły, że operatorzy filtrują SMS-y z linkami wyglądającymi na phishing. **SMS od nieznanego nadawcy z linkiem i prośbą o kliknięcie to dokładnie wzorzec phishingu**, przed którym ostrzegają kampanie CERT Polska i banki. Starsi goście, czyli ci, na których atrybucji parze najbardziej zależy, mogą go zignorować.
- Działania:
  - Zarejestrowany nadawca alfanumeryczny (np. „AniaTomek” albo „Memento”) w SMSAPI, z weryfikacją.
  - Własna, krótka i czytelna domena (`memento.pl/w/...`), **bez skracaczy** typu bit.ly.
  - Treść z imionami Pary Młodej, zaprojektowana z myślą o zaufaniu: „Ania i Tomek zapraszają Cię do wspólnego albumu z wesela. Twój osobisty link: …”.
  - **SMS „rozgrzewkowy”** kilka dni przed weselem od Pary Młodej albo wzmianka na zaproszeniu lub stronie ślubnej: „W dniu ślubu dostaniesz od nas link do albumu”.
  - Opcja „wyślij ze swojego telefonu”: generowanie linków `sms:` do wysłania przez Parę osobiście (wyższe zaufanie, zero kosztu, ale ręcznie po jednym).
  - Raporty doręczeń (DLR) z bramki widoczne w panelu: „12 SMS-ów niedoręczonych, sprawdź numery”.
- Koszt: rzędu 0,10–0,20 zł za SMS, czyli 15–40 zł na wesele (150 gości + przypomnienie). To **większy koszt zmienny niż AI**.

### 1.5 Macierz testów na Fazę 1 (minimum)

- iPhone: jeden starszy z najstarszym wspieranym iOS (np. iPhone 8/SE2) i jeden aktualny. Safari, Chrome iOS, link z aplikacji Wiadomości, link z WhatsApp/Messengera.
- Android: Samsung (One UI + Samsung Internet), Xiaomi (MIUI/HyperOS, agresywne zabijanie kart w tle), Pixel/Motorola (czysty Android). Chrome, link z domyślnej aplikacji SMS.
- Scenariusze: odmowa zgody na kamerę, tryb samolotowy w trakcie robienia 10 zdjęć, zamknięcie karty z niewysłaną kolejką, słabe LTE (throttling w DevTools to za mało, trzeba przetestować w piwnicy lub hali), 2 godziny ciągłego użycia (bateria/temperatura), tryb niskiego zużycia energii na iOS.

---

## 2. Bezpieczeństwo i nadużycia przy zasadzie „zero logowania”

### 2.1 Model zagrożeń: co jest realnym ryzykiem

| Zagrożenie | Prawdopodobieństwo | Uwagi |
|---|---|---|
| Zgadywanie tokenów | Pomijalne przy 128 bitach losowości | NanoID 21 znaków ≈ 126 bitów. Nie da się tego zgadnąć, ale i tak warto rate-limitować błędne próby. |
| **Wyciek / przekazanie linku** | **Wysokie** | Gość przekazuje link na grupie rodzinnej, robi zrzut ekranu, link trafia do logów, nagłówka Referer albo historii przeglądarki. Skutek: ktoś obcy robi zdjęcia „jako Wujek Marek” (zatrucie atrybucji) albo zjada limit. |
| Spam / zalanie storage | Średnie | Skrypt z wyciekniętym tokenem wysyła tysiące plików lub pliki 500 MB. |
| Treści nieodpowiednie | Średnie | Żart gościa, nagość, zdjęcia niezwiązane z weselem. Krytyczne, jeśli w planach jest „ściana zdjęć” na rzutniku. |
| **Nadużycie bramki SMS** | **Średnie, ale kosztowne** | Konto Pary Młodej (albo bot) importuje 5000 numerów i wysyła SMS-y na Twój koszt. Do tego SMS pumping na endpoincie OTP. |
| Wyciek danych z panelu | Średnie | Panel zawiera numery telefonów wszystkich gości, czyli dane osobowe osób trzecich. |
| Publiczny bucket / zgadywalne URL-e zdjęć | Wysokie, jeśli się o tym zapomni | Częsty błąd w MVP. |

### 2.2 Tokeny i sesja gościa

1. **Generowanie**: `crypto.randomBytes(16)` → base64url (22 znaki) albo NanoID 21. **W bazie trzymać tylko hash** (SHA-256) tokenu, nie sam token. Wyciek bazy nie daje wtedy dostępu do uploadu.
2. **Token w fragmencie, nie w query string**: `memento.pl/w/ania-tomek#t=XXXX`. Fragment nie trafia do logów serwera, CDN ani nagłówka Referer. JS przy starcie:
   - wymienia token na **sesję** (`POST /api/guest/session` → cookie `HttpOnly; Secure; SameSite=Lax`, ważne np. do końca okna wydarzenia),
   - czyści URL przez `history.replaceState`,
   - dodatkowo `Referrer-Policy: no-referrer`.
   Ponowne kliknięcie w SMS po prostu odświeża sesję.
3. **Miękkie wiązanie z urządzeniem**: pierwsze użycie tokenu zapisuje „odcisk” urządzenia (losowy `device_id` w IndexedDB + przybliżony UA). Drugie i kolejne urządzenie **jest dozwolone** (gość zmienia Safari na Chrome, pożycza telefon), ale:
   - ponad np. 3 urządzenia na token → blokada i prośba o kontakt z Parą Młodą,
   - Para widzi w panelu „Link Marka użyto na 2 urządzeniach” i może **jednym kliknięciem unieważnić token i wysłać nowy**.
   Twarde wiązanie z urządzeniem zabije konwersję. Miękkie plus widoczność wystarczy.
4. **Okno czasowe**: tokeny aktywne np. od 2 h przed ceremonią do 24–48 h po niej (goście dosyłają zdjęcia rano). Poza oknem tylko podgląd lub nic.

### 2.3 Upload: jedno miejsce kontroli zamiast „gołych” presigned URL

Uwaga techniczna: **Cloudflare R2 nie obsługuje presigned POST z polityką** (`content-length-range`), którą w S3 ogranicza się rozmiar pliku. Presigned PUT na R2 nie egzekwuje twardo maksymalnego rozmiaru.

**Rekomendacja: upload przez Cloudflare Worker z bindingiem R2** zamiast presigned URL:

```
Telefon ──PUT /api/upload (cookie sesji, nagłówek Idempotency-Key = client_uuid)──▶ Worker
  Worker: 1. weryfikuje sesję gościa i okno czasowe
          2. atomowo rezerwuje slot w limicie (UPDATE guests SET used = used + 1 WHERE used < limit RETURNING …)
          3. sprawdza Content-Length ≤ 15 MB i magic bytes (FF D8 FF / HEIC ftyp)
          4. streamuje body do R2: events/{event_id}/raw/{guest_id}/{photo_id}.jpg  (klucz nadaje serwer)
          5. zapisuje rekord photos(status='uploaded') i wrzuca wiadomość do Queue
          6. przy błędzie zwalnia slot
```

Zalety: limity, rozmiar, typ, idempotencja i rate limiting w jednym miejscu, bez egressu i bez dodatkowego serwera. Worker przyjmuje body do 100 MB na planach płatnych, więc zdjęcia mieszczą się z dużym zapasem.

Jeśli zostajecie przy presigned URL (np. S3): klucz obiektu **zawsze nadaje serwer**, ważność 5 min, podpisany `Content-Type` i `Content-Length`, a po uploadzie **weryfikacja w workerze** (HEAD na obiekcie, dekodowanie przez `sharp`), przy czym limit naliczany jest po potwierdzeniu, a nie przy wydaniu URL-a. Rezerwacje wygasające po 15 min.

### 2.4 Rate limiting: uwaga na NAT sali

- **Na token / sesję**: np. burst 10 zdjęć, potem 1 na 3 s. Człowiek nie robi szybciej, a skrypt zostaje zatrzymany.
- **Na wydarzenie**: twardy limit łącznej liczby zdjęć i GB (np. 150 gości × 50 klatek + 20% zapasu).
- **Per IP ostrożnie**: goście na Wi-Fi sali albo za CGNAT operatora mają **ten sam adres IP**. Agresywny limit per IP zablokuje całe wesele. Limit per IP tylko dla **nieudanych** prób tokenu (np. 20/min) i ewentualnie Cloudflare Turnstile w trybie niewidocznym po przekroczeniu.
- **WAF**: Cloudflare przed wszystkim, reguły na `/api/*` i blokada krajów, z których nie oczekujecie ruchu (opcjonalnie).

### 2.5 Moderacja i treści

- W kroku AI dodać pole `content_flag: "ok" | "nsfw" | "nie_weselne"`. Koszt jest praktycznie zerowy, bo to ta sama odpowiedź modelu.
- Zdjęcia oflagowane nie trafiają do galerii widocznej dla innych ani na ewentualną „ścianę zdjęć”. Para Młoda je widzi i decyduje.
- Para ma przycisk „ukryj zdjęcie” i „zablokuj gościa”.

### 2.6 Panel Pary Młodej i SMS

- **Logowanie**: magic link e-mailem jako domyślny (tańszy, odporny na SMS pumping). SMS OTP opcjonalnie, z Turnstile i limitem prób na numer i IP.
- **Anty-nadużycie SMS**:
  - wysyłka **dopiero po opłaceniu pakietu**,
  - limit gości na pakiet (np. 200) i tylko numery +48 domyślnie (zagraniczne za dopłatą lub po weryfikacji),
  - **stała treść SMS z szablonu**: Para może zmienić imiona i godzinę, ale nie wstawić dowolnego tekstu ani URL-a, inaczej staniecie się darmową bramką do spamu lub phishingu,
  - dzienny limit SMS na całe konto platformy z alertem.
- **Dostęp do zdjęć**: bucket prywatny, miniatury i oryginały serwowane przez krótkotrwałe podpisane URL-e albo Worker sprawdzający sesję. ID zdjęć to UUID, nie liczby po kolei.
- **Udostępnianie galerii gościom po weselu** (naturalna funkcja, na którą będzie popyt): osobny link tylko do odczytu, z możliwością wyłączenia przez Parę.

---

## 3. Optymalizacja AI Sortera (1500 zdjęć / wesele)

### 3.1 Najpierw liczby: AI nie jest drogie

Rachunek rzędu wielkości dla jednego zdjęcia:
- miniatura 512 px na dłuższym boku: ok. 250–350 tokenów obrazu u większości dostawców (Gemini liczy ok. 258 tokenów za mały obraz, Claude ok. szer.×wys./750),
- prompt systemowy: ok. 300–500 tokenów (z cache'owaniem promptu prawie darmowy),
- odpowiedź JSON: ok. 80–120 tokenów.

**1500 zdjęć ≈ 0,6–1,2 mln tokenów wejścia i ok. 0,15 mln tokenów wyjścia.** W modelach klasy „Flash-Lite / Flash / Haiku / mini” to łącznie **od kilkudziesięciu groszy do kilku złotych na wesele**, a z Batch API (zwykle −50%) jeszcze mniej.

Pułapka: **GPT-4o-mini nie jest tani dla obrazów.** OpenAI nalicza dla niego wielokrotnie więcej tokenów za obraz niż dla 4o, tak że koszt obrazu wychodzi podobnie. Przed wyborem modelu policzcie koszt *na obraz*, a nie na token.

Wniosek: optymalizacja kosztu API to sprawa drugorzędna. Ważniejsze są **jakość podpisów, bezpieczeństwo treści i przepustowość**.

### 3.2 Rekomendowany pipeline

```
[Upload] → R2 raw/ → Queue "photo.uploaded"
   │
   ▼
[Etap 1: Worker obrazowy, natychmiast, bez AI]           koszt ≈ 0
   • sharp/libvips: auto-rotacja EXIF, miniatura 512 px (AI) + 1600 px (galeria, WebP/AVIF)
   • usunięcie GPS z kopii udostępnianych
   • perceptual hash (dHash/pHash 64-bit)
   • ostrość (wariancja Laplasjanu), jasność → flaga "rozmazane/za ciemne"
   • zapis do photos: phash, sharpness, width, height, captured_at
   │
   ▼
[Etap 2: Deduplikacja / klastrowanie]                    koszt ≈ 0
   • ten sam gość + |Δt| < 15 s + Hamming(phash) ≤ 10 → ten sam klaster "seria"
   • w klastrze wybór "najlepszego" (ostrość × jasność × rozdzielczość)
   • AI analizuje tylko reprezentanta klastra, reszta dziedziczy tagi
   │
   ▼
[Etap 3: Vision LLM, mikro-batche]                       koszt: grosze
   • co 5–10 min (live) albo raz po weselu (Batch API, −50%)
   • 4–8 miniatur w JEDNYM zapytaniu (ten sam gość, kolejne zdjęcia) → wspólny prompt,
     spójniejsze tytuły dla sekwencji, mniej narzutu
   • Structured Outputs, schemat ze ścisłymi enumami
   │
   ▼
[Etap 4: Nazwa eksportowa, deterministycznie w kodzie, przy eksporcie]
   {Imie_Goscia}_{tytul}_{HH-MM}_{nn}.jpg, transliteracja, unikalność
```

### 3.3 Schemat odpowiedzi i kontrola halucynacji

```json
{
  "photo_index": 0,
  "scene_category": "parkiet",
  "people_count_bucket": "3-5",
  "tags": ["taniec", "noc", "swiatla"],
  "title_pl": "Trio na parkiecie",
  "content_flag": "ok",
  "quality_hint": "dobre"
}
```

- `scene_category` jako **zamknięty enum** dopasowany do przebiegu polskiego wesela: `przygotowania, ceremonia, wyjscie_z_kosciola, zyczenia, pierwszy_taniec, para_mloda, portret_grupowy, stoly_jedzenie, tort, parkiet, oczepiny, dekoracje_sala, plener, dzieci, inne`.
- `people_count_bucket` w przedziałach (`0, 1, 2, 3-5, 6+`). Dokładna liczba z LLM jest niewiarygodna.
- `tags` z **listy dozwolonych** (np. 60–100 tagów). Swobodne tagi są bezużyteczne do filtrowania.
- `title_pl`: maks. 5 słów, **zakaz imion i określeń osób** („wujek”, „pijany”, „gruby” itd.). Model nie wie, kto jest na zdjęciu. Imię w nazwie pliku to **autor**, wstawiany przez kod, nie przez AI. Bez tego dostaniecie `Wujek_Marek_...` na zdjęciu, na którym Wujka Marka nie ma, a on je zrobił.
- **Ton humoru**: domyślnie „ciepły i neutralny”, humor jako opcja włączana przez Parę. Podpis typu „Ostatni zawodnik przy barze” na zdjęciu konkretnej cioci to realne ryzyko obrazy i złej opinii o produkcie. Do tego filtr słów zakazanych na wyjściu i fallback do `{scena}_{nn}`.
- Walidacja JSON po stronie kodu, a przy błędzie retry z temperaturą 0, potem fallback.

### 3.4 Wyszukiwanie: embeddingi zamiast samych tagów (Faza 3+)

Zamiast polegać tylko na tagach od LLM, warto policzyć **embedding obrazu** (otwarty model typu CLIP/SigLIP na CPU w workerze, ok. 1500 zdjęć w kilka minut, koszt praktycznie zerowy). Daje to wyszukiwanie tekstem („tort”, „babcia tańczy”, „zachód słońca”) bez predefiniowanych tagów oraz lepsze klastrowanie scen. `pgvector` w Postgresie (Supabase/Neon) wystarczy.

**Czego NIE robić w MVP: rozpoznawania twarzy** („pokaż zdjęcia, na których jestem”). To przetwarzanie danych biometrycznych (art. 9 RODO), wymaga wyraźnej zgody **każdej** osoby na zdjęciach, w tym dzieci. Wykrywanie, że twarz jest na zdjęciu (bez identyfikacji), jest bezpieczniejsze, ale i tak niepotrzebne w MVP.

### 3.5 Przepustowość i eksport

- **Szczyt ruchu**: pierwszy taniec i oczepiny, kiedy 100 osób robi zdjęcia w tej samej minucie. Kolejka absorbuje szczyt, worker przetwarza ze stałą współbieżnością, a limity API dostawcy AI nie są problemem przy mikro-batchach.
- **Gdzie uruchomić `sharp`**: Cloudflare Workers nie uruchomią natywnego `sharp`/libvips. Opcje: mały kontener (Fly.io / Railway / Hetzner) z Node+sharp lub Python+pyvips konsumujący kolejkę, albo Cloudflare Images do transformacji. Rekomenduję kontener: tańszy przy wolumenie i daje miejsce na pHash i embeddingi.
- **Paczki ZIP**: 1500 × 2–3 MB = 3–5 GB. **Nie budować ZIP-a w pamięci funkcji serverless.** Opcje:
  - zadanie w tle w kontenerze, które streamuje ZIP do R2 i wysyła link (podział na części per gość lub co 2 GB),
  - albo ZIP składany **w przeglądarce** strumieniowo (np. `client-zip` + File System Access API / StreamSaver), bez kosztu serwera i egressu z R2.
- **Nazwy plików**: transliteracja polskich znaków (`ą→a`, `ł→l`) albo ZIP z flagą UTF-8. Starsze rozpakowywacze w Windows psują nazwy z polskimi znakami. Godzina w formacie `HH-MM` (dwukropek jest niedozwolony w nazwach plików Windows). Numer kolejny dla unikalności.

---

## 4. Krytyka modelu biznesowego B2B2C

### 4.1 Prowizja 10% dla menedżera sali: dlaczego to za mało i źle ukierunkowane

- **Kwota**: 10% od 399–599 zł to **40–60 zł za wesele**. Menedżer sali obraca wydarzeniami za kilkadziesiąt do ponad stu tysięcy złotych i ma relacje z fotografami, DJ-ami i florystami, gdzie polecenia są warte więcej. 50 zł nie zmieni jego zachowania.
- **Łączny koszt kanału**: −10% dla pary i 10% dla menedżera to **20% przychodu** za każde wesele z kanału, plus koszt obsługi rozliczeń.
- **Kto dostaje pieniądze**: wypłata prowizji **osobie fizycznej (menedżerowi) bez wiedzy właściciela sali** to:
  - problem podatkowy (rozliczanie PIT, umowy, faktury, przy kwotach po 50 zł koszt administracyjny przewyższa prowizję),
  - ryzyko prawne: przyjmowanie korzyści przez osobę zatrudnioną w firmie w zamian za preferowanie dostawcy może podpadać pod **łapownictwo menedżerskie (art. 296a k.k.)**, a na pewno grozi konfliktem z właścicielem sali, jeśli wyjdzie na jaw. Do konsultacji z prawnikiem.
  - **Rekomendacja: umowa partnerska z salą jako firmą** (B2B, faktura raz na kwartał), transparentna dla Pary Młodej.

**Co naprawdę motywuje salę (propozycje do walidacji w rozmowach z Fazy 1):**

1. **Content marketingowy**: sala dostaje (za zgodą, patrz 4.3) wybrane zdjęcia sali, dekoracji, stołów i plenerów z każdego wesela. To dla nich realna wartość na Instagram i do oferty. Dla Was koszt zerowy, bo AI już taguje `dekoracje_sala` i `plener`.
2. **White-label / co-branding**: „Album weselny Sali Zacisze, powered by Memento”, czyli logo sali w aplikacji gościa i w SMS. Sala dodaje „cyfrowy album dla gości w cenie” do swojego pakietu i wyróżnia się na tle konkurencji.
3. **Model hurtowy (reseller)**: sala kupuje pakiety np. 10 sztuk po 199–249 zł i wlicza je w cenę pakietu weselnego albo odsprzedaje. Daje to Wam przewidywalny przychód **przed sezonem** (ważne przy sezonowości), a sali marżę, którą kontroluje.
4. **Opinie**: po weselu prośba do Pary o opinię Google dla sali i dla Memento (jeden ekran po pobraniu zdjęć).
5. **Wedding plannerzy** to inny segment: działają prowizyjnie, a 15–20% jest u nich normą. Dla nich prowizja ma sens.

### 4.2 Ryzyka operacyjne

- **Wydarzenie jednorazowe i nieodwracalne.** Awaria w sobotę o 21:00 to zdjęcia stracone na zawsze i najgorsza możliwa opinia, którą usłyszy kilkuset gości. Wymaga to:
  - planu B na miejscu: **wspólny QR na stołach z samorejestracją** zawsze aktywny jako awaryjny,
  - monitoringu w dniu wesela (alert, gdy wydarzenie ma 0 uploadów godzinę po starcie),
  - dyżuru wsparcia w soboty (sezon maj–wrzesień),
  - testu linku przez Parę Młodą tydzień przed weselem („Wyślij SMS testowy do siebie”).
- **Sezonowość**: większość wesel w Polsce odbywa się od maja do września. Sprzedaż trzeba prowadzić z dużym wyprzedzeniem, bo pary kupują dodatki miesiące wcześniej, a przychód przychodzi falami. Pakiety hurtowe dla sal (4.1 pkt 3) wygładzają cashflow.
- **Adopcja przez gości**: atrybucja działa tylko wtedy, gdy goście klikną SMS. Grupy ryzyka: starsi (podejrzliwość wobec linków), goście z zagranicy (numery spoza PL), dzieci i nastolatki bez numeru na liście. KPI pilotażu: % gości z ≥1 zdjęciem (cel: >40%) i mediana zdjęć na aktywnego gościa.
- **Limit 30–50 klatek** to świetny element emocjonalny („aparat jednorazowy”), ale musi być egzekwowany po stronie serwera (2.3), a Para powinna móc dodać klatki konkretnemu gościowi albo całemu wydarzeniu w trakcie.
- **Cena 399–599 zł**: przed Fazą 1 sprawdźcie aktualne ceny konkurencji (galerie QR są zwykle wyraźnie tańsze). Uzasadnienie wyższej ceny musi być widoczne w demo: atrybucja + AI + paczki per gość. Rozważcie progi: „Podstawowy” (QR + galeria), „Premium” (SMS + atrybucja + AI), dopłata za gości ponad limit.
- **Prawo konsumenckie**: Para Młoda to konsument, więc obowiązuje 14-dniowe prawo odstąpienia od umowy o usługę cyfrową. Potrzebna jest zgoda na rozpoczęcie świadczenia przed upływem terminu (checkbox przy zakupie). Komunikowanie „−10%” z kodem warto sprawdzić pod kątem dyrektywy Omnibus (informacja o najniższej cenie z 30 dni), bo zakres stosowania do kodów indywidualnych bywa różnie interpretowany.

### 4.3 RODO, wizerunek i prawo autorskie

**a) Role i podstawy przetwarzania**
- Para Młoda przetwarzająca dane gości do celów prywatnych może korzystać z **wyjątku dla czynności czysto osobistych** (art. 2 ust. 2 lit. c RODO). **Memento nie korzysta z tego wyjątku**, bo motyw 18 RODO wprost wskazuje, że dostawcy narzędzi do takich czynności podlegają RODO.
- Najczystszy model: **Memento jako administrator** danych przetwarzanych w ramach usługi (numery, imiona, tokeny, metadane, zdjęcia na serwerach), z podstawą w **prawnie uzasadnionym interesie** (art. 6 ust. 1 lit. f) dla świadczenia usługi, o którą prosi Para i z której gość dobrowolnie korzysta. Ostateczną kwalifikację ról (administrator vs podmiot przetwarzający) trzeba skonsultować z prawnikiem od RODO przed startem płatnym.
- **Obowiązek informacyjny z art. 14**: numery gości trafiają do Was od Pary, nie od gości. Pierwszy SMS (albo pierwszy ekran po kliknięciu) musi zawierać informację, kto przetwarza dane, w jakim celu i link do polityki prywatności. Krótko, ale obowiązkowo.
- **Minimalizacja i retencja**: tylko imię (nazwisko opcjonalnie) i telefon. **Numery telefonów usuwać automatycznie np. 30 dni po weselu.** Zdjęcia przechowywać przez określony czas (np. 12 miesięcy), potem usunąć albo przedłużyć za dopłatą. Retencję komunikować w ofercie.
- **Umowy powierzenia (DPA)** z: Cloudflare, Supabase/Neon, SMSAPI, dostawcą AI, operatorem płatności.

**b) Prawo autorskie do zdjęć (pominięte w specyfikacji)**
- Autorem i właścicielem praw autorskich do zdjęcia jest **gość, który je zrobił**, a nie Para Młoda ani Memento.
- Potrzebna jest **jednozdaniowa licencja przy pierwszym uruchomieniu aparatu** (zero tarcia, jeden przycisk „Zaczynamy”): *„Robiąc zdjęcia, przekazujesz je Ani i Tomkowi i udzielasz im nieodpłatnej, bezterminowej licencji na ich użytek prywatny. Memento przechowuje je wyłącznie w celu świadczenia usługi. [Regulamin]”*.
- Użycie zdjęć przez **salę weselną w marketingu** (4.1 pkt 1) wymaga **osobnej licencji od autora**, czyli checkboxa opcjonalnego, domyślnie odznaczonego.

**c) Wizerunek gości**
- Art. 81 prawa autorskiego wymaga zgody na **rozpowszechnianie** wizerunku. Wyjątek dla osób stanowiących szczegół całości (np. zgromadzenia, publicznej imprezy) **co do zasady nie obejmuje prywatnego wesela**.
- Prywatna galeria dla Pary Młodej to nie rozpowszechnianie. Galeria udostępniona wszystkim gościom to obszar szary (zamknięty krąg), raczej akceptowalny. **Publikacja przez salę na Instagramie zdjęć z rozpoznawalnymi gośćmi wymaga ich zgody.** Praktyczne rozwiązanie: sala dostaje tylko zdjęcia z kategorii `dekoracje_sala` / `plener` bez rozpoznawalnych osób (filtr AI + ręczna akceptacja Pary).
- **Dzieci** pojawiają się na każdym weselu. Bez rozpoznawania twarzy, bez publikacji zewnętrznej, kategoria `dzieci` wyłączona z materiałów dla sali.

**d) AI a RODO**
- Wysyłanie zdjęć gości do dostawcy AI to przetwarzanie przez podmiot trzeci, często z **transferem poza EOG**. Wybierać endpointy z rezydencją danych w UE (np. Vertex AI w regionie europejskim lub analogiczne opcje innych dostawców), z umową DPA i **wyłączonym trenowaniem na danych**. Wpisać to do polityki prywatności.
- Wysyłać tylko miniatury 512 px bez EXIF (mniej danych = mniejsze ryzyko).
- Podpisy generowane przez AI dotyczące ludzi to ryzyko naruszenia dóbr osobistych (patrz 3.3), dlatego domyślnie neutralny ton i zakaz opisywania osób.

**e) SMS a marketing**
- SMS z linkiem wysyłany w imieniu Pary to komunikat usługowy, nie marketing. **Nie dodawajcie do niego treści promujących Memento** („Załóż własny album na memento.pl!”). Od wejścia w życie Prawa komunikacji elektronicznej marketing bezpośredni przez SMS wymaga uprzedniej zgody odbiorcy, a goście jej nie wyrazili. Branding „Memento” jako nazwa nadawcy lub domeny jest w porządku. Wezwanie do zakupu już nie. Viralowy CTA dla gości umieśćcie **w aplikacji po zrobieniu zdjęcia**, nie w SMS.

---

## 5. Rewizja stacku technologicznego

| Obszar | W specyfikacji | Rekomendacja | Dlaczego |
|---|---|---|---|
| Aplikacja gościa | Next.js lub React+Vite | **Vite + React (albo Preact) jako osobna, lekka SPA**, cel <100 KB JS gzip | Pierwsze ładowanie na słabym LTE na sali. Bez SSR, Lottie ładowane leniwie albo zastąpione animacją CSS. |
| Panel Pary + strona marketingowa | jw. | Next.js (App Router) | SEO dla marketingu, wygoda dashboardu. Może współdzielić komponenty z aplikacją gościa w monorepo. |
| API | FastAPI lub Node | **TypeScript wszędzie: Hono na Cloudflare Workers** (upload, sesje, panel API) | Jeden język, upload blisko R2, brak egressu, darmowy WAF/rate limiting. FastAPI dodaje drugi język bez zysku. |
| Przetwarzanie obrazów i AI | Celery/Redis lub CF Queues / Inngest | **Cloudflare Queues → kontener Node+sharp (lub Python+pyvips)** | Workers nie uruchomią sharp. Kontener za kilkadziesiąt zł/mies. obsłuży dziesiątki wesel równolegle. |
| Baza | Postgres (Supabase/Neon) | Bez zmian, plus `pgvector` | Supabase daje też Auth (magic link) i panel. Uwaga na pulę połączeń z Workers: Hyperdrive albo driver HTTP Neon. |
| Storage | R2 + presigned URL | R2 + **upload przez Worker** (2.3) | Twarde limity rozmiaru i atomowe limity zdjęć. |
| Animacje | Framer Motion / Lottie | CSS + jedna mała animacja Lottie/canvas-confetti | Framer Motion jest za ciężki dla aplikacji gościa. |
| Płatności | Stripe / P24 | Stripe z BLIK i P24 jako metodami | Jedna integracja, polskie metody płatności. |

### Szkic schematu bazy (rozszerzenie listy tabel ze specyfikacji)

```sql
create table events (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  couple_names text not null,
  event_date date not null,
  starts_at timestamptz not null,
  upload_window_start timestamptz not null,
  upload_window_end timestamptz not null,
  photo_limit_per_guest int not null default 40,
  event_photo_cap int not null,
  thank_you_template text not null,
  humor_mode boolean not null default false,
  retention_until date not null,
  partner_id uuid references partners(id),
  status text not null default 'draft'  -- draft|paid|live|closed|deleted
);

create table guests (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  first_name text not null,
  last_name text,
  phone_e164 text,                       -- czyszczone po retencji
  token_hash bytea unique not null,      -- SHA-256 tokenu, nigdy surowy token
  token_revoked_at timestamptz,
  source text not null,                  -- contact_picker|csv|vcf|manual|self_registered
  photos_reserved int not null default 0,
  photo_limit_override int,
  devices_seen int not null default 0,
  first_seen_at timestamptz
);

create table photos (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  guest_id uuid not null references guests(id),
  client_uuid uuid not null,             -- klucz idempotencji
  r2_key text not null,
  bytes int, width int, height int,
  captured_at_client timestamptz,
  received_at timestamptz not null default now(),
  status text not null default 'uploaded', -- uploaded|processed|failed|hidden
  phash bigint,
  sharpness real,
  cluster_id uuid,
  is_cluster_best boolean,
  ai jsonb,                              -- scene_category, tags, title_pl, content_flag…
  embedding vector(512),
  unique (guest_id, client_uuid)
);

create table partners (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                    -- venue|planner
  company_name text not null,
  nip text,
  referral_code text unique not null,
  couple_discount_pct int not null,
  commission_pct int not null,
  marketing_content_opt_in boolean not null default false
);

create table commissions (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references partners(id),
  event_id uuid not null references events(id),
  amount_gross_pln numeric(10,2) not null,
  status text not null default 'pending' -- pending|approved|paid|void (np. po odstąpieniu)
);

create table sms_messages (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id),
  guest_id uuid references guests(id),
  kind text not null,                    -- invite|reminder|test
  provider_id text,
  scheduled_at timestamptz,
  status text not null,                  -- queued|sent|delivered|failed
  cost_pln numeric(6,3)
);

create table consents (                  -- audyt licencji/zgód gościa
  id uuid primary key default gen_random_uuid(),
  guest_id uuid not null references guests(id),
  kind text not null,                    -- photo_license|venue_marketing
  version text not null,
  granted_at timestamptz not null default now()
);
```

---

## 6. Zmiany w planie faz

**Faza 1 (tydz. 1–2): prototyp i walidacja.** Bez zmian w celu, z poprawkami:
- Prototyp **obu** trybów aparatu (natywny `<input capture>` i `getUserMedia`) oraz kolejki IndexedDB, nie tylko UI.
- Macierz urządzeń z 1.5, w tym scenariusz „zamknięta karta na iOS”.
- Rozmowy z salami: zamiast pytać „czy 10% jest atrakcyjne”, przetestować **trzy oferty**: prowizja, content + co-branding, pakiet hurtowy. Pytać, za co zapłaciliby z góry.
- Test dostarczalności i klikalności SMS na 20–30 znajomych (zwłaszcza 50+).

**Faza 2 (tydz. 3–5): MVP core.** Dodać: upload przez Worker z limitami, sesja gościa z wymianą tokenu, plan B (QR z samorejestracją), stała treść SMS, licencja przy starcie, monitoring „0 uploadów”.

**Faza 3 (tydz. 6–7): AI Sorter.** Kolejność: najpierw etap 1–2 (miniatury, pHash, ostrość, klastry, bez AI), potem LLM w mikro-batchach. Zestaw testowy 300–500 prawdziwych zdjęć z wesel (za zgodą) do oceny tytułów przez 3–5 osób.

**Faza 4 (tydz. 8+): pilotaż.** Przed pilotażem: konsultacja prawna (regulamin, polityka prywatności, umowa z salą, kwalifikacja ról RODO), DPA z dostawcami. W pilotażu mierzyć: % aktywnych gości, % zdjęć dostarczonych z kolejki offline, liczbę zgłoszeń problemów, NPS Pary i ocenę tytułów AI.

---

## 7. Top 10 decyzji do podjęcia teraz

1. Aparat: domyślnie natywny przez `<input capture>`, `getUserMedia` jako tryb dodatkowy.
2. Kolejka offline zaprojektowana pod iOS (foreground-only + wyzwalacze wznowienia + idempotencja). Background Sync tylko jako bonus na Androidzie.
3. Import gości: wklejanie z Excela i CSV/vCard jako ścieżka główna, Contact Picker jako przyspieszenie na Androidzie.
4. Plan B na każdym weselu: QR z samorejestracją.
5. Token w fragmencie URL, w bazie tylko hash, wymiana na sesję w cookie, miękkie wiązanie z urządzeniem i unieważnianie z panelu.
6. Upload przez Cloudflare Worker z atomowym limitem, idempotencją i weryfikacją pliku. Rate limit per token, nie per IP.
7. Stała treść SMS, wysyłka po opłaceniu, limit numerów, bez treści marketingowych Memento w SMS.
8. AI: najpierw pHash/klastry/ostrość bez AI, potem LLM w mikro-batchach z zamkniętymi enumami. Imię autora wstawia kod, nie AI. Humor jako opcja.
9. Partnerstwo z salą jako firmą (umowa B2B), oferta oparta na contencie i co-brandingu albo modelu hurtowym, nie na prowizji 10% dla menedżera.
10. Licencja autorska od gościa przy starcie aparatu, retencja danych, DPA z dostawcami, AI w regionie UE, bez rozpoznawania twarzy.
