# NewsCenter – Projektdokumentation (Innolab 3)

## Überblick

NewsCenter ist eine interne Nachrichtenplattform der FH Technikum Wien. Nutzer
melden sich lokal oder über das FH-LDAP an, abonnieren Themen (Tags), erhalten
Nachrichten in Echtzeit und können Nachrichten von einem LLM zusammenfassen
lassen. Das Backend ist eine Node.js/Express-API mit PostgreSQL, das Frontend
eine Vue-Anwendung.

Diese Dokumentation beschreibt die Sprints im Fach Innolab 3 ab Oktober 2026.
Sprint 1 bis 3 sind abgeschlossen, **Sprint 4 läuft noch** (Stand 30.11.2026).

---

## Sprint 1 – Publish-Agent: Tag-Vorschläge und Abonnentenzahlen (ab 02.10.2026, if24b158)

### Ziel

Beim Verfassen einer Nachricht sollen passende Themen vorgeschlagen werden.
Für jedes Thema soll sichtbar sein, wie viele Nutzer es abonniert haben.

### Umgesetzte Änderungen

**Abonnentenzahlen.** Jeder Tag enthält das Feld `subscriberCount`, berechnet
aus der Tabelle `subscriptions`. Das gilt für `GET /tags`, `GET /tags/{id}`
und die Abonnement-Liste eines Nutzers. Die Themenliste im Frontend
(`TagFilter.vue`) zeigt die Zahl an.

**Tag-Vorschlagsdienst.** `tagSuggestionService.suggestTags({ title, body })`
schlägt Themen zu einem Nachrichtenentwurf vor:

- Bestehende Tags haben immer Vorrang. Sie werden über Treffer im Text, in der
  Tag-Beschreibung und über Synonyme der OpenThesaurus-API gefunden
  (Timeout 3 s, ohne API nur direkte Treffer).
- Nur wenn kein bestehender Tag passt, werden neue Tags vorgeschlagen. Quellen
  sind ein fester Schlagwortkatalog (deutsch und englisch) und Wörter, die in
  Titel **und** Text vorkommen. Füllwörter werden ausgeschlossen.
- Höchstens 6 Vorschläge, davon höchstens 3 neue.

**Endpunkt.** `POST /messages/tag-suggestions` (JWT erforderlich) liefert
`{ suggestions: [{ type, id?, name, subscriberCount, reason }] }`. Die Route
steht vor `/:id`, damit `tag-suggestions` nicht als UUID gelesen wird.

**Frontend.**

- Das Formular „Nachricht erstellen“ zeigt die Vorschläge als klickbare Chips.
- Wird ein neuer Tag gewählt, legt `tagsService.ensureTag()` ihn vor dem
  Veröffentlichen an oder verwendet einen gleichnamigen bestehenden Tag
  (auch bei gleichzeitiger Anlage, HTTP 409).
- In den Einstellungen lässt sich der Publish-Agent ein- und ausschalten
  (`agentSettings.js`, gespeichert in `localStorage`, Standard: an).

### Geänderte und neue Dateien

| Datei | Änderung |
|---|---|
| `backend/src/services/tagSuggestionService.js` | **neu** – Vorschlagslogik |
| `backend/src/repositories/tagRepository.js` | `subscriberCount`, `findAllWithSubscriberCount()` |
| `backend/src/repositories/userRepository.js` | `subscriberCount` in der Abonnement-Liste |
| `backend/src/routes/messages.js` | `POST /tag-suggestions` |
| `backend/src/index.js` | Swagger-Einträge für Vorschläge und `subscriberCount` |
| `backend/tests/tagSuggestionService.test.js` | **neu** – Tests Vorschlagsdienst |
| `frontend/src/services/agentSettings.js` | **neu** – Agent-Einstellungen |
| `frontend/src/services/tagsService.js` | `findTagByName()`, `ensureTag()` |
| `frontend/src/services/messagesService.js` | API-Aufruf Tag-Vorschläge |
| `frontend/src/components/CreateMessageForm.vue` | Vorschlags-Chips |
| `frontend/src/components/TagFilter.vue` | Abonnentenzahl in der Themenliste |
| `frontend/src/views/HomeView.vue` | neue Tags beim Veröffentlichen anlegen |
| `frontend/src/views/SettingsView.vue` | Schalter Publish-Agent |
| `frontend/src/styles/CreateMessageForm.css`, `SettingsView.css`, `TagFilter.css` | Styles |

### Tests und Qualitätssicherung

Backend: **3 Suites / 21 Tests bestanden** (Stand 02.10.2026, Commit `41020b6`).
Nachträglich auf dem Commit-Stand ausgeführt.

TODO: prüfen – ob in Sprint 1 Frontend-Lint/Build oder manuelle Tests
durchgeführt wurden, ist nicht dokumentiert.

### Offene Punkte / Einschränkungen

- `GET /tags/{id}` erzeugte ungültiges SQL (`WHERE` nach `GROUP BY`).
  Behoben in Sprint 2.
- Die Publish-Agent-Einstellung liegt nur im Browser (`localStorage`), nicht
  im Benutzerkonto.

---

## Sprint 2 – Entkopplung von Backend und Frontend (ab 03.10.2026, andizj)

### Ziel

Die Backend-Services sollen unabhängig von der Benutzeroberfläche nutzbar
sein: kontrollierter Zugriff (CORS), versionierte API und eine vollständige
API-Dokumentation.

### Umgesetzte Änderungen

**CORS über Umgebungsvariable.** Vorher erlaubte `app.use(cors())` alle
Origins. Jetzt gilt eine Whitelist aus `ALLOWED_ORIGIN` (kommasepariert,
Standard `*`):

```js
// backend/src/index.js
const allowedOrigins = (process.env.ALLOWED_ORIGIN || "*").split(",").map(o => o.trim());
app.use(cors({ origin: ..., methods: [...], allowedHeaders: [...], credentials: true }));
```

Für Produktion wird `ALLOWED_ORIGIN` auf die echte Domain gesetzt.

**API-Versionierung.** Alle Routen liegen unter `/api/v1`, damit spätere
Breaking Changes nicht sofort das Frontend brechen:

```js
// backend/src/index.js
const API_PREFIX = "/api/v1";
app.use(`${API_PREFIX}/users`,    usersRouter);
app.use(`${API_PREFIX}/tags`,     tagsRouter);
app.use(`${API_PREFIX}/messages`, messagesRouter);
```

Das Frontend ergänzt den Präfix zentral in `frontend/src/services/api.js`
(`baseURL` = `VUE_APP_API_URL` + `/api/v1`). Ausnahme: `/subscribe` (SSE)
bleibt ohne Präfix, weil `EventSource` keine eigenen Header unterstützt und
der JWT als Query-Parameter übergeben wird.

**Vollständige Swagger-Dokumentation.** Alle Endpunkte sind dokumentiert,
erreichbar unter `http://localhost:3000/api-docs`:

| Gruppe | Endpunkte |
|---|---|
| Users | `GET /users`, `POST /users`, `POST /users/login`, `GET /users/{id}` |
| Subscriptions | `GET /users/{id}/subscriptions`, `POST /users/{id}/subscriptions`, `DELETE /users/{id}/subscriptions/{tagId}` |
| Tags | `GET /tags`, `POST /tags`, `GET /tags/{id}` |
| Messages | `GET /messages`, `POST /messages`, `GET /messages/{id}`, `GET /messages/search`, `POST /messages/{id}/tags`, `POST /messages/{id}/summarize`, `POST /messages/tag-suggestions` |
| SSE | `GET /subscribe` |

Dazu kommen wiederverwendbare Schemas (`User`, `Message`, `Tag`, `Error`) und
das Sicherheitsschema `BearerAuth` (JWT).

**Swagger ausgelagert.** Die Spezifikation stand direkt in `index.js` und
liegt jetzt in `backend/swagger.js` (`setupSwagger(app, { port, apiPrefix })`).
`index.js` schrumpfte von 574 auf 121 Zeilen.

**Weitere Änderungen.**

- Header und Einstellungen zeigen den Namen des angemeldeten Nutzers.
- Fehler aus Sprint 1 behoben: SQL-Reihenfolge `WHERE`/`GROUP BY` in
  `tagRepository.findById`.
