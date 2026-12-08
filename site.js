'use strict';

/* =====================================================================
   site.js — veřejný web SmartSchool: katalog oborů, detail kurzu (modální okno), formáty výuky a filtry.
   (Soubor script.js zůstává serverem Node.js; tento soubor načítá index.html.)
   Data: struktura oborů je v CATALOG, aktuální skupiny/ceny/místa
   přicházejí z veřejného endpointu GET /api/catalog.
   ===================================================================== */

/* Celý soubor je v IIFE, aby se pomocné konstanty ($, esc, icon, ...) nesrážely s cabinet.js (sdílený globální rozsah). */
(() => {

const BOTH = ['group', 'solo'];
const GROUP_ONLY = ['group'];
const SOLO_ONLY = ['solo'];

const lesson = (slug, title, direction, formats) => ({ slug, title, direction, formats });

const CATALOG = {
  directions: [
    { id: 'sport', title: 'Sport', icon: 'sport', blurb: 'Týmové sporty, plavání a tanec' },
    { id: 'subjects', title: 'Školní předměty', icon: 'book', blurb: 'Doučování a příprava na školu' },
    { id: 'languages', title: 'Cizí jazyky', icon: 'globe', blurb: 'Od angličtiny po japonštinu' },
    { id: 'music', title: 'Hudba', icon: 'music', blurb: 'Zpěv, nástroje a hudební nauka' },
    { id: 'creative', title: 'Tvořivost', icon: 'palette', blurb: 'Kreslení, divadlo, fotografie a ruční práce' },
    { id: 'coding', title: 'Programování', icon: 'code', blurb: 'Python, Scratch, hry, weby a robotika' },
    { id: 'other', title: 'Další obory', icon: 'spark', blurb: 'Šachy, logika a řečnictví' }
  ],

  /* formats: ['group'] = Pouze skupinové lekce, ['solo'] = Pouze individuální, ['group','solo'] = obojí */
  lessons: [
    // Sport
    lesson('fotbal', 'Fotbal', 'sport', GROUP_ONLY),
    lesson('basketbal', 'Basketbal', 'sport', GROUP_ONLY),
    lesson('volejbal', 'Volejbal', 'sport', GROUP_ONLY),
    lesson('stolni-tenis', 'Stolní tenis', 'sport', BOTH),
    lesson('plavani', 'Plavání', 'sport', BOTH),
    lesson('tanec', 'Tanec', 'sport', BOTH),
    // Školní předměty
    lesson('matematika', 'Matematika', 'subjects', BOTH),
    lesson('fyzika', 'Fyzika', 'subjects', BOTH),
    lesson('chemie', 'Chemie', 'subjects', BOTH),
    lesson('biologie', 'Biologie', 'subjects', BOTH),
    lesson('cesky-jazyk', 'Český jazyk', 'subjects', BOTH),
    lesson('literatura', 'Literatura', 'subjects', BOTH),
    lesson('dejepis', 'Dějepis', 'subjects', BOTH),
    lesson('obcanska-vychova', 'Občanská výchova', 'subjects', BOTH),
    lesson('zemepis', 'Zeměpis', 'subjects', BOTH),
    lesson('informatika', 'Informatika', 'subjects', BOTH),
    // Cizí jazyky
    lesson('anglictina', 'Angličtina', 'languages', BOTH),
    lesson('nemcina', 'Němčina', 'languages', BOTH),
    lesson('francouzstina', 'Francouzština', 'languages', BOTH),
    lesson('spanelstina', 'Španělština', 'languages', BOTH),
    lesson('italstina', 'Italština', 'languages', BOTH),
    lesson('cinstina', 'Čínština', 'languages', BOTH),
    lesson('japonstina', 'Japonština', 'languages', BOTH),
    lesson('korejstina', 'Korejština', 'languages', BOTH),
    lesson('arabstina', 'Arabština', 'languages', SOLO_ONLY),
    // Hudba
    lesson('zpev', 'Zpěv', 'music', BOTH),
    lesson('klavir', 'Klavír', 'music', SOLO_ONLY),
    lesson('kytara', 'Kytara', 'music', BOTH),
    lesson('housle', 'Housle', 'music', SOLO_ONLY),
    lesson('bici', 'Bicí', 'music', BOTH),
    lesson('hudebni-nauka', 'Hudební nauka', 'music', BOTH),
    // Tvořivost
    lesson('kresleni', 'Kreslení', 'creative', BOTH),
    lesson('modelovani', 'Modelování', 'creative', BOTH),
    lesson('divadlo', 'Divadlo', 'creative', BOTH),
    lesson('rucni-prace', 'Ruční práce', 'creative', BOTH),
    lesson('fotografovani', 'Fotografování', 'creative', BOTH),
    // Programování
    lesson('python', 'Python', 'coding', BOTH),
    lesson('scratch', 'Scratch', 'coding', BOTH),
    lesson('tvorba-her', 'Tvorba her', 'coding', BOTH),
    lesson('webove-stranky', 'Webové stránky', 'coding', BOTH),
    lesson('robotika', 'Robotika', 'coding', BOTH),
    // Další obory
    lesson('sachy', 'Šachy', 'other', BOTH),
    lesson('logika', 'Logika', 'other', BOTH),
    lesson('recnictvi', 'Řečnictví', 'other', BOTH)
  ]
};

/* Detaily kurzů: [délka, pro koho, věk [od,do], (třídy [od,do]), dovednosti[], program["Blok: popis"]] */
const D = (dur, who, age, grades, skills, program) => ({ dur, who, age, grades, skills, program });
const STD = '3 měsíce / 24 lekcí · 60 min';
const DETAILS = {
  fotbal: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 6–14 let, začátečníky i mírně pokročilé', [6, 14], null,
    ['Správná technika přihrávky a střelby', 'Týmová hra a komunikace', 'Kondice, obratnost a koordinace', 'Fair play a respekt k pravidlům'],
    ['Základy: vedení míče, přihrávka, zpracování', 'Technika: střelba a hra hlavou', 'Taktika: postavení a malé zápasy', 'Turnaj: vnitřní mini turnaj a hodnocení']),
  basketbal: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 8–16 let', [8, 16], null,
    ['Driblink a práce s míčem', 'Střelba z místa i z pohybu', 'Obranná a útočná taktika', 'Spolupráce v týmu'],
    ['Základy: držení těla, driblink', 'Střelba: dvojtakt a střelba z dálky', 'Hra 3 na 3', 'Zápasová praxe a rozbor']),
  volejbal: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 10–17 let', [10, 17], null,
    ['Podání, příjem a nahrávka', 'Postavení na hřišti', 'Týmová komunikace', 'Rychlá reakce'],
    ['Základy: odbití a nahrávka', 'Podání a příjem podání', 'Smeč a blok', 'Hra v sestavách']),
  'stolni-tenis': D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 7–15 let', [7, 15], null,
    ['Držení pálky a základní údery', 'Práce s rotací míčku', 'Rychlé reakce a koncentrace', 'Taktika singlu'],
    ['Základy: držení, forhend a bekhend', 'Podání a příjem', 'Rotace a změny rytmu', 'Mini turnaj']),
  plavani: D('3 měsíce / 24 lekcí · 45 min', 'Pro děti 4–14 let, od nejmenších začátečníků', [4, 14], null,
    ['Jistota ve vodě', 'Kraul, prsa a znak', 'Dýchání a vytrvalost', 'Bezpečné chování u vody'],
    ['Adaptace: potápění a splývání', 'Znak a kraul: základní styl', 'Prsa a dýchání', 'Vytrvalost a zkouška']),
  tanec: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 5–15 let', [5, 15], null,
    ['Rytmus a pohyb', 'Choreografie a paměť', 'Sebevědomé vystupování', 'Flexibilita a koordinace'],
    ['Rozcvička a rytmika', 'Základní kroky a styly', 'Skládání choreografie', 'Vystoupení pro rodiče']),
  matematika: D('3 měsíce / 24 lekcí · 90 min', 'Pro 6.–7. třídu ZŠ (možnost i 1.–13. třídy v individuálním režimu)', [8, 17], [1, 13],
    ['Počítání se zlomky a desetinnými čísly', 'Řešení slovních úloh', 'Základy geometrie a rovnic', 'Logické myšlení a samostatnost'],
    ['Blok 1: Zlomky a desetinná čísla', 'Blok 2: Poměr, procenta, trojčlenka', 'Blok 3: Geometrie: obvody a obsahy', 'Blok 4: Rovnice a slovní úlohy']),
  fyzika: D(STD, 'Pro 7.–9. třídu ZŠ a střední školu', [12, 17], [7, 13],
    ['Porozumění fyzikálním zákonům', 'Práce s jednotkami a vzorci', 'Jednoduché pokusy', 'Řešení fyzikálních úloh'],
    ['Pohyb a síly', 'Práce, energie, výkon', 'Elektřina a obvody', 'Světlo a optika']),
  chemie: D(STD, 'Pro 8.–9. třídu ZŠ a střední školu', [12, 17], [8, 13],
    ['Orientace v periodické tabulce', 'Chemické rovnice a výpočty', 'Bezpečná práce s látkami', 'Chemické děje v běžném životě'],
    ['Látky a jejich vlastnosti', 'Atom a periodická soustava', 'Reakce a rovnice', 'Kyseliny, zásady, soli']),
  biologie: D(STD, 'Pro 6.–9. třídu ZŠ a gymnázia', [11, 17], [6, 13],
    ['Stavba a funkce buňky', 'Systematika organismů', 'Člověk a zdraví', 'Práce s biologickými texty'],
    ['Buňka a organismy', 'Rostliny a houby', 'Živočichové', 'Lidské tělo a ekologie']),
  'cesky-jazyk': D(STD, 'Pro 2.–9. třídu ZŠ', [7, 15], [2, 9],
    ['Pravopis a mluvnice', 'Čtenářská gramotnost', 'Slohové práce', 'Příprava na přijímací zkoušky'],
    ['Pravopis: i/y, předpony', 'Slovní druhy a větné členy', 'Sloh: vyprávění a popis', 'Procvičování a testy']),
  literatura: D(STD, 'Pro 6.–9. třídu ZŠ a střední školu', [10, 17], [5, 13],
    ['Porozumění textu', 'Orientace v literárních žánrech', 'Čtenářský deník a rozbor', 'Vlastní tvůrčí psaní'],
    ['Žánry: próza, poezie, drama', 'Klasika české literatury', 'Světová literatura pro mládež', 'Rozbor a prezentace knihy']),
  dejepis: D(STD, 'Pro 6.–9. třídu ZŠ a střední školu', [10, 17], [6, 13],
    ['Orientace na časové ose', 'Práce s prameny', 'Souvislosti českých a světových dějin', 'Argumentace a diskuse'],
    ['Pravěk a starověk', 'Středověk', 'Novověk', 'Dvacáté století']),
  'obcanska-vychova': D(STD, 'Pro 7.–9. třídu ZŠ a střední školu', [12, 17], [7, 13],
    ['Orientace v právech a povinnostech', 'Finanční gramotnost', 'Kritické myšlení a média', 'Aktivní občanství'],
    ['Člověk ve společnosti', 'Stát a právo', 'Peníze a hospodaření', 'Média a kritické myšlení']),
  zemepis: D(STD, 'Pro 6.–9. třídu ZŠ', [9, 15], [4, 9],
    ['Práce s mapou', 'Znalost států a regionů', 'Pochopení klimatu a přírody', 'Orientace v terénu'],
    ['Mapa a světadíly', 'Evropa a Česko', 'Příroda a klima', 'Obyvatelstvo a hospodářství']),
  informatika: D(STD, 'Pro 4.–13. třídu, od začátečníků po pokročilé', [9, 17], [4, 13],
    ['Algoritmické myšlení', 'Práce s daty a tabulkami', 'Bezpečnost na internetu', 'Základy programování'],
    ['Algoritmy a vývojové diagramy', 'Tabulky a data', 'Bezpečně na internetu', 'První programy']),
  anglictina: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 5–17 let, úrovně A1–B2', [5, 17], null,
    ['Slovní zásoba pro běžné situace', 'Plynulá konverzace', 'Porozumění mluvené řeči', 'Gramatika v praxi'],
    ['Základy: slovní zásoba a fráze', 'Gramatika: časy a věty', 'Konverzace a poslech', 'Psaní a prezentace']),
  nemcina: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 8–17 let, úrovně A1–B1', [8, 17], null,
    ['Základní komunikace', 'Člen, pády a slovosled', 'Porozumění textu', 'Příprava na zkoušky'],
    ['Pozdravy a představení', 'Rodina, škola, volný čas', 'Gramatika: pády a slovesa', 'Konverzace a test']),
  francouzstina: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 10–17 let', [10, 17], null,
    ['Správná výslovnost', 'Základní konverzace', 'Gramatické základy', 'Poznání frankofonní kultury'],
    ['Výslovnost a abeceda', 'Základní fráze', 'Slovesa a časy', 'Kultura a konverzace']),
  spanelstina: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 10–17 let', [10, 17], null,
    ['Sebejisté mluvení', 'Slovní zásoba každodenního života', 'Gramatika přítomného času', 'Znalost hispánské kultury'],
    ['Základy a výslovnost', 'Pozdravy a nakupování', 'Slovesa v přítomném čase', 'Cestování a konverzace']),
  italstina: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 12–17 let', [12, 17], null,
    ['Základní komunikace', 'Slovní zásoba', 'Výslovnost a intonace', 'Italská kultura'],
    ['Abeceda a výslovnost', 'Pozdravy, jídlo a restaurace', 'Slovesa a členy', 'Konverzace a kultura']),
  cinstina: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 9–17 let', [9, 17], null,
    ['Tóny a pinyin', 'Základní znaky', 'Jednoduché dialogy', 'Porozumění čínské kultuře'],
    ['Pinyin a tóny', 'Znaky a čísla', 'Pozdravy a rodina', 'Dialogy z každodenního života']),
  japonstina: D('3 měsíce / 24 lekcí · 60 min', 'Pro začátečníky 11–17 let', [11, 17], null,
    ['Čtení hiragany a katakany', 'Základní fráze', 'Gramatická stavba věty', 'Kultura Japonska'],
    ['Hiragana', 'Katakana', 'Pozdravy a představení', 'Jednoduché věty']),
  korejstina: D('3 měsíce / 24 lekcí · 60 min', 'Pro začátečníky 11–17 let', [11, 17], null,
    ['Čtení hangulu', 'Základní fráze', 'Porozumění jednoduché řeči', 'Kultura Koreje'],
    ['Hangul: písmo a výslovnost', 'Pozdravy a čísla', 'Věty a slovesa', 'Konverzace a kultura']),
  arabstina: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 13–17 let, pouze individuálně', [13, 17], null,
    ['Arabská abeceda', 'Čtení a psaní', 'Základní fráze', 'Porozumění kultuře'],
    ['Abeceda a zápis', 'Samohlásky a čtení', 'Slovní zásoba každodenního života', 'Jednoduché dialogy']),
  zpev: D('3 měsíce / 24 lekcí · 45 min', 'Pro děti 6–17 let', [6, 17], null,
    ['Správné dýchání a postoj', 'Intonace a rytmus', 'Sebevědomé vystupování', 'Zpěv ve skupině'],
    ['Dýchání a rozezpívání', 'Intonace a rytmus', 'Písně v repertoáru', 'Vystoupení']),
  klavir: D('3 měsíce / 12 lekcí · 45 min', 'Pro děti 5–17 let, pouze individuálně', [5, 17], null,
    ['Správné držení rukou', 'Čtení not', 'Hra obouruč', 'Interpretace skladeb'],
    ['Klaviatura a noty', 'Jednoduché melodie', 'Hra obouruč', 'První skladby']),
  kytara: D('3 měsíce / 24 lekcí · 45 min', 'Pro děti 7–17 let', [7, 17], null,
    ['Základní akordy', 'Rytmický doprovod', 'Čtení tabulatur', 'Hra jednoduchých písní'],
    ['Držení a ladění', 'Základní akordy', 'Rytmika', 'Písně k doprovodu']),
  housle: D('3 měsíce / 12 lekcí · 45 min', 'Pro děti 5–14 let, pouze individuálně', [5, 14], null,
    ['Držení houslí a smyčce', 'Čistá intonace', 'Čtení not', 'Hra jednoduchých skladeb'],
    ['Držení nástroje', 'Prázdné struny', 'První melodie', 'Krátké skladby']),
  bici: D('3 měsíce / 24 lekcí · 45 min', 'Pro děti 8–17 let', [8, 17], null,
    ['Rytmus a koordinace', 'Základní paradiddly', 'Hra s doprovodem', 'Cit pro tempo'],
    ['Držení paliček', 'Základní rytmy', 'Přechody', 'Hra k písním']),
  'hudebni-nauka': D('3 měsíce / 24 lekcí · 45 min', 'Pro děti 6–12 let', [6, 12], null,
    ['Čtení not', 'Rytmus a metrum', 'Poslech hudby', 'Základy hudební teorie'],
    ['Noty a pomlky', 'Rytmus a takt', 'Stupnice', 'Poslech a hudební hry']),
  kresleni: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 5–14 let', [5, 14], null,
    ['Kresba tužkou a barvou', 'Kompozice', 'Pozorování a tvarosloví', 'Rozvoj fantazie'],
    ['Čára a tvar', 'Barvy a míchání', 'Zátiší a kompozice', 'Vlastní projekt']),
  modelovani: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 5–12 let', [5, 12], null,
    ['Jemná motorika', 'Plastické tvary', 'Práce s hlínou a modelínou', 'Trpělivost a dokončení práce'],
    ['Základní tvary', 'Zvířátka a postavy', 'Reliéf', 'Výstava prací']),
  divadlo: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 7–16 let', [7, 16], null,
    ['Sebevědomé vystupování', 'Práce s hlasem a pohybem', 'Improvizace', 'Spolupráce v souboru'],
    ['Hry a improvizace', 'Hlas a pohyb', 'Postava a scénka', 'Závěrečné představení']),
  'rucni-prace': D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 6–14 let', [6, 14], null,
    ['Jemná motorika', 'Práce s papírem a textilem', 'Plánování práce', 'Trpělivost'],
    ['Papír a lepení', 'Šití a pletení', 'Přírodní materiály', 'Dárky vlastníma rukama']),
  fotografovani: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 11–17 let', [11, 17], null,
    ['Kompozice a světlo', 'Práce s mobilem a foťákem', 'Základy úprav', 'Vyprávění obrazem'],
    ['Světlo a kompozice', 'Portrét a krajina', 'Úpravy fotek', 'Vlastní fotoprojekt']),
  python: D('3 měsíce / 24 lekcí · 90 min', 'Pro začátečníky 10–14 let (bez předchozích znalostí)', [11, 17], null,
    ['Psaní prvních programů', 'Proměnné, podmínky a cykly', 'Funkce a práce se seznamy', 'Tvorba vlastní hry'],
    ['Modul 1: První program, proměnné', 'Modul 2: Podmínky a cykly', 'Modul 3: Funkce a seznamy', 'Modul 4: Závěrečný projekt']),
  scratch: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 6–11 let', [6, 11], null,
    ['Logické myšlení', 'Tvorba animací', 'Základní programovací bloky', 'Vlastní hra'],
    ['Seznámení s prostředím', 'Pohyb a animace', 'Podmínky a události', 'Vlastní hra']),
  'tvorba-her': D('3 měsíce / 24 lekcí · 90 min', 'Pro děti 10–17 let', [10, 17], null,
    ['Herní design', 'Základy programování', 'Grafika a zvuk', 'Dokončení a prezentace hry'],
    ['Nápad a návrh hry', 'Postavy a pohyb', 'Úrovně a bodování', 'Testování a vydání']),
  'webove-stranky': D('3 měsíce / 24 lekcí · 90 min', 'Pro děti 12–17 let', [12, 17], null,
    ['HTML a CSS', 'Responzivní design', 'Základy JavaScriptu', 'Vlastní web'],
    ['HTML: struktura', 'CSS: vzhled', 'JavaScript: interakce', 'Vlastní web']),
  robotika: D('3 měsíce / 24 lekcí · 90 min', 'Pro děti 8–14 let', [8, 14], null,
    ['Stavba robota', 'Programování senzorů', 'Řešení technických problémů', 'Týmový projekt'],
    ['Stavebnice a mechanika', 'Motory a senzory', 'Programování chování', 'Robotická soutěž']),
  sachy: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 6–17 let', [6, 17], null,
    ['Pravidla a notace', 'Základní taktika', 'Plánování tahů', 'Trpělivost a soustředění'],
    ['Figurky a pravidla', 'Matové vzory', 'Zahájení', 'Partie a turnaj']),
  logika: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 7–13 let', [7, 13], null,
    ['Logické uvažování', 'Řešení hlavolamů', 'Hledání vzorů', 'Trpělivost při řešení'],
    ['Hlavolamy a hádanky', 'Vzory a posloupnosti', 'Prostorová představivost', 'Logické soutěže']),
  recnictvi: D('3 měsíce / 24 lekcí · 60 min', 'Pro děti 12–17 let', [12, 17], null,
    ['Jasné vyjadřování', 'Argumentace', 'Sebevědomé vystupování', 'Práce s publikem'],
    ['Hlas a postoj', 'Stavba projevu', 'Argumenty a debata', 'Veřejné vystoupení'])
};


