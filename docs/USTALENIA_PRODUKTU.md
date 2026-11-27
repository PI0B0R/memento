# Memento: ustalenia produktowe (stan na 27.11.2026)

Ten plik zbiera wszystko, co ustaliliśmy po audycie. Szczegóły techniczne i uzasadnienia są w `AUDYT_ARCHITEKTURY.md`, a schemat w `workflow.html`.

---

## 1. Decyzje: co zmieniamy i co usuwamy

### Zmienić

| Decyzja | Co to znaczy | Plusy | Minusy |
|---|---|---|---|
| **Natywny aparat zamiast `getUserMedia`** | Przycisk otwiera zwykłą aplikację Aparat w telefonie, a po zdjęciu gość wraca do Memento. | Dużo lepsza jakość (tryb nocny, flesz, zoom, HDR), działa na każdym telefonie, mniej zużywa baterię. | Na chwilę wychodzi się z Memento, bez ramek i licznika na podglądzie. Kokardka pojawia się po powrocie. |
| **Upload przez Cloudflare Worker zamiast presigned URL** | Każde zdjęcie przechodzi przez mały program-bramkarza, który sprawdza gościa, limit i plik. | Pełna kontrola: limity, rozmiar, spam, brak duplikatów, w jednym miejscu, tanio. | Większe uzależnienie od Cloudflare, trochę więcej kodu. |
| **Sam TypeScript zamiast FastAPI** | Jeden język w całym projekcie. | Mniej nauki, łatwiej o programistę, dobrze działa na Cloudflare. | Python wygodniejszy do AI i obróbki zdjęć. |
| **Dla sal: pakiety hurtowe i content zamiast prowizji 10%** | Sala kupuje pakiety z góry i dostaje zdjęcia sali na Instagram oraz swoje logo w albumie. | Większa wartość dla sali, pieniądze przed sezonem, brak ryzyka „łapówki” dla menedżera. | Trudniej zmierzyć, trudniej przekonać do płatności z góry, zdjęcia z ludźmi wymagają zgody. |

### Usunąć

| Decyzja | Co to znaczy | Plusy | Minusy |
|---|---|---|---|
| **Poleganie na Background Sync na iOS** | Na iPhone'ach wysyłanie w tle nie istnieje, więc projektujemy bez niego. | Żadne zdjęcie nie ginie po cichu, gość widzi stan kolejki. | Na iPhonie gość musi ponownie otworzyć link, żeby dokończyć wysyłkę. |
| **Contact Picker jako główna ścieżka w przeglądarce** | Na iPhonie strona nie ma dostępu do kontaktów. | Import z Excela lub aplikacja pary działa każdemu. | Na Androidzie wybór z kontaktów zostaje jako dodatek. |
| **Dowolna treść SMS** | Gotowe szablony, para zmienia tylko imiona i godzinę. | Brak spamu i phishingu na Wasz koszt, SMS-y nie są blokowane. | Mniej personalizacji (rozwiązanie: kilka wersji do wyboru). |
| **Rozpoznawanie twarzy** | Bez funkcji „pokaż zdjęcia, na których jestem” w MVP. | Brak danych biometrycznych w RODO. | Atrakcyjna funkcja, do rozważenia później z osobną zgodą. |

### Dodać (funkcje weselne)

1. Harmonogram wesela w aplikacji (ceremonia, życzenia, pierwszy taniec, tort, oczepiny) z przypomnieniami dla gości.
2. Tryb „kościół”: aparat wyłączony w czasie ceremonii.
3. Rola świadka / pomocnika na dzień ślubu.
4. Zadania fotograficzne („selfie z Panem Młodym”, „cały stół nr 5”).
5. Odsłona albumu rano / na poprawinach, jak w aparacie jednorazowym.
6. Życzenia audio i wideo zamiast księgi gości.
7. Podziękowania po weselu: każdy gość dostaje swoje zdjęcia.
8. Dodatkowa sprzedaż: fotoksiążka, wydruki, ściana zdjęć z moderacją.
9. Wygląd albumu dopasowany do zaproszeń.
10. Licencja na zdjęcia w jednym zdaniu przy pierwszym uruchomieniu aparatu.
11. Alert, gdy z wesela nie przychodzą zdjęcia, i dyżur wsparcia w soboty.

---

## 2. Jak to działa: ustalony scenariusz

Przykład: Ania i Tomek, Sala Zacisze, 150 gości.

### Etap 1. Sprzedaż przez salę
- **Sala** ma prosty panel na memento.pl. Kupuje pakiet, np. 10 wesel, i przy rezerwacji wpisuje tylko imiona pary, datę i e-mail.
- **Memento** samo zakłada wesele i wysyła parze mail z linkiem do panelu (bez hasła). Karta z kodem nie jest potrzebna.
- **Sala nie widzi** numerów gości ani zdjęć (RODO), tylko status wesela.
- SMS-y są wliczone w pakiet (np. do 200 gości).
- Para może też kupić Memento sama, bez sali.

### Etap 2. Konfiguracja (ok. 3 minuty, zautomatyzowana)
- Para robi **zdjęcie swojego zaproszenia**. AI odczytuje imiona, datę, godzinę i kościół oraz dobiera kolory i monogram albumu.
- Tekst podziękowania, limit 40 zdjęć i harmonogram SMS-ów są **domyślne**, można je zmienić.
- **Lista gości:**
  - **aplikacja dla pary** (App Store i Google Play) daje wybór z kontaktów na iPhonie i Androidzie. Para zaznacza gości, nigdy nie pobieramy całej książki telefonicznej,
  - alternatywnie wklejenie listy z Excela lub import CSV/vCard,
  - Memento poprawia numery i usuwa duplikaty.