- Das Ollama-Modell für Zusammenfassungen ist über `OLLAMA_MODEL`
  konfigurierbar (Standard `llama3`). In Sprint 4 ersetzt durch `LLM_MODEL`.

### Geänderte und neue Dateien

| Datei | Änderung |
|---|---|
| `backend/src/index.js` | CORS-Whitelist, `/api/v1`-Präfix, SSE-Header bereinigt, Swagger ausgelagert |
| `backend/swagger.js` | vollständige OpenAPI-Spezifikation mit Schemas und Auth |
| `backend/src/repositories/tagRepository.js` | SQL-Fix `findById` |
| `backend/src/services/messageService.js` | Modell aus `OLLAMA_MODEL` |
| `backend/.env`, `docker-compose.yml` | `ALLOWED_ORIGIN`, `OLLAMA_MODEL` |
| `frontend/src/services/api.js` | `baseURL` um `/api/v1` erweitert |
| `frontend/src/services/sseService.js` | Kommentar zur SSE-Ausnahme |
| `frontend/src/components/AppHeader.vue`, `frontend/src/views/SettingsView.vue` | Name des angemeldeten Nutzers |
| `documentation.md` | **neu** angelegt |

### Tests und Qualitätssicherung

Backend: **3 Suites / 21 Tests bestanden** (Stand 03.10.2026, Commit
`c57b236`). Nachträglich auf dem Commit-Stand ausgeführt. Sprint 2 hat keine
Tests hinzugefügt.

TODO: prüfen – ob Frontend-Lint/Build oder manuelle Tests durchgeführt
wurden, ist nicht dokumentiert.

### Offene Punkte / Einschränkungen

- Die Ollama-Adresse stand weiterhin fest im Code (`host.docker.internal`).
  Behoben in Sprint 4.
- Die Root-Pfade ohne `/api/v1` wurden in Sprint 3 als kompatible Aliase
  wieder ergänzt.

---

## Sprint 3 – LDAP-Profiling und Identifikationslogik (bis 04.11.2026, if24b158)

### Ziel

Beim LDAP-Login sollen aus der FH-Kennung (z. B. `if24b032`) Profildaten
abgeleitet, gespeichert und in den Einstellungen angezeigt werden. Zusätzlich
soll der echte Name aus dem LDAP übernommen werden.

### Umgesetzte Änderungen

**Ablauf.**

```
LDAP-Login (Bestands- oder Neuanlage)
        │
        ▼
Kennungsparser: if24b032 → "if" | "24" | "b" | "032"
        │
        ▼
deriveProfile() → { studentId, studyProgram, degree, studyStartYear }
        │
        ▼
Speichern beim ersten Login, Aktualisieren bei jedem weiteren Login
        │
        ▼
GET /api/v1/users/me → Profilfelder + berechnetes currentSemester
        │
        ▼
SettingsView: Profilkarte (nur Anzeige)
```

**Kennungsparser** (`backend/src/utils/studentIdParser.js`). Reine Funktion
ohne LDAP-, Auth- oder DB-Abhängigkeit.

- Format: `<2-stelliges Kürzel><2-stelliges Jahr><Abschlussbuchstabe><3-stellige Nummer>`,
  RegEx `^[a-zA-Z]{2}\d{2}[a-zA-Z]\d{3}$`.
- Groß-/Kleinschreibung und Leerzeichen am Rand werden toleriert.
- Ungültiges Format (z. B. Mitarbeiterkennungen wie `m.mustermann`):
  `{ valid: false, studentId }`, keine Profilfelder.
- Zuordnung nur für bestätigte Werte: `if` → `Informatik`, `b` → `Bachelor`,
  alles andere → `"unbekannt"`. In Sprint 4 durch eine JSON-Konfiguration
  ersetzt.
- Studienbeginn: zweistelliges Jahr → `20xx` (`24` → `2024`).

**Semesterberechnung** (`backend/src/utils/semester.js`).
`calculateSemester(studyStartYear, date = new Date())`:

- Annahme: Studienbeginn im Wintersemester. WS = Oktober–Februar,
  SS = März–September.
- Rückgabe: Semesterzahl (1 = erstes Semester) oder `null` bei ungültigem
  oder zukünftigem Studienbeginn.
- Beispiel: Studienbeginn 2024, Stand November 2026 → 5. Semester.
- Das Semester wird nicht gespeichert, sondern bei jedem Abruf berechnet.

**Profil beim LDAP-Login** (`backend/src/services/userService.js`).

- Neues LDAP-Konto (Just-in-Time-Anlage): Profilfelder werden gleich
  mitgespeichert. Rolle `STUDENT` bei gültiger Kennung, sonst `EMPLOYEE`.
- Bestehendes LDAP-Konto: Profilfelder werden bei jedem Login aktualisiert
  (`userRepository.updateProfile`).
- Lokale Konten werden nie verändert.
- Die Struktur der Login-Antwort bleibt `{ message, token, user }`, ohne
  Profilfelder. JWT-Payload (`userId`, `email`, `role`) und Laufzeit
  (`JWT_EXPIRES_IN`, Standard 2 h) sind unverändert.

**Anzeigename aus dem LDAP** (`authService.js`, neu `ldapProfileService.js`).
Ursprünglich wurde die Kennung als Anzeigename gespeichert. Jetzt gilt:

- Nach StartTLS und erfolgreichem Bind liest `authenticateLDAP()` auf
  derselben Verbindung den eigenen Eintrag (Base-Scope, `(objectClass=*)`,
  Limit 1, keine Alias-Auflösung, keine Referrals).
- `ldapProfileService` prüft, ob DN und `uid` zum angemeldeten Nutzer passen.
  Eine reine Abweichung in der Schreibweise wird nur bei bekannten
  Case-Ignore-Attributen und passender `uid` akzeptiert. Andere, mehrdeutige
  oder unvollständige Ergebnisse liefern keinen Namen.
- Der Name ist `givenName` + Leerzeichen + `sn`, nur bei eindeutigen, nicht
  leeren Werten. `cn`, E-Mail und Kennung sind kein Ersatz.
- Ein Lesefehler nach erfolgreichem Bind ist kein Anmeldefehler. Ein
  vorhandener Name bleibt dann erhalten. Neue Konten ohne verifizierten Namen
  speichern einen leeren String, die Oberfläche zeigt „Nicht verfügbar“.
- `updateLdapDisplayName()` schreibt nur `display_name` und schützt lokale
  Konten über den LDAP-Marker in der SQL-Bedingung. Das `user`-Objekt der
  Login-Antwort stammt aus der frisch aktualisierten Zeile. Bestandskonten
  bekommen ihren Namen beim nächsten LDAP-Login.
- Unbind bzw. erzwungener Disconnect schließen die Verbindung auch bei
  Fehlern und Timeouts. LDAP-Einträge, Namen und Fehlermeldungen werden nicht
  protokolliert.
- Der Frontend-Store `frontend/src/store/user.js` hält den Namen für Session,
  Header und Einstellungen synchron. Späte Antworten eines anderen Kontos
  werden verworfen, Logout leert den Stand.

**Profil-API** `GET /api/v1/users/me` (`backend/src/routes/users.js`).

- JWT erforderlich. Die Benutzer-ID kommt nur aus dem Token
  (`req.user.id`), nie aus Pfad oder Query.
- Die Route steht vor `/:id`, damit `me` nicht als UUID gelesen wird.
- Enthält nie Passwort-Hashes. Fehlen Profildaten, sind die vier Profilfelder
  und `currentSemester` `null`.
- Fehler: `401 MISSING_AUTH_HEADER`, `401 INVALID_AUTH_FORMAT`,
  `401 INVALID_OR_EXPIRED_TOKEN`, `404 User not found`.

| DB-Spalte (`users`) | API-Feld | Typ | Beispiel | Ohne Kennung |
|---|---|---|---|---|
| `student_id` (UNIQUE, neu) | – (nur intern) | text | `if24b032` | `NULL` |
| `study_program` (neu) | `studyProgram` | string\|null | `Informatik` | `NULL` |
| `degree` (neu) | `degree` | string\|null | `Bachelor` | `NULL` |
| `study_start_year` (neu) | `studyStartYear` | integer\|null | `2024` | `NULL` |
| – (berechnet) | `currentSemester` | integer\|null | `5` | `null` |
| `id` | `id` | uuid | | |
| `display_name` | `displayName` | string | | |
| `email` | `email` | string | | |
| `role` | `role` | `STUDENT`\|`EMPLOYEE` | | |