/* Věková pásma (ruční režim) a školní třídy (ruční filtr, jen pro Školní předměty) */
const AGE_RANGES = { '4-7': [4, 7], '8-12': [8, 12], '13+': [13, 17] };
const GRADE_RANGES = { '1': [1, 5], '2': [6, 9], '3': [10, 13] };

const FORMAT_TAGS = {
  group: { icon: 'users', text: 'Pouze skupinové lekce' },
  solo: { icon: 'user', text: 'Pouze individuální' },
  both: { icon: 'users', text: 'Dostupné: Skupina i 1-na-1' }
};
const KIND_LABEL = { group: 'Skupina', solo: 'Individuálně (1-na-1)' };
const KIND_ICON = { group: 'users', solo: 'user' };

/* ---------- Pomocné funkce ---------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const czk = new Intl.NumberFormat('cs-CZ');
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const icon = (name) => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* soukromý režim */ } };
const overlaps = (a, b) => a[0] <= b[1] && a[1] >= b[0];

const yearsText = (n) => n === 1 ? '1 rok' : n >= 2 && n <= 4 ? `${n} roky` : `${n} let`;
const initials = (name) => String(name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
/* Lektor kurzu, který ještě nemá vypsané skupiny (plánované kurzy) */
const TEACHER_FALLBACK = {
  sport: ['Martin Dvořák', 12], subjects: ['Eva Procházková', 15], languages: ['Kateřina Veselá', 9], music: ['Tomáš Beneš', 14],
  creative: ['Lenka Marešová', 11], coding: ['Ondřej Kučera', 8], other: ['Pavel Jelínek', 10]
};
const pluralObor = (n) => n === 1 ? 'obor' : n >= 2 && n <= 4 ? 'obory' : 'oborů';
const seatsText = (n) => n === 1 ? 'Zbývá 1 místo' : n >= 2 && n <= 3 ? `Zbývají ${n} místa` : 'Volná místa';
const fmtOpen = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${Number(m[3])}. ${Number(m[2])}.` : ''; };
const fmtLesson = (iso) => iso ? new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '';
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/* ---------- API ---------- */
class Api {
  static async get(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }
  static async post(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Došlo k chybě. Zkuste to prosím později.'), { code: data.code, status: res.status });
    return data;
  }
  static catalog() { return Api.get('/api/catalog'); }
  static cities() { return Api.get('/api/cities'); }
  static me() { return Api.get('/api/me'); }
  static join(id) { return Api.post(`/api/groups/${id}/join`); }
  static notify(slug, email) { return Api.post(`/api/subjects/${encodeURIComponent(slug)}/notify`, { email }); }
}

/* ---------- Datový model: obory (CATALOG) + skupiny ze serveru ---------- */
class CatalogModel {
  constructor() {
    this.lessons = CATALOG.lessons.map((l) => ({ ...l }));
    this.groups = [];
    this.meta = {};            // slug -> { opens_on }
    this.loaded = false;
    this.failed = false;
  }

  async load() {
    try {
      const data = await Api.catalog();
      this.groups = Array.isArray(data.groups) ? data.groups : [];
      const known = new Set(this.lessons.map((l) => l.slug));
      const dirs = new Set(CATALOG.directions.map((d) => d.id));
      for (const s of data.subjects || []) {
        this.meta[s.slug] = { opens_on: s.opens_on || null };
        if (known.has(s.slug)) continue;
        this.lessons.push(lesson(s.slug, s.title, dirs.has(s.category) ? s.category : 'other',
          s.formats === 'group' ? GROUP_ONLY : s.formats === 'solo' ? SOLO_ONLY : BOTH));
      }
      this.failed = false;
    } catch {
      this.groups = [];
      this.failed = true;
    }
    this.loaded = true;
  }

  lessonsOf(directionId) { return this.lessons.filter((l) => l.direction === directionId); }
  countOf(directionId) { return this.lessonsOf(directionId).length; }
  /* Sport se vyučuje pouze prezenčně: online skupiny sportu se nikdy nezobrazují */
  groupsOf(slug) {
    const sport = this.find(slug)?.direction === 'sport';
    return this.groups.filter((g) => g.subject === slug && !(sport && g.format === 'online'));
  }
  find(slug) { return this.lessons.find((l) => l.slug === slug); }

  /* Detail kurzu: vlastní obsah, u oborů přidaných administrátorem obecný */
  detail(l) {
    const d = DETAILS[l.slug];
    if (d) return d;
    const gs = this.groupsOf(l.slug);
    const age = gs.length ? [Math.min(...gs.map((g) => g.age_min)), Math.max(...gs.map((g) => g.age_max))] : [4, 17];
    return D(STD, `Pro děti ${age[0]}–${age[1]} let`, age, null,
      ['Praktické dovednosti v oboru', 'Samostatnost a sebedůvěra', 'Spolupráce v kolektivu', 'Radost z učení'],
      ['Úvod a základy', 'Praktické cvičení', 'Pokročilé techniky', 'Závěrečný projekt']);
  }

  /* Plánovaný kurz: žádné skupiny, nebo oznámené otevření v budoucnu */
  isPlanned(slug) {
    const opens = this.meta[slug]?.opens_on;
    return this.groupsOf(slug).length === 0 || (!!opens && opens > todayIso());
  }
  opensOn(slug) { return this.meta[slug]?.opens_on || null; }

  /* Věkové rozpětí: ze skupin, jinak z detailu */
  ageRange(l) {
    const gs = this.groupsOf(l.slug);
    if (gs.length) return [Math.min(...gs.map((g) => g.age_min)), Math.max(...gs.map((g) => g.age_max))];
    return this.detail(l).age;
  }
  gradeRange(l) {
    const gs = this.groupsOf(l.slug).filter((g) => g.grade_min != null && g.grade_max != null);
    if (gs.length) return [Math.min(...gs.map((g) => g.grade_min)), Math.max(...gs.map((g) => g.grade_max))];
    return this.detail(l).grades;
  }
}

/* ---------- Výchozí stav filtrů ---------- */
const defaultFilters = (hasAge) => ({ q: '', format: 'all', age: hasAge ? 'auto' : 'all', grade: 'all', onlyFree: false });

/* ---------- Webová stránka ---------- */
class Site {
  constructor() {
    this.model = new CatalogModel();
    this.cities = [];
    this.user = null;              // student s vyplněným věkem (z /api/me)
    this.direction = null;
    this.ageTouched = false;
    this.filters = defaultFilters(false);
    this.openSlug = null;
    this.lastFocus = null;
  }

  async init() {
    this.bind();
    this.renderHome();
    this.route();

    const [, me] = await Promise.all([this.model.load(), Api.me().catch(() => null)]);
    await this.loadCities();
    this.renderStats();
    this.setUser(me);
    this.renderHome();
    this.render();
  }

  /* Počet měst na hlavní stránce = skutečný počet z API */
  renderStats() {
    const n = this.cities.length;
    if (!n) return;
    const num = $('stat-cities'), lab = $('stat-cities-label');
    if (num) num.textContent = String(n);
    if (lab) lab.textContent = n === 1 ? 'město' : n >= 2 && n <= 4 ? 'města' : 'měst';
  }

  bind() {
    window.addEventListener('hashchange', () => this.route());
    document.addEventListener('ss:user', (e) => { this.setUser(e.detail); this.render(); if (this.openSlug) this.renderCourse(); });

    $('q')?.addEventListener('input', (e) => { this.filters.q = e.target.value; this.render(); });
    $('only-free')?.addEventListener('change', (e) => { this.filters.onlyFree = e.target.checked; this.render(); });
    $('grade')?.addEventListener('change', (e) => { this.filters.grade = e.target.value; this.render(); });
    $('p-reset')?.addEventListener('click', () => this.resetFilters());
    $('city')?.addEventListener('change', () => { lsSet('ss_city', $('city').value); this.render(); if (this.openSlug) this.renderCourse(); });

    document.querySelectorAll('.seg[data-filter]').forEach((seg) => seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-value]');
      if (!b) return;
      const key = seg.dataset.filter;
      this.filters[key] = b.dataset.value;
      if (key === 'age') this.ageTouched = true;
      this.render();
    }));

    // karta oboru -> detail kurzu
    $('p-grid')?.addEventListener('click', (e) => {
      const card = e.target.closest('.lesson[data-slug]');
      if (card) this.openCourse(card.dataset.slug);
    });

    // modální okno kurzu
    const modal = $('modal-course');
    modal?.addEventListener('click', (e) => {
      if (e.target === modal || e.target.closest('[data-close-course]')) return this.closeCourse();
      const enroll = e.target.closest('[data-enroll-group]');
      if (enroll) return this.enrollGroup(Number(enroll.dataset.enrollGroup), enroll);
      if (e.target.closest('[data-notify-toggle]')) {
        const f = $('notify-form');
        f.hidden = !f.hidden;
        if (!f.hidden) f.email.focus();
      }
    });
    modal?.addEventListener('submit', (e) => {
      if (e.target.id === 'notify-form') { e.preventDefault(); this.subscribe(e.target); }
    });
    document.addEventListener('keydown', (e) => {
      if (!this.openSlug) return;
      if (e.key === 'Escape') return this.closeCourse();
      if (e.key === 'Tab') this.trapFocus(e);
    });
  }

  /* ----- města (záhlaví) ----- */
  async loadCities() {
    try { this.cities = await Api.cities(); } catch { this.cities = []; }
    const sel = $('city');
    if (!sel) return;
    if (!sel.options.length) {
      sel.innerHTML = this.cities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    }
    const saved = lsGet('ss_city');
    if (saved && [...sel.options].some((o) => o.value === saved)) sel.value = saved;
    else {
      const praha = [...sel.options].find((o) => o.textContent.trim() === 'Praha');
      if (praha) sel.value = praha.value;
    }
  }

  cityId() {
    const sel = $('city');
    if (!sel || !sel.options.length) return null;
    const txt = sel.selectedOptions[0]?.textContent.trim();
    const c = this.cities.find((x) => x.name === txt || String(x.id) === sel.value);
    return c ? c.id : null;
  }

  cityName(id) { return this.cities.find((c) => c.id === id)?.name || ''; }

  /* ----- uživatel: chytrý věk ----- */
  setUser(u) {
    this.user = u && u.role === 'student' && Number.isInteger(u.age) ? u : null;
    if (this.user) {
      if (!this.ageTouched) this.filters.age = 'auto';
    } else {
      if (this.filters.age === 'auto') this.filters.age = 'all';
      this.ageTouched = false;
    }
  }

  ageFilter() {
    const a = this.filters.age;
    if (a === 'auto') return this.user ? [this.user.age, this.user.age] : null;
    return AGE_RANGES[a] || null;
  }

  resetFilters() {
    this.ageTouched = false;
    this.filters = defaultFilters(!!this.user);
    if ($('q')) $('q').value = '';
    this.render();
  }

  /* ----- router ----- */
  route() {
    const h = location.hash;
    if (h.startsWith('#/ucet')) return;
    const m = h.match(/^#\/([a-z-]+)$/);
    const dir = m && CATALOG.directions.find((d) => d.id === m[1]);

    if ($('account')) $('account').hidden = true;
    if (this.openSlug) this.closeCourse(true);
    if (dir) {
      if (this.direction?.id !== dir.id) {
        const keepAge = this.ageTouched ? this.filters.age : null;
        this.filters = defaultFilters(!!this.user);
        if (keepAge) this.filters.age = keepAge;
      }
      this.direction = dir;
      if ($('q')) $('q').value = this.filters.q;
      $('home').hidden = true;
      $('page').hidden = false;
      document.title = `${dir.title} — SmartSchool`;
      window.scrollTo(0, 0);
      this.render();
    } else {
      this.direction = null;
      $('page').hidden = true;
      $('home').hidden = false;
      document.title = 'SmartSchool — rozvíjející škola';
      const id = h.replace(/^#/, '');
      if (id && !id.startsWith('/')) document.getElementById(id)?.scrollIntoView();
      else window.scrollTo(0, 0);
    }
  }

  renderHome() {
    const grid = $('dir-grid');
    if (!grid) return;
    grid.innerHTML = CATALOG.directions.map((d) => {
      const n = this.model.countOf(d.id);
      return `<a class="card dir" href="#/${d.id}">
        <div class="card-head"><span class="circle">${icon(d.icon)}</span><span class="count">${n} ${pluralObor(n)}</span></div>
        <h3>${esc(d.title)}</h3>
        <p>${esc(d.blurb)}</p>
      </a>`;
    }).join('');
    grid.setAttribute('aria-busy', 'false');
  }

  /* ----- pravidla filtrování ----- */
  groupMatches(g, l) {
    const city = this.cityId();
    if (g.format === 'onsite' && city && g.city_id !== city) return false;      // prezenčně jen ve vybraném městě; online odkudkoli
    const range = this.ageFilter();
    if (range && !overlaps([g.age_min, g.age_max], range)) return false;
    if (this.direction?.id === 'subjects' && this.filters.grade !== 'all') {
      const gr = GRADE_RANGES[this.filters.grade];
      const gmin = g.grade_min ?? this.model.detail(l).grades?.[0];
      const gmax = g.grade_max ?? this.model.detail(l).grades?.[1];
      if (gmin != null && gmax != null && !overlaps([gmin, gmax], gr)) return false;
    }
    return true;
  }

  /* karta je viditelná, jen když věk (a u školních předmětů třída) kurzu odpovídá filtru */
  lessonMatches(l) {
    const range = this.ageFilter();
    if (range && !overlaps(this.model.ageRange(l), range)) return false;
    if (this.direction?.id === 'subjects' && this.filters.grade !== 'all') {
      const gr = this.model.gradeRange(l);
      if (gr && !overlaps(gr, GRADE_RANGES[this.filters.grade])) return false;
    }
    return true;
  }

  rowsOf(l) {
    const f = this.filters;
    const planned = this.model.isPlanned(l.slug);
    const kinds = l.formats.filter((k) => f.format === 'all' || f.format === k);
    const rows = kinds.map((kind) => {
      const all = this.model.groupsOf(l.slug).filter((g) => g.kind === kind);
      const gs = planned ? [] : all.filter((g) => this.groupMatches(g, l));
      const seats = gs.reduce((s, g) => s + Math.max(0, g.seats), 0);
      const prices = gs.map((g) => g.price);
      const where = [...new Set(gs.map((g) => g.format === 'online' ? 'Online' : this.cityName(g.city_id)).filter(Boolean))];
      return { kind, count: gs.length, total: all.length, planned, seats,
        min: prices.length ? Math.min(...prices) : null, max: prices.length ? Math.max(...prices) : null, where };
    });
    return f.onlyFree ? rows.filter((r) => r.seats > 0) : rows;
  }

  /* ----- vykreslení katalogu ----- */
  rowHtml(r) {
    let cls = 'free', txt = seatsText(r.seats);
    if (r.planned) { cls = 'full'; txt = 'Zatím není otevřeno'; }
    else if (!r.count) { cls = 'full'; txt = r.total ? 'Nevypsáno pro váš výběr' : 'Zatím není otevřeno'; }
    else if (r.seats === 0) { cls = 'full'; txt = 'Obsazeno'; }
    else if (r.seats <= 3) cls = 'few';
    const off = !r.count || r.seats === 0 ? ' off' : '';
    const price = r.min == null ? '—' : r.min === r.max ? `${czk.format(r.min)} Kč` : `od ${czk.format(r.min)} Kč`;
    return `<div class="opt${off}">
      <span class="opt-name">${icon(KIND_ICON[r.kind])}${KIND_LABEL[r.kind]}${r.where.length ? `<small class="opt-where">${esc(r.where.join(' · '))}</small>` : ''}</span>
      <span class="opt-price">${price}</span>
      <span class="opt-seats ${cls}">${txt}</span>
    </div>`;
  }

  /* Jediný zdroj pravdy pro stav míst: karta v katalogu i detail kurzu používají tytéž skupiny
     (podle města a věku z filtrů), takže „Poslední místa“ na kartě = „Poslední místa“ v detailu. */
  status(l) {
    if (this.model.isPlanned(l.slug)) return { state: 'planned', seats: 0, groups: [] };
    const groups = this.model.groupsOf(l.slug).filter((g) => this.groupMatches(g, l));
    if (!groups.length) return { state: 'none', seats: 0, groups };
    const seats = groups.reduce((sum, g) => sum + Math.max(0, g.seats), 0);
    return { state: seats <= 0 ? 'full' : seats <= 3 ? 'few' : 'free', seats, groups };
  }

  badgeFor(st) {
    return {
      planned: '<span class="badge soon">Zatím není otevřeno</span>',
      none: '<span class="badge soon">Nevypsáno pro výběr</span>',
      full: '<span class="badge full">Obsazeno</span>',
      few: '<span class="badge few">Poslední místa</span>',
      free: '<span class="badge free">Volná místa</span>'
    }[st.state];
  }

  badgeHtml(l) { return this.badgeFor(this.status(l)); }

  cardHtml(l, rows) {
    const tag = FORMAT_TAGS[l.formats.length === 2 ? 'both' : l.formats[0]];
    const d = CATALOG.directions.find((x) => x.id === l.direction);
    const [a0, a1] = this.model.ageRange(l);
    const prices = rows.map((r) => r.min).filter((p) => p != null);
    const planned = this.model.isPlanned(l.slug);
    const opens = fmtOpen(this.model.opensOn(l.slug));
    const priceTxt = prices.length ? `od ${czk.format(Math.min(...prices))} Kč` : (planned && opens ? `Otevíráme ${opens}` : 'Cena bude upřesněna');
    return `<article class="card lesson" data-slug="${esc(l.slug)}">
      <div class="card-head"><span class="circle">${icon(d?.icon || 'spark')}</span>${this.badgeHtml(l, rows)}</div>
      <h3>${esc(l.title)}</h3>
      <div class="formats-info"><span class="tag-opt">${icon(tag.icon)}${tag.text}</span></div>
      <div class="opts">${rows.map((r) => this.rowHtml(r)).join('')}</div>
      <div class="meta"><span class="age">${icon('users')}${a0}–${a1} let</span><span class="price">${priceTxt}</span></div>
      <button type="button" class="btn-sm lesson-cta">Detail kurzu</button>
    </article>`;
  }

  syncControls() {
    const f = this.filters;
    const isSchool = this.direction?.id === 'subjects';
    const auto = $('age-auto');
    if (auto) {
      auto.hidden = !this.user;
      if (this.user) auto.textContent = `Podle profilu (${this.user.age} let)`;
    }
    document.querySelectorAll('.seg[data-filter]').forEach((seg) => {
      const key = seg.dataset.filter;
      seg.querySelectorAll('button[data-value]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === f[key])));
    });
    if ($('f-grade')) $('f-grade').hidden = !isSchool;
    if ($('grade')) $('grade').value = f.grade;
    if ($('only-free')) $('only-free').checked = f.onlyFree;
  }

  render() {
    const dir = this.direction;
    if (!dir || $('page').hidden) return;
    this.syncControls();

    $('p-title').textContent = dir.title;
    const city = this.cityName(this.cityId());
    const ageInfo = this.filters.age === 'auto' && this.user ? ` · věk dítěte ${this.user.age} let (podle profilu)` : '';
    $('p-where').textContent = `${city ? `Prezenční lekce: ${city} · ` : ''}online lekce odkudkoli${ageInfo}`;

    const grid = $('p-grid');
    if (!this.model.loaded) {
      grid.setAttribute('aria-busy', 'true');
      grid.innerHTML = '<div class="skeleton"></div>'.repeat(6);
      $('p-count').textContent = '';
      $('p-empty').hidden = true;
      return;
    }
    grid.setAttribute('aria-busy', 'false');

    const q = norm(this.filters.q);
    const cards = [];
    for (const l of this.model.lessonsOf(dir.id)) {
      if (q && !norm(l.title).includes(q)) continue;
      if (!this.lessonMatches(l)) continue;
      const rows = this.rowsOf(l);
      if (rows.length) cards.push(this.cardHtml(l, rows));
    }

    grid.innerHTML = cards.join('');
    $('p-empty').hidden = cards.length > 0;
    $('p-count').textContent = (cards.length ? `Nalezeno ${cards.length} ${pluralObor(cards.length)}` : '')
      + (this.model.failed ? ' · Aktuální obsazenost se nepodařilo načíst.' : '');
  }

  /* ===================== Detail kurzu (modální okno) ===================== */
  openCourse(slug) {
    if (!this.model.find(slug)) return;
    this.openSlug = slug;
    this.lastFocus = document.activeElement;
    this.renderCourse();
    $('modal-course').hidden = false;
    document.body.classList.add('no-scroll');
    $('course-box')?.querySelector('[data-close-course]')?.focus();
  }

  closeCourse(silent = false) {
    this.openSlug = null;
    const m = $('modal-course');
    if (m) m.hidden = true;
    document.body.classList.remove('no-scroll');
    if (!silent && this.lastFocus?.focus) this.lastFocus.focus();
  }

  trapFocus(e) {
    const f = [...$('course-box').querySelectorAll('a[href], button:not([disabled]), input, select, textarea')].filter((x) => !x.hidden && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  groupRow(g) {
    const full = g.seats <= 0;
    const mine = !!window.account?.myGroupIds?.has(g.id);        // žák už je v této skupině zapsán
    const where = g.format === 'online' ? `${icon('globe')}Online` : `${icon('pin')}${esc(this.cityName(g.city_id) || 'Prezenčně')}`;
    const seatsCls = full ? 'full' : g.seats <= 3 ? 'few' : 'free';
    return `<li class="grp-row">
      <div class="grp-main">
        <strong>${esc(g.title || KIND_LABEL[g.kind])}</strong>
        <span class="grp-sub">${icon(KIND_ICON[g.kind])}${KIND_LABEL[g.kind]} · ${g.age_min}–${g.age_max} let${g.grade_min != null ? ` · ${g.grade_min}.–${g.grade_max}. třída` : ''}</span>
        <span class="grp-sub">${where}${g.next_start ? ` · ${icon('calendar')}Nejbližší lekce: ${esc(fmtLesson(g.next_start))}` : ' · Termíny budou upřesněny'}</span>
      </div>
      <div class="grp-side">
        <span class="grp-price">${czk.format(g.price)} Kč<small> / měsíc</small></span>
        <span class="opt-seats ${seatsCls}">${full ? 'Obsazeno' : seatsText(g.seats)}</span>
        <button type="button" class="btn fill btn-enroll" data-enroll-group="${g.id}" ${full || mine ? 'disabled' : ''}>${mine ? 'Již zapsáno' : 'Zapsat se na kurz'}</button>
      </div>
    </li>`;
  }

  /* Lektor: ze skupiny (přednost město z filtru), jinak výchozí lektor oboru */
  teacherOf(l) {
    const withT = this.model.groupsOf(l.slug).filter((g) => g.teacher_name);
    const city = this.cityId();
    const g = withT.find((x) => x.city_id === city) || withT[0];
    if (g) return { name: g.teacher_name, years: g.teacher_exp };
    const f = TEACHER_FALLBACK[l.direction] || TEACHER_FALLBACK.other;
    return { name: f[0], years: f[1] };
  }

  citiesHtml(all, planned, onsiteOnly = false) {
    const cur = this.cityId();
    const chip = (on, label, ic, current) => `<li class="${planned ? 'plan' : on ? 'on' : 'off'}${current ? ' cur' : ''}">${icon(ic)}${esc(label)}${!planned && !on ? '<small>nevypsáno</small>' : ''}</li>`;
    const cities = this.cities.map((c) => chip(all.some((g) => g.format === 'onsite' && g.city_id === c.id), c.name, 'pin', c.id === cur));
    const online = onsiteOnly ? '' : chip(all.some((g) => g.format === 'online'), 'Online', 'globe', false);
    return `<section class="course-sec"><h3>${planned ? 'Plánované lokality' : 'Kde se vyučuje'}</h3>
      <ul class="city-chips">${cities.join('')}${online}</ul>${onsiteOnly ? '<p class="hint">Sport se vyučuje pouze prezenčně.</p>' : ''}</section>`;
  }

  teacherHtml(l) {
    const t = this.teacherOf(l);
    return `<section class="course-sec"><h3>Váš lektor</h3>
      <div class="teacher">
        <span class="t-ava" aria-hidden="true">${esc(initials(t.name))}</span>
        <div><strong>${esc(t.name)}</strong>
          <span>${t.years != null ? `Praxe ve výuce: ${yearsText(t.years)}` : 'Zkušený lektor SmartSchool'}</span></div>
      </div></section>`;
  }

  renderCourse() {
    const l = this.model.find(this.openSlug);
    const box = $('course-box');
    if (!l || !box) return;
    const d = this.model.detail(l);
    const dir = CATALOG.directions.find((x) => x.id === l.direction);
    const planned = this.model.isPlanned(l.slug);
    const opens = fmtOpen(this.model.opensOn(l.slug));
    const [a0, a1] = this.model.ageRange(l);
    const grades = this.model.gradeRange(l);
    const all = this.model.groupsOf(l.slug);
    const st = this.status(l);
    const fit = st.groups;
    const shown = fit.length ? fit : all;
    const tag = FORMAT_TAGS[l.formats.length === 2 ? 'both' : l.formats[0]];
    const fmtLabel = l.formats.length === 2 ? 'Obě možnosti' : l.formats[0] === 'solo' ? '1-na-1' : 'Skupina';
    const fmtIcon = l.formats.length === 2 ? 'users' : KIND_ICON[l.formats[0]];
    const dur = d.dur.replace(/ · (\d+) min/, ', $1 min/lekce');

    const status = this.badgeFor(st);

    const program = d.program.map((p, i) => {
      const k = p.indexOf(':');
      const title = k > 0 ? p.slice(0, k) : p, text = k > 0 ? p.slice(k + 1).trim() : '';
      return `<li><span class="step-n">${i + 1}</span><div><strong>${esc(title)}</strong>${text ? `<span>${esc(text)}</span>` : ''}</div></li>`;
    }).join('');

    let action;
    if (planned) {
      const email = window.account?.user?.email || '';
      action = `<section class="course-sec course-plan">
        <div class="plan-ribbon">${icon('calendar')}${opens ? `Otevíráme ${esc(opens)}` : 'Termín otevření upřesníme'}</div>
        <p>Kurz se právě připravuje. Zanechte e-mail a pošleme vám upozornění, jakmile se otevře zápis.</p>
        <button type="button" class="btn fill" data-notify-toggle>Chci dostat upozornění o otevření</button>
        <form id="notify-form" class="notify-form" hidden novalidate>
          <label>Váš e-mail<input name="email" type="email" autocomplete="email" required placeholder="jmeno@example.cz" value="${esc(email)}"></label>
          <button type="submit" class="btn-sm">Odeslat</button>
        </form>
        <p class="form-msg" id="course-msg" role="alert"></p>
      </section>`;
    } else {
      action = `<section class="course-sec">
        <h3>Dostupné skupiny</h3>
        ${fit.length ? '' : '<p class="hint">Pro vybrané město a věk nejsou skupiny vypsány, zobrazujeme všechny dostupné. Upravte město v záhlaví nebo filtr věku.</p>'}
        <ul class="grp-list">${shown.map((g) => this.groupRow(g)).join('')}</ul>
        <p class="form-msg" id="course-msg" role="alert"></p>
      </section>`;
    }

    box.innerHTML = `
      <button type="button" class="modal-x" data-close-course aria-label="Zavřít">×</button>
      <header class="course-head">
        <span class="circle big">${icon(dir?.icon || 'spark')}</span>
        <div>
          <p class="course-kicker">${esc(dir?.title || '')}</p>
          <h2 id="course-title">${esc(l.title)}</h2>
          <div class="course-badges">${status}<span class="tag-opt">${icon(fmtIcon)}${fmtLabel}</span></div>
        </div>
      </header>
      <ul class="course-facts">
        <li>${icon('calendar')}<span><small>Délka kurzu</small>${esc(dur)}</span></li>
        <li>${icon('users')}<span><small>Věk</small>${a0}–${a1} let</span></li>
        <li>${icon('book')}<span><small>Pro koho</small>${esc(d.who)}${grades && l.direction === 'subjects' ? ` · ${grades[0]}.–${grades[1]}. třída` : ''}</span></li>
      </ul>
      <section class="course-sec"><h3>O kurzu</h3>
        <p>Kurz <strong>${esc(l.title)}</strong> patří do oboru ${esc(dir?.title || '')}${dir?.blurb ? ` (${esc(dir.blurb.toLowerCase())})` : ''}. ${esc(d.who)}. Formát výuky: ${esc(tag.text.replace(/^Dostupné: /, '').toLowerCase())}; délka kurzu ${esc(dur)}.</p></section>
      <section class="course-sec"><h3>Čemu se dítě naučí</h3>
        <ul class="skills">${d.skills.map((s) => `<li>${icon('spark')}${esc(s)}</li>`).join('')}</ul></section>
      <section class="course-sec"><h3>Program kurzu</h3><ol class="program">${program}</ol></section>
      ${this.citiesHtml(all, planned, l.direction === 'sport')}
      ${this.teacherHtml(l)}
      ${action}`;
  }

  async enrollGroup(id, btn) {
    const msg = $('course-msg');
    const say = (t, ok = false) => { if (msg) { msg.className = 'form-msg' + (ok ? ' ok' : ''); msg.textContent = t; } };
    const acc = window.account;
    if (!acc?.user) {
      this.closeCourse(true);
      say('');
      return acc?.openLogin ? acc.openLogin('register') : (location.hash = '#/ucet');
    }
    if (acc.user.role !== 'student') return say('Zápis na kurz je dostupný pouze pro účty žáků / rodičů.');
    if (!acc.user.profile_completed) {
      this.closeCourse(true);
      return acc.go ? acc.go('#/ucet') : (location.hash = '#/ucet');
    }
    btn.disabled = true;
    try {
      await Api.join(id);
      acc.myGroupIds?.add(id);
      if (acc.tab === 'courses') acc.show_courses().catch(() => {});   // kabinet zobrazí nový kurz
      say('Hotovo, dítě je zapsáno na kurz. Najdete ho v kabinetu v sekci Moje kurzy.', true);
      await this.model.load();
      this.render();
      this.renderCourse();
      const m = $('course-msg');
      if (m) { m.className = 'form-msg ok'; m.textContent = 'Hotovo, dítě je zapsáno na kurz. Najdete ho v kabinetu v sekci Moje kurzy.'; }
    } catch (err) {
      btn.disabled = false;
      say(err.status === 409 ? 'Skupina je plná, nebo nevyhovuje věku či městu dítěte.' : err.message);
    }
  }

  async subscribe(form) {
    const msg = $('course-msg');
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await Api.notify(this.openSlug, form.email.value.trim());
      form.hidden = true;
      msg.className = 'form-msg ok';
      msg.textContent = 'Děkujeme! Dáme vám vědět, jakmile se kurz otevře.';
    } catch (err) {
      msg.className = 'form-msg';
      msg.textContent = err.message;
    } finally { btn.disabled = false; }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.site = new Site();
  window.site.init();
});

})();