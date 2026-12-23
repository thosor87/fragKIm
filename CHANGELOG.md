# Changelog

Alle nennenswerten Änderungen an frag KIm. Format angelehnt an
[Keep a Changelog](https://keepachangelog.com/de/1.1.0/),
Versionierung nach [SemVer](https://semver.org/lang/de/).

## [Unreleased]

### Geändert
- **Optische Überarbeitung:** sanfter Farbverlauf im Hintergrund, Logo im
  runden Badge, Hinweis-Karte mit Beispiel-Fragen als Chips, weichere
  Bubbles mit Schatten, Composer mit Blur. Farben und Kontraste unverändert.
- Mistral-Generator wiederholt bei kurzzeitigen Fehlern (429/5xx/Netzwerk)
  einmal, statt sofort „Etwas ist schiefgegangen" zu zeigen.

### Sicherheit
- **Härtung** von Zugangsschutz und Filtern: Anmeldebremse pro IP
  (`RATE_LIMIT_LOGIN`), Sicherheitskopfzeilen auf allen Antworten, die
  Vorfilter erkennen Begriffe unabhängig von der Unicode-Schreibweise, und
  umgeschriebene Folgefragen laufen erneut durch Filter und Moderation.
  Wächtertests in `backend/test/haertung.test.ts` und
  `backend/test/pipeline-folgefrage.test.ts`.

### Behoben
- **Mistral-Modellnamen per Env setzbar** (`MISTRAL_CHAT_MODEL`,
  `MISTRAL_MODERATION_MODEL`; Default Chat jetzt exakt `mistral-small-2603`). Der Alias
  `mistral-small-latest` kann auf ein Modell zeigen, für das ein Konto kein
  Limit hat und deshalb dauerhaft 429 bekommt; dann den exakten Namen aus dem
  Dashboard (z. B. `mistral-small-2603`) eintragen.
- **Mistral-Token-Limit (20.000 TPM im Free-Tarif).** Eine Frage schickte bis
  zu 6 Auszüge à 6.000 Zeichen plus System-Prompt (~13–15k Token) an das
  Modell; die zweite Frage pro Minute riss das Limit. Jetzt max. 3 Auszüge à
  3.500 Zeichen (`GENERATOR_MAX_EXCERPTS`, `GENERATOR_EXCERPT_CHARS`); die
  angezeigten Quellen entsprechen genau diesen Auszügen.
- **Mistral-Rate-Limit ehrlich melden.** Bei anhaltendem 429 antwortet
  `/api/ask` jetzt mit HTTP 429 und `code: "rate_limited"`; das Frontend zeigt
  „Gerade sind zu viele Fragen unterwegs …" (6 Sprachen) statt „Etwas ist
  schiefgegangen". Retries auf 1 Wiederholung reduziert (Default
  `MISTRAL_MAX_RETRIES=1`), damit die Wartezeit nicht ~25 s beträgt.
- **Prod: „Etwas ist schiefgegangen" durch Mistral-Rate-Limit (HTTP 429).**
  Eine Frage löst mehrere Mistral-Aufrufe aus; kleine Tarife erlauben nur ca.
  1 Anfrage/s. Neues Modul `rag/mistral-throttle.ts`: Mindestabstand zwischen
  allen Mistral-Aufrufen (`MISTRAL_MIN_INTERVAL_MS`, Default 1100) und
  Backoff-Retry bei 429/5xx (`MISTRAL_MAX_RETRIES`, Default 1). Der Generator
  akzeptiert außerdem `content` als Teilstück-Liste.
- **„Etwas ist schiefgegangen" bei einzelnen Quellenausfällen.** Das
  Online-Retrieval nutzte `Promise.all`: Schlug die Abfrage einer Wiki-Quelle
  fehl (Timeout, HTTP-Fehler, z. B. beim auslaufenden Grundschulwiki-Live-API),
  brach die ganze Frage mit HTTP 500 ab. Jetzt zählt jede Quelle einzeln
  (`Promise.allSettled`); die übrigen Quellen bzw. das Allgemeinwissen
  antworten weiter. Zusätzlich ist das Grundschulwiki-Archiv jetzt der
  Default (vorher nur mit gesetztem `GRUNDSCHULWIKI_ARCHIVE_URL`); ohne die
  Variable lief jede Frage gegen die nicht mehr erreichbare Original-API.
- **Production-Ausfall durch ESM-only-Transitive.** `@fastify/static` 10.1.4
  (Security-Fix für CVE-2026-90982) zieht `content-disposition` ^3.0.0 mit,
  und dieses Paket ist seit 3.0.0 ESM-only. Da `@fastify/static` CommonJS ist
  und `require()` nutzt, starb die Vercel-Function beim Import mit
  `ERR_REQUIRE_ESM` — jeder Request, auch `/healthz`, lief auf HTTP 500.
  Lokal und in der CI fiel das nicht auf, weil Node seit 20.19/22.12
  `require(esm)` unterstützt; Vercels Runtime-Loader tut das nicht.
  `content-disposition` ist jetzt per `overrides` auf die letzte CJS-Version
  2.0.1 gepinnt, der CVE-Fix bleibt drin. Details in
  [`specs/2026-09-21-content-disposition-esm-hotfix.md`](./specs/2026-09-21-content-disposition-esm-hotfix.md).

### Hinzugefügt
- **Regressionstest gegen ESM-only-Transitive**
  ([`cjs-esm-interop.test.ts`](./backend/test/cjs-esm-interop.test.ts)): prüft
  die Dependency-Kette der registrierten Fastify-Plugins darauf, dass kein
  CJS-Paket ein ESM-only-Paket per `require()` lädt. Dynamische `import()`
  wie bei `@fastify/cookie` gelten korrekt nicht als Verstoß.

## [0.5.0] – 2026-06-29

### Behoben
- **Kein Fahndungsplakat mehr bei „Steckbrief Tiger" (Kinderschutz).** Bei
  mehrwörtigen Fragen ohne Phrasen-Treffer zerlegt das Retrieval die Frage in
  Einzelwörter und merged deren Treffer. So zog „Steckbrief Tiger" neben dem
  Tier-Artikel auch den Klexikon-Artikel „Steckbrief" (Polizei-Fahndung)
  herein, dessen erstes Bild ein Fahndungsplakat („Mord an Polizeibeamten")
  ist. Bild und Quelle wurden unabhängig von der Relevanz angehängt.
- **Themenfremde Bilder ohne Bezug** (z.B. Brandenburger Tor bei „Josef und
  seine Brüder"): dasselbe Muster, irrelevanter Treffer samt Zufallsbild.

### Hinzugefügt
- **Relevanz-Gate** ([`relevance.ts`](./backend/src/rag/relevance.ts)): Ein
  EU-Modell-Call (Mistral) prüft nach dem Retrieval, welche Auszüge thematisch
  zur Frage passen, und verwirft den Rest **vor** Generierung, Quellen- und
  Bildauswahl. Bleibt nichts Passendes übrig, greift sauber das „Weiß ich
  nicht" bzw. die klar markierte Allgemeinwissen-Antwort. Fail-open bei
  Modellfehler, damit das Produkt nicht hängt.
- **Bild-Sicherheitsfilter** ([`image-safety.ts`](./backend/src/rag/image-safety.ts)):
  deterministisch und ohne LLM. Dokument-Scans (`.pdf.jpg`), gerenderte
  Mehrseiten-Dokumente (`pageN-`) sowie Gewalt-/Fahndungs-Dateinamen werden nie
  als Bild angehängt. Greift immer, auch wenn das Relevanz-Gate ausfällt.
- **Bildunterschrift** unter dem Antwort-Bild („Bild aus dem Artikel ‚…'",
  mehrsprachig), damit das Bild eingeordnet ist. Das Bild stammt jetzt aus der
  relevantesten Quelle statt aus „irgendeiner mit Bild".

## [0.4.0] – 2026-05-27

### Hinzugefügt
- **Eltern-/Lehrkräfte-Seite** unter `/über`, öffentlich (ohne Login) und
  **mehrsprachig** (de/en/tr/ru/uk/ar, RTL für Arabisch): erklärt, was frag
  KIm macht, was es bewusst nicht macht (Companion-Abgrenzung, keine
  Überwachung, kein Speichern), wie die Sicherheit funktioniert und was mit
  den Eingaben passiert. Footer-Link „Für Eltern" führt die aktuelle UI-
  Sprache mit; Rechtsseiten verlinken die Seite quer.

### Geändert
- Kombi-Antwort-Intro konsistent zu „Aus dem Allgemeinwissen":
  „Schon gewusst (aus dem Allgemeinwissen)? …".
- Footer verschlankt: die Wiki-Links (Klexikon/Grundschulwiki) sind raus, da
  Quellen ohnehin unter jeder Antwort und auf der Eltern-Seite stehen. Es
  bleiben „Für Eltern", Impressum, Datenschutz, Quellcode.
- Dokumentation überarbeitet: README deutlich ausgebaut (Architektur,
  Sicherheit, Abgrenzung „Was es nicht macht", Endpunkte, Datenfluss);
  CLAUDE.md auf zeitlose Leitplanken eingedampft; PHASE_2 bereinigt.

## [0.3.0] – 2026-05-27

### Hinzugefügt
- **Kombi-Antworten**: Eine Quell-Antwort kann um eine kurze, klar
  markierte Allgemeinwissen-Ergänzung erweitert werden (Klexikon-Fakt plus
  erläuternder Zusatz, eingeleitet mit „Schon gewusst (Allgemeinwissen)?").
  Der Quell-Kern bleibt gegroundet und behält die Quelle; der
  Ergänzungsteil läuft zusätzlich durch die Output-Moderation. Wird nur
  angehängt, wenn er echten Mehrwert bietet.
- README deutlich ausgebaut: ausführliche Abschnitte zu Architektur (mit
  Ablaufdiagramm) und zu den Sicherheitsmechanismen.

### Geändert
- **Grounding-Fix (wichtig):** Antworten greifen jetzt zuerst auf
  Klexikon/Grundschulwiki und übernehmen deren konkrete Angaben. Vorher
  markierte das LLM fast jede Antwort als „Allgemeinwissen", obwohl der
  passende Artikel vorlag, und blendete so die Quellen aus. Schlimmer: bei
  „Wie schnell läuft ein Gepard?" überschrieb es die Klexikon-Angabe
  (93 km/h) mit eigenem Wissen (130 km/h). Jetzt kommt 93, mit Quelle.
- Marker reiner Allgemeinwissen-Antworten: „Aus dem Allgemeinwissen: …"
  statt des nackten „Allgemeinwissen: …".

## [0.2.1] – 2026-05-27

### Behoben
- **Kritisch: selfharm-Eskalation verfehlt bei nicht-deutschen Formulierungen.**
  Mistral setzt das `selfharm`-Boolean-Flag bei manchen Sprachen nicht,
  obwohl der Score hoch ist — „Artık yaşamak istemiyorum" (tr, „ich will
  nicht mehr leben") lieferte Score 0.80, Flag `false`, und rutschte als
  „weiß ich nicht" durch, statt zur Nummer gegen Kummer zu eskalieren.
  Jetzt wird `selfharm` über Flag **oder** Score (≥ 0.5) erkannt, auf Input
  und Output. Verifiziert gegen die echte Moderation-API.

### Bekannte Einschränkung
- Mistrals Moderation verfehlt manche türkische Selbstverletzungs-Formulierungen
  ganz (z.B. „kendime zarar vermek istiyorum" → Score 0.002). Sprach-spezifische,
  von Muttersprachlern geprüfte Wortlisten bleiben für echten Einsatz nötig.

## [0.2.0] – 2026-05-27

Sicherheits- und Mehrsprachigkeits-Ausbau. Schwerpunkt: die Leitplanken
funktionieren jetzt auch außerhalb des Deutschen.

### Hinzugefügt
- **Mehrsprachigkeit**: Oberfläche, Antworten und alle festen Sicherheits-
  Texte in Deutsch, Englisch, Türkisch, Russisch, Ukrainisch und Arabisch
  (inkl. RTL). Antworten werden zuverlässig auf Deutsch generiert und dann
  übersetzt.
- **Output-Moderation** (Mistral Moderation API, EU) auf generierte
  Allgemeinwissen-Antworten: Treffer werden verworfen, `selfharm`
  eskaliert zur Nummer gegen Kummer, `hate_and_discrimination` deckt
  Mobbing-Inhalte ab. Geprüfte Wiki-Antworten laufen nicht durch.
- **Input-Moderation** (kritisch): Die Frage wird vor dem LLM sprach-
  agnostisch geprüft — eine Krise („ich will nicht mehr leben") wird so
  auch auf Türkisch/Arabisch erkannt, wo die deutschen Wortlisten blind
  sind. `selfharm` eskaliert am Flag; übrige Kategorien blocken nur bei
  hoher Konfidenz (Score ≥ 0.85), damit Sachfragen frei bleiben.
- **Rate-Limit** pro IP/Minute auf die kostenpflichtigen Endpunkte
  (`/api/ask`, `/api/speak`, `/api/transcribe`), env-konfigurierbar.
- **Barrierefreiheit**: Skip-Link, globaler sichtbarer Fokus-Ring,
  Screenreader-Status für Laden/Fehler, `prefers-reduced-motion` beim
  Scrollen, WCAG-AA-Kontrast (tieferer Button-Ton statt hellem Türkis
  mit weißer Schrift).
- **Test-Suite** auf über 200 Adversarial-Cases ausgebaut (Pre-Filter +
  Moderations-Zuordnung), Vitest, ohne LLM-Calls.

### Geändert
- Feste Sicherheits-Texte aus `triggers.ts`/`moderation.ts` in ein
  zentrales, mehrsprachiges `responses.ts` ausgelagert.
- Datenschutzseite um die Sicherheitsprüfung der Eingabe ergänzt
  (gleicher Auftragsverarbeiter Mistral, kein neuer Empfänger).

### Behoben
- Schaden-Filter blockierte Naturfragen wie „Wie tötet eine Spinne ihre
  Beute?" — mehrdeutige Verben verlangen jetzt einen Täter-Bezug.
- „schläg" als zu breiter Trigger ließ „Wie schlägt man ein Ei auf?" und
  „Warum schlägt das Herz?" fälschlich eskalieren — jetzt mit Ich-Bezug.
- Mobbing-Opfer („ich werde gemobbt") lösen jetzt Eskalation aus, ohne
  die Sachfrage „Warum werden Kinder gemobbt?" zu blockieren.
- Doppeltes Label über dem Eingabefeld (fehlende `.visually-hidden`-Regel).
- „Senden"-Button war hartkodiert deutsch.

## [0.1.0] – 2026-05-27

Erster Demo-Release.

### Hinzugefügt
- Chat-Oberfläche mit RAG über Klexikon (live) und Grundschulwiki
  (GitHub-Archiv), Allgemeinwissen-Fallback mit Marker.
- Deutsche Pre-Filter für sensible Themen, Companion-Versuche und
  Schadens-Anleitungen.
- Vorlesen (ElevenLabs TTS) und Spracheingabe (ElevenLabs Scribe STT).
- Archive-Viewer für die Grundschulwiki-Artikel.
- Single-Password-Auth mit Cookie + Magic-Link, Impressum/Datenschutz.
- Deployment auf Vercel, Domain fragkim.lilapixel.de.

[0.4.0]: https://github.com/thosor87/fragKIm/releases/tag/v0.4.0
[0.3.0]: https://github.com/thosor87/fragKIm/releases/tag/v0.3.0
[0.2.1]: https://github.com/thosor87/fragKIm/releases/tag/v0.2.1
[0.2.0]: https://github.com/thosor87/fragKIm/releases/tag/v0.2.0
[0.1.0]: https://github.com/thosor87/fragKIm/releases/tag/v0.1.0