Bei gültiger Kennung mit unbekanntem Kürzel wird `"unbekannt"` gespeichert,
nicht `null`.

Beispiel (LDAP-Student, Stand 04.11.2026):

```json
{
  "id": "…",
  "displayName": "<givenName> <sn>",
  "email": "if24b032@technikum-wien.at",
  "role": "STUDENT",
  "studyProgram": "Informatik",
  "degree": "Bachelor",
  "studyStartYear": 2024,
  "currentSemester": 5
}
```

Bei lokalen Konten oder Konten ohne Profildaten sind `studyProgram`,
`degree`, `studyStartYear` und `currentSemester` `null`.

**Profilkarte im Frontend** (`frontend/src/views/SettingsView.vue`).

- Neue Karte „Nur zur Anzeige“ oberhalb des Rollen-Agents, geladen über
  `frontend/src/services/profileService.js`.
- Zeigt Anzeigename, E-Mail, Rolle, Studiengang, Abschluss, Studienbeginn und
  aktuelles Semester. Fehlende Werte erscheinen als „Nicht verfügbar“.
- Lade- und Fehlerzustand (401 → „Nicht angemeldet – bitte erneut
  einloggen.“, sonst „Profil konnte nicht geladen werden.“).

**Datenbank-Migration.** `db/migrations/001_user_profile_fields.sql` fügt vier
`NULL`-fähige Spalten hinzu (`student_id` UNIQUE, `study_program`, `degree`,
`study_start_year`). Die Migration ist additiv und mehrfach ausführbar
(`ADD COLUMN IF NOT EXISTS`). Frische Datenbanken erhalten die Spalten über
`db/init/01_schema.sql`. Anwendung: siehe Anhang.

**Zusammenführung mit Sprint 1 und 2.** Sprint 3 wurde auf einem Stand vor
Sprint 1 begonnen und am 04.11.2026 mit Sprint 1 und 2 zusammengeführt
(Merge `sprint-2` → `sprint-3-ldap-profiling`):

- Die Routen unter `/api/v1` sind maßgeblich. `/users`, `/tags` und
  `/messages` bleiben als kompatible Aliase erhalten.
- Der Profilservice ruft `/users/me` auf, der API-Client ergänzt `/api/v1`
  nur einmal.
- Swagger in `backend/swagger.js` enthält zusätzlich das Schema
  `UserProfile` und den Profil-Endpunkt.

### Geänderte und neue Dateien

| Datei | Änderung |
|---|---|
| `backend/src/utils/studentIdParser.js` | **neu** – Kennungsparser |
| `backend/src/utils/semester.js` | **neu** – Semesterberechnung |
| `backend/src/services/ldapProfileService.js` | **neu** – eigenen LDAP-Eintrag lesen und prüfen |
| `backend/src/services/authService.js` | Read nach dem Bind, sicheres Schließen der Verbindung |
| `backend/src/services/userService.js` | `deriveProfile()`, Profil und Name beim Login, `getMyProfile()` |
| `backend/src/repositories/userRepository.js` | Profilfelder in `create()`, `updateProfile()`, `findProfileById()`, `updateLdapDisplayName()` |
| `backend/src/routes/users.js` | `GET /me` vor `/:id` |
| `backend/src/index.js`, `backend/swagger.js` | Aliase, `UserProfile`, `BearerAuth` |
| `db/migrations/001_user_profile_fields.sql` | **neu** – Migration |
| `db/init/01_schema.sql` | Profilspalten für frische Datenbanken |
| `frontend/src/services/profileService.js` | **neu** – `getMyProfile()` |
| `frontend/src/store/user.js` | **neu** – reaktiver Benutzer-Store |
| `frontend/src/views/SettingsView.vue`, `frontend/src/styles/SettingsView.css` | Profilkarte |
| `frontend/src/components/AppHeader.vue`, `frontend/src/views/LandingView.vue` | Name aus dem Store |
| `backend/tests/studentIdParser.test.js`, `semester.test.js`, `userRepository.profile.test.js`, `userService.loginProfile.test.js`, `userProfileApi.test.js` | **neu** – Profil-Tests |
| `backend/tests/authService.ldapProfile.test.js`, `ldapLoginApi.test.js` | **neu** – Tests LDAP-Name |
| `backend/tests/sprintIntegration.test.js` | **neu** – Integrationstest aller Sprint-Stände |
| `frontend/tests/userProfile.test.js` | **neu** – Frontend-Tests Profil und Store |

Unverändert: `backend/src/middleware/auth.js`, Rollenlogik, JWT-Signatur.

### Tests und Qualitätssicherung

Alle automatisierten Tests mocken LDAP, Datenbank und Netz.

| Zeitpunkt | Ergebnis |
|---|---|
| Profil-Funktionen fertig (04.11.2026) | 7 Suites / 81 Tests bestanden (aus bisheriger Doku) |
| Nach dem Merge mit Sprint 1 und 2 (04.11.2026) | 9 Suites / 108 Tests bestanden (aus bisheriger Doku) |
| Sprint-Ende, Commit `300de2f` (04.11.2026) | **11 Suites / 170 Tests bestanden** (nachträglich ausgeführt) |

**Live-Prüfung (Profil-Funktionen).** 50 Checks gegen den laufenden
Container-Stack, alle bestanden. LDAP lief über einen prozessinternen Mock,
Login-, Profil-, JWT- und API-Pfade waren echter Produktcode.

- Neuer LDAP-Student → Konto + Profil → `GET /me` mit `currentSemester: 5`,
  ohne `password_hash`.
- Bestehendes LDAP-Konto: Profil ergänzt, Folge-Login schreibt dieselben Werte.
- Lokale Konten, falsche Passwörter (401), Konten ohne Profildaten.
- Grenzfälle: unbekanntes Kürzel (`xy24b001`), unbekannter Abschluss
  (`if24x001`), Mitarbeiterkennung (`m.mustermann` → `EMPLOYEE`, alle
  Profilfelder `null`).
- Regression: Feed mit Rollenfilter, Thesaurus-Suche, Tags, Abonnements,
  Benutzer-Routen, alle 401-Fälle, Swagger.
- QA-Testkonten wurden danach entfernt, Bestandsdaten blieben unverändert.

**Integrationsprüfung nach dem Merge.**

- `sprintIntegration.test.js` startet die echte App auf einem freien Port
  (DB und Thesaurus gemockt) und prüft Versionierung, Aliase, Counts,
  Vorschläge, Profil, CORS, Swagger und SSE zusammen.
- Frontend: `npm run lint -- --no-fix` fehlerfrei, `npm run build`
  erfolgreich (Hinweise nur zu Browserslist und Bundle-Größen).
- Docker-Images gebaut, 16 Live-Smokeprüfungen bestanden (Routen, Counts
  gegen SQL-Zählung, Vorschläge ohne Speicherung, Profil, Feed, Suche,
  Swagger, Ollama-Modellkonfiguration).
- Migration zweimal auf einer temporären Tabelle geprüft und zurückgerollt.
- Nicht enthalten: schreibende Veröffentlichungs-/Abonnement-Tests und ein
  echter LDAP-Bind.

**LDAP-Live-Diagnose.** Ein autorisierter Diagnosecheck gegen das FH-LDAP
(Bind, Read, DN-/`uid`-Prüfung, Ergebniscode 0) bestätigte `givenName` und
`sn` als eindeutige Attribute des eigenen Eintrags.

### Offene Punkte / Einschränkungen

1. **Studiengang-Zuordnung unvollständig.** Nur `if` → Informatik und
   `b` → Bachelor waren hinterlegt. In Sprint 4 behoben.
2. **Master-Format unbestätigt.** Ob Master über denselben Aufbau mit eigenem
   Buchstaben kodiert ist, ist nicht bestätigt. Ein abweichendes Format würde
   als ungültig erkannt und ergibt kein Profil.
