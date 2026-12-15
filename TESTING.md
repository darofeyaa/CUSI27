# Protokol testování – SmartSchool (v1.0)

Datum provedení: 15. 12. 2026  
Testovací prostředí: Node.js v22, Express 5, SQLite, prohlížeče Chrome / Firefox / Edge (desktop i mobilní zobrazení 360 px).

## 1. Automatizované API testy (`npm test`)
Spuštění: `node --test tests/api.test.js`

| ID požadavku | Testovaný scénář | Očekávaný výsledek | Výsledek |
| :--- | :--- | :--- | :--- |
| REQ-F-01 | Validace registrace a hesla | HTTP 400 pro slabé heslo, 200/201 pro validní vstup | PASS |
| REQ-F-03 | Veřejný katalog a seznam měst bez přihlášení | HTTP 200, neprázdné pole měst a oborů | PASS |
| REQ-S-01 | Start serveru a migrace databáze | Odpověď serveru do 10 s | PASS |
| REQ-S-03 | Formát chybových odpovědí API | JSON objekt obsahující pole `error` | PASS |
| REQ-N-02 | Přístup k chráněným endpointům bez JWT | HTTP 401 Unauthorized | PASS |

## 2. Manuální a akceptační testy

| ID požadavku | Testovaný scénář | Výsledek |
| :--- | :--- | :--- |
| REQ-U-01, REQ-F-04 | Výběr kurzu s filtry a zápis dítěte do skupiny (kontrola věku, města, kapacity) | PASS |
| REQ-U-02, REQ-F-07, REQ-F-08 | Vystavení dokladu, generování QR platby (SPAYD) a ověření Stripe Checkout | PASS |
| REQ-U-03, REQ-F-05 | Zobrazení nejbližší lekce, omluva před začátkem a pravidlo 48 h (HTTP 423) | PASS |
| REQ-U-04, REQ-F-06 | Zápis docházky lektorem (`present`/`absent`/`excused`) a přepočet procent | PASS |
| REQ-U-05, REQ-F-10 | Administrace oborů, skupin, uživatelů a schválení bankovního převodu | PASS |
| REQ-U-06, REQ-F-09 | Zprávy mezi žákem a lektorem a zobrazení centrálních oznámení | PASS |
| REQ-F-02 | Zámek kabinetu do vyplnění ankety (HTTP 403 `PROFILE_REQUIRED`) | PASS |
| REQ-S-02 | Responzivita na šířce 360 px bez vodorovného posunu | PASS |
| REQ-S-04 | Zálohování databáze skriptem `scripts/backup.sh` s retencí 30 dní | PASS |
| REQ-N-01, REQ-N-03, REQ-N-06 | Odezva katalogu < 300 ms, smazání účtu (GDPR) a kontrola aria-label | PASS |