- **Goście niczego nie instalują**, dla nich jest tylko link.
- Para wpisuje numer świadka, który dostaje panel pomocnika.
- Przycisk „Wyślij test do siebie”.

### Etap 3. Tydzień przed
- Goście dostają SMS zapowiadający: „W dniu ślubu Ania i Tomek wyślą Ci osobisty link do wspólnego albumu”.
- **Kod QR nie jest domyślny.** Zostaje tylko jako opcjonalny PDF do pobrania, bez dodatkowej pracy.

### Etap 4. Dzień ślubu
- **14:00, ceremonia:** tryb „kościół”, aparat wyłączony.
- **SMS-y w 3 cyklach** (patrz sekcja 3).
- **Gość:** klika link, widzi stronę w kolorach wesela i jedno zdanie licencji, klika „Zaczynamy”, otwiera się natywny aparat, po powrocie kokardka, podziękowanie od pary i licznik klatek.
- **Brak SMS-a:** świadek dosyła link z panelu albo inny gość używa przycisku **„Zaproś osobę obok”**.
- **Świadek** widzi niedoręczone SMS-y, dodaje klatki, może unieważnić przekazany link.
- Zadania fotograficzne, przypomnienia przed ważnymi momentami, życzenia wideo.

### Etap 5. Gość wychodzi ze strony / brak zasięgu
- Zdjęcia **nie znikają**. Są zapisane w pamięci przeglądarki na telefonie, także po zamknięciu karty.
- **Android:** wysyłają się same w tle, gdy wróci zasięg.
- **iPhone:** wysyłają się po ponownym otwarciu linku.
- Aplikacja wysyła na serwer malutką informację „mam X niewysłanych zdjęć”, która przechodzi nawet przy słabym zasięgu, więc wiemy, komu przypomnieć.
- Ryzyko: wyczyszczenie danych przeglądarki albo brak wejścia przez 7 dni. Rozwiązuje je poranne przypomnienie SMS.

### Etap 6. Noc i następny dzień
- AI: miniatury, odrzucenie rozmazanych, grupowanie serii, wybór najlepszego ujęcia, nazwy w stylu `Marek_Pierwszy_taniec_21-14.jpg` (imię = autor).
- Odsłona albumu na poprawinach. Filtry po gościu, momencie i godzinie, paczka ZIP z folderami według gości.

### Etap 7. Po weselu
- Każdy gość dostaje SMS z linkiem do swoich zdjęć i podziękowaniem.
- Sala dostaje zdjęcia sali i dekoracji bez rozpoznawalnych gości na Instagram oraz prośbę o opinię.
- Fotoksiążka i wydruki jako dodatkowa sprzedaż.

---

## 3. SMS-y: 3 cykle rozłożone na całe wesele

Zasady: **maksymalnie 3 SMS-y na osobę**, wysyłka falami (10–15 na minutę, losowe odstępy), **brak SMS-ów między 23:00 a 8:00**, godziny ustawiane automatycznie z harmonogramu, a para lub świadek może je przesunąć lub wyłączyć cykl.

| Cykl | Kiedy | Do kogo | Treść (przykład) |
|---|---|---|---|
| 1. Zaproszenie | Po ceremonii, ok. 15:30–17:00, rozłożone na 1–1,5 h, stołami (najpierw rodzina i świadkowie) | Wszyscy | „Ania i Tomek zapraszają Cię do wspólnego albumu z wesela. Twój osobisty link: …” |
| 2. Przypomnienie | Przed pierwszym tańcem / tortem, ok. 20:30–21:30 | Tylko ci, którzy nie otworzyli linku albo mają 0–1 zdjęć | „Zaraz pierwszy taniec Ani i Tomka! Twój aparat czeka: …” |
| 3. Dokończenie | Następnego dnia, ok. 10:00–12:00 | Goście z niewysłanymi zdjęciami lub bez żadnego zdjęcia | „Masz 3 niewysłane zdjęcia z wesela, kliknij, żeby je dokończyć” |

Szacowany koszt dla 150 gości: ok. 250–300 SMS-ów, czyli ok. 30–60 zł na wesele, wliczone w pakiet.

---

## 4. Subskrypcja „Rodzinne Archiwum”

- Pakiet weselny zawiera **12 miesięcy przechowywania** albumu.
- Potem **subskrypcja roczna** (orientacyjnie 79–99 zł/rok, cenę trzeba zweryfikować). Roczna zamiast miesięcznej, bo mniej osób rezygnuje.
- W subskrypcji: przechowywanie albumu, wspomnienia w rocznicę („Rok temu był Wasz wielki dzień”), **kolejne wydarzenia rodzinne** (chrzciny, komunia, rocznice) w tej samej aplikacji.
- Koszt przechowywania ok. 5 GB to dla Memento kilkadziesiąt groszy miesięcznie, więc marża jest bardzo wysoka.
- Bez przedłużenia: przypomnienie 30 dni wcześniej, możliwość pobrania wszystkiego, potem usunięcie danych (RODO).

---

## 5. Otwarte kwestie do sprawdzenia

- Konsultacja prawna: regulamin, polityka prywatności, role w RODO, umowa z salą, licencja gościa.
- Ceny: pakiet dla pary, pakiet hurtowy dla sal, subskrypcja, porównanie z konkurencją.
- Wybór bramki SMS i rejestracja nadawcy (np. „AniaTomek”).
- Test na prawdziwych telefonach (iPhone i Android) w Fazie 1.
- Aplikacja dla pary: technologia (np. React Native / Expo) i czy jest potrzebna już w MVP, czy na start wystarczy import z Excela.