3. **Semester ist berechnet.** Unterbrechungen, wiederholte Semester oder
   abweichende Studienpläne werden nicht berücksichtigt. Der Studienbeginn im
   Wintersemester ist eine Annahme.
4. **Jahr immer `20xx`.** Keine Jahrhundert-Logik.
5. **LDAP nur teilweise live getestet.** Die Diagnose prüfte Bind und Read
   gegen das FH-LDAP. Ein vollständiger Login über die App mit echtem LDAP
   ist nicht dokumentiert. TODO: prüfen.
6. **Mitarbeiterkennung undefiniert.** Jedes nicht passende Format ergibt
   `EMPLOYEE` ohne Profilfelder.
7. **Name im Frontend erst nach Neuladen.** Nach dem Login zeigte das
   Frontend den neuen Namen nicht sofort. Behoben in Sprint 4.

---

## Sprint 4 – Org-Targeting, LDAP-Attribute, Bedienung und LLM-Anbindung (seit 04.11.2026, andizj) – IN ARBEIT

> Dieser Sprint läuft noch. Alle Angaben beschreiben den Stand vom
> 30.11.2026.

### Ziel

Laut Semester-Roadmap: **Erweitertes Org-Targeting & CIS-Sync**.

- Fakultäts-Mapping: automatische Zuordnung zu Fakultäten (z. B. `compsci`)
  über eine zentrale Config-Datei. **Umgesetzt** (29.11.2026).
- Organisatorische Tags über das CIS für Masterstudierende und Mitarbeitende,
  CIS-Funktionen ohne Ablaufdatum als dauerhafte Org-Tags. **Offen** – der
  Zugang zum CIS ist noch nicht geklärt.

Zusätzlich enthält der Sprint Änderungen an der Bedienung des Frontends,
mehrere Themen pro Nachricht, die Studiengang-Zuordnung aus JSON, eine
anbieterunabhängige LLM-Anbindung, weitere LDAP-Attribute im Profil und die
neue Rolle „Extern“.

### Umgesetzte Änderungen

**Name direkt nach dem Login** (04.11.2026). Nach dem Login lädt
`LandingView.vue` zusätzlich `GET /users/me` und aktualisiert den Store.
Schlägt das fehl, wird der Login nicht blockiert.

**Zusammenführung in `main`** (18.11.2026). Merge-Commit `b283cbf` führt die
Sprint-Stände mit `main` zusammen und aktualisiert die README.

**Oberfläche auf Deutsch** (18.11.2026). Restliche englische Texte im Header
(„Interne Neuigkeiten & Ankündigungen“), in der Nachrichtenliste („Aktuelle
Nachrichten“, „Anzeige: Alle“, Lade- und Fehlermeldungen) und im Formular
übersetzt. Neu hinzugekommen ist `struktur.txt` mit der Ordnerstruktur des
Projekts.

**„Neue Nachricht“ als Modal** (18.11.2026).

- Das Formular ist nicht mehr fest im Feed eingebettet, sondern öffnet sich
  über den Button „Neue Nachricht“ im Header.
- Aus den Einstellungen leitet der Button auf `/feed?compose=1` weiter. Der
  Feed öffnet das Modal und entfernt den Parameter wieder.
- Nach erfolgreichem Absenden schließt sich das Modal nach 1,5 s.

**Studiengänge aus JSON** (19.11.2026). Ersetzt die feste Zuordnung aus
Sprint 3.

- Die Zuordnung steht in `backend/src/config/studyPrograms.json`
  (Studiengangsliste der FH, Abschnitte `degrees` und `studyPrograms`).
- Gesucht wird über den FH-Code aus Abschlussbuchstabe + Kürzel:
  `if24b032` → `BIF` → „Informatik/Computer Science“. Das Kürzel allein ist
  nicht eindeutig (`BSE` = Sports Engineering & Ergonomics, `MSE` = Software
  Engineering).
- Abschlussnamen gibt es für `B` (Bachelor) und `M` (Master). Seit der
  Meeting-Ergänzung vom 03.12.2026 liefert die explizite Positivliste
  `coursePrograms` zusätzlich `"Lehrgang"`. Andere Codes bleiben `"unbekannt"`.
- Neue Studiengänge werden ohne Code-Änderung in der JSON-Datei ergänzt.

**Bis zu 3 Themen pro Nachricht** (19.11.2026).

- `POST /api/v1/messages/{id}/tags` akzeptiert `{ "tagIds": [...] }` (max. 3).
  Der bisherige Aufruf mit `{ "tagId": "..." }` funktioniert weiter.
- Doppelte IDs werden ignoriert. Mehr als 3 Themen insgesamt → `400`
  „Eine Nachricht kann maximal 3 Themen haben.“, bereits zugewiesener Tag
  → `409`.
- Alle Tags werden in einem SQL-Statement eingefügt (alles oder nichts),
  danach folgt genau ein SSE-Broadcast.
- Frontend: Themen als entfernbare Chips („Themen 2/3“), gewählte Themen
  verschwinden aus dem Dropdown, Vorschläge lassen sich an- und abwählen.
  Mindestens ein Thema ist Pflicht.
- Das Limit steht im Backend in `MAX_TAGS_PER_MESSAGE` und im Frontend in
  `MAX_TAGS`. Beide Werte müssen übereinstimmen.

**LLM-Anbindung über API-Key** (23.11.2026, Commit `378539d`). Ersetzt
die feste Ollama-Anbindung und `OLLAMA_MODEL` aus Sprint 2.

- Neuer Service `backend/src/services/llmService.js`: einzige Stelle, die mit
  dem LLM spricht (`POST <LLM_BASE_URL>/chat/completions`, OpenAI-kompatibel).
  Ein gesetzter API-Key geht als `Authorization: Bearer <key>` mit.
- Damit funktioniert jeder Anbieter mit OpenAI-kompatibler API (z. B. OpenAI,
  Anthropic, Google Gemini, Mistral, Groq, lokales Ollama). Der Wechsel ist
  eine reine Konfigurationsänderung (siehe Anhang).
- `messageService.summarizeMessage` ruft nur noch `llmService.generateText()`
  auf. Das npm-Paket `ollama` und die feste Adresse
  `host.docker.internal:11434` im Code sind entfernt.
- Fehler (falscher Key 401/403, unbekanntes Modell 404, Rate-Limit 429,
  Timeout, nicht erreichbar) ergeben `503` mit deutscher Meldung statt `500`.
  Der API-Key wird nie protokolliert.
- Getestet mit lokalem Ollama (`llama3.2:1b`, `llama3.2:3b`) und Groq
  (`openai/gpt-oss-20b`).
- Der Standard für das Ollama-Modell in `docker-compose.yml` war seit
  18.11.2026 `llama3.2:3b` und ist jetzt der Standard von `LLM_MODEL`.

**Neue Überschrift im Formular** (23.11.2026, Commit `3a022b0`): „Nachricht
erstellen“ / „Erstelle eine neue Ankündigung für das NewsCenter“. Außerdem
entfernte Kommentare in `studentIdParser.js` und `messageService.js`, ohne
Änderung der Logik.

**Fakultäts-Mapping** (29.11.2026, Commit `0e3b168`). Erster Teil des
Roadmap-Ziels „Erweitertes Org-Targeting“.

- `studyPrograms.json` hat einen neuen Abschnitt `faculties`. Die Zuordnung
  folgt der Studiengangsübersicht auf der FH-Webseite:

  | Schlüssel | Fakultät | Studiengänge (FH-Code) |
  |---|---|---|
  | `compsci` | Computer Science & Applied Mathematics | BIF, BWI, MAD, MCT, MCS, MQE, MSE, MWI |
  | `electronic` | Electronic Engineering & Entrepreneurship | BEL, BIC, MES, MIO, MLE |
  | `industrial` | Industrial Engineering | BEE, BIW, BMB, BMR, BHE, MIB, MTM, MGT, MMB, MEE, MRE |
  | `lifescience` | Life Science Engineering | BBE, BUB, BSE, MGR, MME, MST, MTE, MUT |
  | `academy` | Technikum Wien Academy | L-Codes (Lehrgänge) |

- Anzeigenamen am 03.12.2026 mit der [offiziellen Fakultätsübersicht](https://www.technikum-wien.at/fakultaeten/)
  abgeglichen: `compsci` und `electronic` auf die vollständigen Bezeichnungen
  korrigiert. `GET /users/me` ermittelt `facultyName` bei jedem Abruf aus der Config
  anhand des gespeicherten Fakultätsschlüssels. Auch bestehende Profile erhalten
  die Korrektur beim nächsten Laden, ohne erneuten Login oder Datenmigration.
- Der Kennungsparser liefert zusätzlich `faculty` (`if24b032` → `compsci`).
  Unbekannte Kürzel ergeben `"unbekannt"`, gespeichert wird dann `NULL`.
- Die Fakultät wird beim LDAP-Login in `users.faculty` gespeichert (Migration
  `002`) und steht im JWT (`req.user.faculty`).
- `GET /users/me` liefert zusätzlich `faculty` und `facultyName`.
- Neue Hilfsfunktionen im Parser: `getFacultyName()`, `isKnownFaculty()`,
  `listFaculties()`.

**Nachrichten an Fakultäten richten** (29.11.2026, Commit `2340b62`).

- Neue Spalte `messages.target_faculties` (Text-Array, Migration `003`).
  Leeres Array = an alle Fakultäten, dadurch bleiben bestehende Nachrichten
  für alle sichtbar.
- `POST /messages` akzeptiert `targetFaculties` (z. B. `["compsci"]`).
  Unbekannte Fakultäten oder ein falscher Typ → `400`, Duplikate werden
  entfernt.
- Die Sichtbarkeit wird **serverseitig** erzwungen (Hilfsfunktion
  `visibleTo()` in `messageRepository.js`): Rolle passt **und** (keine
  Ziel-Fakultät **oder** Fakultät des Nutzers enthalten). Das gilt für Feed
  (alle, nach Tag, nach Abos), Suche, Einzelnachricht, Zusammenfassung und den
  SSE-Live-Feed.
- Die Fakultät des Nutzers kommt aus dem JWT, nie aus der Anfrage.
- Nutzer ohne Fakultät (Mitarbeitende, Externe) sehen nur Nachrichten ohne
  Fakultäts-Targeting.
- Neuer Endpunkt `GET /api/v1/faculties` (Alias `/faculties`) liefert
  `[{ key, name }]` aus der Config.
- Frontend: Fakultäts-Chips im Dialog „Nachricht erstellen“ (keine Auswahl =
  alle), grünes Badge „🏛 Computer Science & Applied Mathematics“ auf der Nachricht.

**LDAP-Diagnose-Skript** (29.11.2026, nicht committet).
`backend/scripts/ldap-diagnose.js` meldet sich wie der Login an (StartTLS +
Bind) und listet die Attribute des **eigenen** LDAP-Eintrags auf, mit
`--values` auch die Werte. Es speichert und ändert nichts.

```bash
node backend/scripts/ldap-diagnose.js            # nur Attributnamen
node backend/scripts/ldap-diagnose.js --values   # mit Werten (persönliche Daten!)
```

Ergebnis mit einem BIF-Studierendenkonto: 29 Attribute, darunter `ou`
(„Informatik/Computer Science“, „BIF“), `employeeType` (`BIF`) und `memberOf`
mit Gruppen wie `TW_STD`, `BIF_VZ`, `BIF5`, `BIF5D`, `BIF5D3`. Gruppen früherer
Semester (`BIF4…`) bleiben erhalten.

**Weitere LDAP-Attribute im Profil** (30.11.2026, Commit `e0740b4`). Vorgabe
aus dem Team: Attribute ergänzen, aber **ohne Logik**, weil
Mitarbeiter-Attribute nicht getestet werden können.

- `ldapProfileService.js` liest zusätzlich `mail`, `ou`, `employeeType`,
  `memberOf` (bestätigt) und `department`, `departmentNumber`, `title`, `o`
  (vermutete Mitarbeiter-Attribute, ungetestet).
- **Nicht** angefragt werden sensible oder technische Attribute:
  Kartennummern (`twCardNumber`, `twHitagCardNumber`), `employeeNumber`,
  `uidNumber`/`gidNumber`, `homeDirectory`, `mailbox`, `userPassword`.
- `memberOf` wird nur als Gruppenname gespeichert (`BIF5D3` statt
  `cn=BIF5D3,ou=MirrorGroup,…`).
- Speicherung unverändert als JSON in `users.ldap_attributes` (Migration
  `004`), nur für LDAP-Konten. Ein Speicherfehler blockiert den Login nicht.

**Verband und Gruppe** (30.11.2026, Commit `e0740b4`).

- `backend/src/utils/ldapGroups.js` wertet `memberOf` aus:
  `<Studiengang><Semester><Verband><Gruppe>`, z. B. `BIF5D3` → Verband D,
  Gruppe 3. Der Studiengang muss zu `employeeType` passen.
- Es zählt nur das höchste Semester (alte Gruppen `BIF4D3` werden ignoriert).
- Im Zweifel wird nichts geraten: zwei Verbände im selben Semester → keine
  Angabe, mehrere Gruppen → nur der Verband.
- `GET /users/me` liefert `verband` und `group`. Beide werden beim Abruf aus
  `ldap_attributes` berechnet (keine eigene Spalte).

**Profilkarte überarbeitet** (30.11.2026, Commit `e0740b4`).

- Beschriftete Felder, nur wenn ein Wert vorhanden ist (statt „Nicht
  verfügbar“).
- Studierende: Name, E-Mail, Rolle („Studierende/r“), Studium, Abschluss,
  Fakultät, Semester, Verband, Gruppe.
- Mitarbeitende: Name, E-Mail, Rolle („Mitarbeiter/in“) und – falls im LDAP
  vorhanden – Department, Funktion, Organisation (ungetestet).
- Externe: Name, E-Mail, Rolle („Extern“).
- Entfernt: Studienbeginnjahr, doppelte LDAP-Felder (E-Mail, `ou`,
  `employeeType`) und die rohe Gruppenliste.

**Neue Rolle „Extern“** (30.11.2026, Commit `111178c`).

- Neue Rolle `EXTERNAL` für Personen, die weder Studierende noch
  Mitarbeitende sind.
- Registrierung über das Formular setzt die Rolle **immer serverseitig** auf
  `EXTERNAL`. Eine vom Client gesendete Rolle wird ignoriert (vorher konnte man
  sich über die API direkt als `EMPLOYEE` registrieren).
- Registrierung mit `@technikum-wien.at`-Adressen (inkl. Subdomains) ist
  gesperrt (`400`). FH-Angehörige melden sich per LDAP an. Vorher konnte man
  eine fremde FH-Adresse lokal belegen, bevor sich die Person selbst per LDAP
  anmeldet.
- Migration `005`: erweitert den `CHECK` auf `role` und stellt alle
  bestehenden lokalen Konten auf `EXTERNAL` um. LDAP-Konten bleiben
  unverändert. Die Demo-Konten in `02_seed.sql` sind `EXTERNAL`.
- Externe sehen nur Nachrichten an „Alle“ ohne Fakultäts-Targeting. Eine
  eigene Zielgruppe „Externe“ gibt es bewusst nicht.
- Hinweis im Registrierformular: „Für Externe. FH-Angehörige melden sich
  direkt mit ihrer FH-Kennung an.“

**Rollen im Überblick**

| Weg | Rolle | Profildaten |
|---|---|---|
| LDAP-Login mit Kennung wie `if24b032` | `STUDENT` | Studium, Fakultät, Semester, Verband, Gruppe |
| LDAP-Login mit anderer Kennung | `EMPLOYEE` | ggf. Department, Funktion, Organisation (ungetestet) |
| Registrierung über das Formular | `EXTERNAL` | keine |

### Geänderte und neue Dateien

| Datei | Änderung |
|---|---|
| `frontend/src/views/LandingView.vue` | Profil nach dem Login laden |
| `frontend/src/components/AppHeader.vue` | deutsche Texte, Button „Neue Nachricht“ |
| `frontend/src/components/MessageList.vue` | deutsche Texte |
| `frontend/src/components/CreateMessageForm.vue` | Modal, bis zu 3 Themen, neue Überschrift |
| `frontend/src/views/HomeView.vue` | Modal, Versand mehrerer Themen |
| `frontend/src/views/SettingsView.vue` | Weiterleitung `/feed?compose=1` |
| `frontend/src/styles/AppHeader.css`, `CreateMessageForm.css` | Styles Modal und Themen-Chips |
| `backend/src/config/studyPrograms.json` | **neu** – Studiengangsliste |
| `backend/src/utils/studentIdParser.js` | Zuordnung aus JSON |
| `backend/src/services/messageService.js` | `addTagsToMessage()`, Limit, Zusammenfassung über `llmService` |
| `backend/src/repositories/messageRepository.js` | `addTags()`, `countTags()` |
| `backend/src/routes/messages.js` | `tagIds` oder `tagId` |
| `backend/src/services/llmService.js` | **neu** – LLM-Anbindung |
| `backend/swagger.js` | mehrere Themen, LLM-Beschreibung, `503` |
| `backend/package.json` | Paket `ollama` entfernt |
| `docker-compose.yml` | `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` statt `OLLAMA_MODEL` |
| `.env.example` | **neu** – Vorlage LLM-Konfiguration |
| `.gitignore` | `.env` im Projekt-Root ignoriert |
| `struktur.txt` | **neu** – Ordnerstruktur |
| `README.md` | Merge-Stand, Studiengänge, LLM-Konfiguration |
| `backend/tests/llmService.test.js` | **neu** – Tests LLM-Service |
| `backend/tests/messageService.test.js` | Tests mehrere Themen, Zusammenfassung |
| `backend/tests/studentIdParser.test.js` u. a. | Tests JSON-Zuordnung |
| **Ab 29.11.2026 (Org-Targeting, LDAP, Rollen)** | |
| `backend/src/config/studyPrograms.json` | Abschnitt `faculties` |
| `backend/src/utils/studentIdParser.js` | `faculty`, `getFacultyName()`, `isKnownFaculty()`, `listFaculties()` |
| `backend/src/utils/ldapGroups.js` | **neu** – Verband/Gruppe aus `memberOf` |
| `backend/src/services/ldapProfileService.js` | zusätzliche LDAP-Attribute (Positivliste) |
| `backend/src/services/userService.js` | Fakultät und LDAP-Attribute speichern, `verband`/`group`, Registrierung immer `EXTERNAL`, FH-Adressen gesperrt |
| `backend/src/services/authService.js`, `backend/src/middleware/auth.js` | `faculty` im JWT bzw. in `req.user` |
| `backend/src/repositories/userRepository.js` | Spalte `faculty`, `updateLdapAttributes()`, `ldap_attributes` lesen |
| `backend/src/repositories/messageRepository.js` | `target_faculties`, Sichtbarkeitsfilter `visibleTo()` |
| `backend/src/services/messageService.js` | Ziel-Fakultäten prüfen und durchreichen |
| `backend/src/routes/messages.js` | Fakultät aus dem JWT weitergeben |
| `backend/src/routes/faculties.js` | **neu** – `GET /faculties` |
| `backend/src/index.js` | Route `/faculties`, SSE filtert nach Fakultät |
| `backend/scripts/ldap-diagnose.js` | **neu** – LDAP-Diagnose (nicht committet) |
| `db/migrations/002_user_faculty.sql` | **neu** – `users.faculty` |
| `db/migrations/003_message_target_faculties.sql` | **neu** – `messages.target_faculties` |
| `db/migrations/004_user_ldap_attributes.sql` | **neu** – `users.ldap_attributes` |
| `db/migrations/005_role_external.sql` | **neu** – Rolle `EXTERNAL`, lokale Konten umgestellt |
| `db/init/01_schema.sql`, `db/init/02_seed.sql` | neue Spalten, `EXTERNAL`, Demo-Konten |
| `frontend/src/services/facultiesService.js` | **neu** – Fakultätsliste laden (gecacht) |
| `frontend/src/components/CreateMessageForm.vue`, `frontend/src/styles/CreateMessageForm.css` | Fakultäts-Chips |
| `frontend/src/components/MessageCard.vue`, `frontend/src/styles/MessageCard.css` | Fakultäts-Badge |
| `frontend/src/views/HomeView.vue` | sendet `targetFaculties` |
| `frontend/src/views/SettingsView.vue`, `frontend/src/styles/SettingsView.css` | neue Profilkarte, Rolle „Extern“ |
| `frontend/src/views/LandingView.vue` | Hinweis im Registrierformular |
| `backend/tests/facultyTargeting.test.js`, `ldapGroups.test.js`, `userService.register.test.js` | **neu** |
| `backend/tests/authService.ldapProfile.test.js`, `userService.loginProfile.test.js`, `userProfileApi.test.js` u. a. | neue Felder, neue Tests |
| `frontend/tests/userProfile.test.js` | Tests an neue Profilkarte angepasst |

### Tests und Qualitätssicherung

| Zeitpunkt | Ergebnis |
|---|---|
| Letzter Commit `db10ec4` (19.11.2026) | 11 Suites / 188 Tests bestanden (nachträglich ausgeführt) |
| Arbeitsstand inkl. LLM-Anbindung (23.11.2026) | **12 Suites / 203 Tests bestanden** |
| Frontend `node --test` (23.11.2026) | 9 Tests bestanden |
| Commit `111178c` (30.11.2026) | **15 Suites / 249 Tests bestanden** |
| Frontend `node --test` (30.11.2026) | **10 Tests bestanden** |
| Frontend Lint und Build (30.11.2026) | fehlerfrei (Hinweise nur zu Browserslist und Bundle-Größen) |

Neu gegenüber Sprint 3: Tests für mehrere Themen, JSON-Zuordnung,
`summarizeMessage` und `llmService` (Standardwerte, URL/Key/Modell,
Fehlerfälle, Key nie im Log).

Neu ab 29.11.2026: Tests für Fakultäts-Mapping und -Targeting (Validierung,
jede Abfrage filtert nach Fakultät), LDAP-Attribute (Positivliste, keine
Kartennummern), Verband/Gruppe (mit der echten Gruppenliste eines
BIF-Kontos), Registrierung als `EXTERNAL` und gesperrte FH-Adressen.
Bestehende Tests wurden nur um die neuen Felder ergänzt. Zwei Tests prüften
bewusst geändertes Verhalten und wurden angepasst: Registrierung ergab
`STUDENT` (jetzt `EXTERNAL`), leere Profilfelder zeigten „Nicht verfügbar“
(jetzt ausgeblendet).

Das Diagnose-Skript wurde erfolgreich gegen das FH-LDAP ausgeführt (eigenes
Studierendenkonto).

TODO: prüfen – Migrationen `002` bis `005` und die neuen Funktionen wurden
nicht gegen eine echte Datenbank bzw. im Browser getestet. Ein Login über die
App mit echtem LDAP ist weiterhin nicht dokumentiert.

### Offene Punkte / Einschränkungen

- Sprint läuft noch. **CIS-Anbindung und dauerhafte Org-Tags fehlen** –
  dafür muss geklärt werden, wie auf CIS-Daten zugegriffen werden kann (API,
  Export oder Mock-Daten) und welche Funktionen relevant sind.
- **Mitarbeiter-Attribute ungetestet.** `department`, `departmentNumber`,
  `title` und `o` sind Annahmen. Sobald ein Mitarbeiterkonto verfügbar ist,
  mit dem Diagnose-Skript prüfen.
- **Mitarbeitende haben keine Fakultät** und sehen daher keine Nachrichten
  mit Fakultäts-Targeting.
- **Rolle über das Kennungsformat.** `STUDENT`/`EMPLOYEE` wird weiterhin aus
  dem Muster der Kennung abgeleitet. Sicherer wäre eine Gruppe in `memberOf`
  (z. B. `TW_STD`), dafür fehlt die Mitarbeiter-Gruppe.
- **Semester weiterhin berechnet.** Das LDAP liefert das Semester auch
  (`BIF5`), es wird aber noch nicht verwendet.
- **Fakultäten unvollständig.** E-Codes, `HSA`, `LAY`, `LLY`, `LME`, `LPC` und
  `LPE` haben keine Fakultät. Konfigurierte Academy-Codes werden vom Parser
  erkannt; dieser akzeptiert auch `l`. Die frühere Aussage „nur b/m“ war falsch.
- **Autoren sehen eigene Nachrichten nicht,** wenn sie an eine andere Fakultät
  gerichtet sind (wie bisher bei Rollen).
- Nach den Migrationen ist ein **neuer Login** nötig, damit JWT und Profil
  Fakultät, Rolle und LDAP-Attribute enthalten.
- Das Frontend zeigt bei Fehlern der Zusammenfassung weiterhin nur
  „Zusammenfassung konnte nicht erstellt werden.“, nicht die genaue Meldung
  des Backends.
- Bei externen LLM-Anbietern verlassen die Nachrichtentexte den eigenen
  Server. Gratis-Kontingente können Eingaben zum Training verwenden.
- Zusammenfassungen werden nicht zwischengespeichert. Jeder Klick erzeugt
  eine neue Anfrage.
- Das Themen-Limit ist an zwei Stellen definiert (Backend und Frontend).
- Die Beispiele in Sprint 3 zeigen „Informatik“. Seit Sprint 4 liefert die
  API „Informatik/Computer Science“.
- Sprint-3-Punkt 6 („Mitarbeiterkennung undefiniert“) gilt weiter. Lokale
  Konten sind seit Sprint 4 aber nicht mehr `STUDENT`, sondern `EXTERNAL`.

---

## Sprint-4-Meeting-Ergänzungen (03.12.2026)

Diese Ergänzung umfasst ausschließlich Lehrgang-Klassifizierung, die Modellwahl
für bestehende Zusammenfassungen und getrennte OpenAI-/Claude-Keys.

### 1. Lehrgang-Zuordnung

- `backend/src/config/studyPrograms.json` enthält `coursePrograms` als explizite
  Positivliste der bereits als Academy-Lehrgänge zugeordneten Codes. Es werden
  keine zusätzlichen fachlichen Zuordnungen für sonstige L-/E-/H-Codes geraten.
- `studentIdParser` liefert `degree: "Lehrgang"` nur bei einem bekannten Code in
  dieser Liste und wenn kein Bachelor-/Master-Abschluss vorliegt. Beispiel:
  **synthetisch** `pw24l001` → `LPW` → Web-Development. `xy24l001`, `if24x032`,
  `EAM` und Kennungen wie `m.mustermann` werden nicht zu Lehrgängen.
- Speicherung beim ersten und weiteren LDAP-Login erfolgt über die bestehenden
  Profilspalten. Es ist keine zusätzliche DB-Migration erforderlich. Die technische
  Rolle bleibt `STUDENT`; bestehende `EMPLOYEE`-/lokale Konten werden nicht zu
  Lehrgängen umklassifiziert. `GET /users/me` erkennt auch bereits gespeicherte
  Studierendenkennungen, deren alter Abschluss noch `unbekannt` ist.
- Die Profilkarte zeigt **Lehrgang** (Name) und **Studienart: Lehrgang**.

### 2. Anbieter- und Modellauswahl

- Einstellungen → Message Agent: Anbieter wählen, verfügbare Modelle laden,
  Modell auswählen und **Auswahl speichern**. Im Browser werden ausschließlich
  `provider` und `model` gespeichert; die Präferenz gilt für diesen Browser.
- Neue JWT-geschützte Routen: `GET /api/v1/llm/providers` liefert öffentliche
  Anbieterinformationen und einen booleschen Konfigurationsstatus;
  `GET /api/v1/llm/models?provider=…` lädt den aktuellen Modellkatalog.
  Beide Routen sind auch ohne `/api/v1` erreichbar.
- Ollama verwendet `/v1/models` (installierte Modelle). OpenAI verwendet den
  Modellkatalog und filtert auf Textmodell-Familien ohne Audio/Bild/Embedding.
  Anthropic verwendet seinen paginierten Modellkatalog mit `x-api-key` und
  `anthropic-version`. Ein Fehler oder fehlender Key erzeugt keine erfundene Liste.
- `MessageCard` sendet die gespeicherte Auswahl an die bestehende
  `POST /messages/{id}/summarize`-Route, z.B.
  `{ "provider": "openai", "model": "gpt-4o-mini" }`. Sichtbarkeitsprüfung bleibt
  vorgeschaltet. Der bestehende `llmService` prüft die Auswahl gegen den
  Anbieter-Katalog und verwendet sie im Chat-Completions-Aufruf. Ohne Auswahl
  bleibt der Server-Standard aktiv. Es gibt keine zweite Zusammenfassungslogik.

### 3. Getrennte API-Keys und Demo

- `OPENAI_API_KEY` und `ANTHROPIC_API_KEY` werden getrennt auf dem **Server** gesetzt:
  Docker → ignorierte `.env` im Projekt-Root, lokales npm → `backend/.env`.
  Die Vorlage `.env.example` enthält ausschließlich leere Key-Felder.
- Kein Key und keine maskierte Key-Zeichenfolge wird zurückgegeben oder im Browser
  gespeichert. Logs/Fehler enthalten keine Provider-Fehlertexte oder Credentials.
  `backend/.dockerignore` verhindert, dass `.env` in das Backend-Image kopiert wird.
- OpenAI und Claude verwenden weiterhin denselben OpenAI-kompatiblen
  Chat-Completions-Code. Ollama bleibt ohne Cloud-Key verfügbar. Die bisherige
  `LLM_BASE_URL`-/`LLM_API_KEY`-Konfiguration bleibt als generischer Anbieter erhalten.
- Vor der Demonstration: Ollama starten, `llama3.2:3b` und für einen sichtbaren
  Modellwechsel `llama3.2:1b` installieren; echte OpenAI-/Claude-Keys konfigurieren;
  `docker compose up -d --build backend frontend` ausführen. In den Einstellungen
  Anbieter und Modell speichern, anschließend eine neue Zusammenfassung erzeugen.
  Für die Profilvorführung ein echtes Lehrgangskonto mit bestätigtem Code bereithalten.

### Verifikation dieser Ergänzung

- Backend: **16 Suites / 287 Tests bestanden** (`npm test -- --runInBand`).
- Frontend: **15 Tests bestanden** (`npm test`), inklusive gespeicherter Auswahl
  bis zum echten `MessageCard`-Request und Schutz gegen verspätete Modellantworten.
- `npm run lint -- --no-fix` erfolgreich; `npm run build` erfolgreich. Hinweise
  betreffen veraltete Browserslist-Daten und bestehende Asset-/Bundle-Größen.
- `docker compose config --quiet` erfolgreich (bestehender Hinweis zu `version`).
- Neue Backend-Tests decken Auswahl → Summary-Route → Provider, getrennte Keys,
  Modellvalidierung, Authentifizierung und Credential-Redaktion mit Mocks ab.
- **Nicht live verifiziert:** OpenAI/Claude mit echten Keys sowie echtes
  Lehrgangs-LDAP-Login. Der lokale Ollama-Livecheck konnte den Dienst auf
  `localhost:11434` nicht erreichen; für die Demo muss Ollama laufen.

---

## Ergänzung – Groq als KI-Anbieter (03.12.2026)

- **Einstellungen → Message Agent** bietet zusätzlich **Groq** an. Anbieter wählen,
  Modelle laden, ein Modell auswählen und **Auswahl speichern**. Die bestehende
  Browser-Präferenz speichert ausschließlich `{ provider: "groq", model: "…" }`
  und wird beim erneuten Öffnen der Einstellungen wiederhergestellt.
- Die Integration erweitert `backend/src/services/llmService.js`. Sie verwendet
  die feste Basisadresse **`https://api.groq.com/openai/v1`** und den gemeinsamen
  OpenAI-kompatiblen Chat-Completions-Code.
- `GET /api/v1/llm/models?provider=groq` lädt dynamisch `GET /models` bei Groq mit
  serverseitiger Bearer-Authentifizierung. Inaktive Modelle sowie bekannte Audio-,
  TTS- und Moderationsmodelle werden für Zusammenfassungen ausgefiltert. Es gibt
  keine fest hinterlegte Auswahlliste. Fehlt das bevorzugte Standardmodell, wird
  ein verfügbares Modell vorgeschlagen; ein leerer Katalog bleibt leer.
- `MessageCard` übermittelt die gespeicherte Auswahl an die bestehende Summary-Route.
  Nach Sichtbarkeitsprüfung und Validierung gegen den aktuellen Groq-Katalog setzt
  der Service genau dieses Modell im `POST /chat/completions`-Request ein.
- **`GROQ_API_KEY`** wird ausschließlich auf dem Server gesetzt: mit Docker in der
  ignorierten Root-`.env`, bei lokalem npm in `backend/.env` bzw. der Server-Umgebung.
  `docker-compose.yml` reicht den Key nur an das Backend weiter. Die Anbieter-API
  liefert zum Key lediglich `configured: true/false`; Modellantworten enthalten nur ID und
  Anzeigename. Provider-Fehlerdetails, Request-Header und Keys werden weder an den
  Browser zurückgegeben noch protokolliert. Ein fehlender Groq-Key führt zu `503`,
  auch wenn Keys anderer Anbieter gesetzt sind.
- Optional: `GROQ_MODEL` setzt das bevorzugte Standardmodell (Vorgabe
  `llama-3.3-70b-versatile`); `LLM_PROVIDER=groq` macht Groq zum Server-Standard für
  Anfragen ohne Browser-Auswahl. Eine gespeicherte Modellauswahl hat Vorrang.
  Nach Änderungen der Docker-Umgebung: `docker compose up -d backend`.

### Verifikation der Groq-Erweiterung

- Backend: **16 Suites / 305 Tests bestanden** (`npm test -- --runInBand`).
- Frontend: **17 Tests bestanden** (`npm test`). Der Groq-Test prüft Anbieterwechsel,
  dynamisches Laden, Speichern, Wiederherstellen und die Auswahl im `MessageCard`-Request.
- Service-/API-Tests prüfen die feste Groq-Adresse, den eigenen Server-Key, das
  tatsächlich verwendete Modell, Katalogfilter und Modellvalidierung sowie fehlende
  Keys und Fehlerantworten ohne Credentials. Cloud-Aufrufe sind gemockt; Groq wurde
  nicht mit einem echten API-Key live aufgerufen.
- `npm run lint -- --no-fix`, `npm run build` und `docker compose config --quiet`
  erfolgreich. Bestehende Hinweise: Browserslist-Daten, Asset-/Bundle-Größen und
  das veraltete Compose-`version`-Feld.

---

## Sprint-4-Abschlussprüfung (16.12.2026)

- Integrationsbasis ist `origin/main`; Sprint 4 enthält dessen vollständigen Stand
  einschließlich Mehrfach-Tags sowie die integrierten Sprint-1–3-Funktionen.
- Backend: **16 Suites / 308 Tests bestanden**; Frontend: **17 Tests bestanden**.
- Frontend-Lint (`--no-fix`), Produktionsbuild, `docker compose config --quiet`
  und `git diff --check` erfolgreich. Bestehende Build-/Compose-Hinweise wie oben.
- Migrationen `001`–`005` sind vorhanden; Fakultäten, Ziel-Fakultäten,
  LDAP-Attribute und EXTERNAL entsprechen auch dem Schema für Neuinstallationen.
  Die Lehrgangsergänzung verwendet vorhandene Profilspalten.
- LLM-Credentials stammen ausschließlich aus der Server-Umgebung bzw. ignorierten
  lokalen `.env`-Dateien. Die eingecheckte Vorlage enthält leere API-Key-Werte.
- LDAP- und Cloud-Provider-Aufrufe werden in den automatisierten Tests gemockt.

---

## Anhang

### Tests und Build ausführen

```bash
# Backend-Tests (Jest, ohne DB/LDAP/Netz)
cd backend && npm test

# Frontend-Tests
cd frontend && npm test

# Frontend Lint und Build
cd frontend && npm run lint && npm run build
```

### Migration auf eine bestehende Datenbank anwenden

Alle Migrationen können mehrfach ausgeführt werden. Sie werden **der Reihe
nach** angewendet:

| Migration | Inhalt |
|---|---|
| `001_user_profile_fields.sql` | Profilfelder (Sprint 3) |
| `002_user_faculty.sql` | `users.faculty` |
| `003_message_target_faculties.sql` | `messages.target_faculties` |
| `004_user_ldap_attributes.sql` | `users.ldap_attributes` |
| `005_role_external.sql` | Rolle `EXTERNAL`, **stellt lokale Konten um** |

Beispiel für eine Migration aus dem Projekt-Root:

```powershell
# PowerShell
Get-Content -Raw db/migrations/001_user_profile_fields.sql |
  docker exec -i newscenter-db psql -U newscenter -d newscenter -v ON_ERROR_STOP=1
```

```bash
# bash / zsh
docker exec -i newscenter-db psql -U newscenter -d newscenter -v ON_ERROR_STOP=1 \
  < db/migrations/001_user_profile_fields.sql

# alle Migrationen der Reihe nach
for f in db/migrations/*.sql; do
  docker exec -i newscenter-db psql -U newscenter -d newscenter -v ON_ERROR_STOP=1 < "$f"
done
```

Danach neu einloggen, damit das JWT die neuen Felder enthält.

Die bisherige Doku nennt alternativ Adminer (`http://localhost:8080`).
`docker-compose.yml` enthält aber keinen Adminer-Dienst. TODO: prüfen.

### Konfiguration (.env-Variablen)

Mit Docker setzt `docker-compose.yml` die Werte für den Backend-Container. Die
LLM-Werte kommen aus einer `.env` im Projekt-Root (Vorlage `.env.example`).
Ohne Docker gilt `backend/.env`. Beide `.env`-Dateien sind git-ignoriert,
Zugangsdaten und API-Keys werden nie committet.

| Variable | Bedeutung | Standard / Beispiel |
|---|---|---|
| `PORT` | Port des Backends | `3000` |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | PostgreSQL-Verbindung | Docker: `db`, `5432` |
| `JWT_SECRET` | Schlüssel für JWT (Pflicht) | – |
| `JWT_EXPIRES_IN` | Laufzeit des JWT | `2h` |
| `BCRYPT_SALT_ROUNDS` | Kostenfaktor Passwort-Hash | `10` |
| `LDAP_URL` | LDAP-Server (StartTLS) | `ldap://ldap.technikum-wien.at` |
| `LDAP_BASE_DN` | Basis-DN für den Bind | `ou=people,dc=technikum-wien,dc=at` |
| `ALLOWED_ORIGIN` | erlaubte CORS-Origins, kommasepariert | `*`, Docker: `http://localhost:8081` |
| `LLM_BASE_URL` | Adresse der OpenAI-kompatiblen LLM-API | lokales Ollama (`…:11434/v1`) |
| `LLM_API_KEY` | API-Key des Anbieters (leer bei lokalem Ollama) | leer |
| `LLM_MODEL` | Modellname | `llama3.2:3b` |
| `LLM_TIMEOUT_MS` | Timeout der LLM-Anfrage | `60000` |
| `LLM_PROVIDER` | Optionaler Server-Standardanbieter | leer (bisherige Konfiguration), `ollama`, `openai`, `anthropic`, `groq`, `configured` |
| `OLLAMA_BASE_URL` | Ollama-Endpunkt bei expliziter Anbieterwahl | Docker: `http://host.docker.internal:11434/v1` |
| `OPENAI_API_KEY` | Separater OpenAI-Key, ausschließlich serverseitig | leer |
| `ANTHROPIC_API_KEY` | Separater Claude-Key, ausschließlich serverseitig | leer |
| `GROQ_API_KEY` | Separater Groq-Key, ausschließlich serverseitig | leer |
| `OPENAI_MODEL`, `ANTHROPIC_MODEL` | Bevorzugte Standardmodelle | `gpt-4o-mini`, `claude-haiku-4-5` |
| `GROQ_MODEL` | Bevorzugtes Groq-Standardmodell | `llama-3.3-70b-versatile` |
| `VUE_APP_API_URL` | Backend-Adresse für das Frontend | `http://localhost:3000` |

Nach einer Änderung der `.env` mit Docker: `docker compose up -d backend`
(ein `restart` übernimmt neue Werte nicht).
