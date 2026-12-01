# Lukas im Advent

Lukas 1–24, jeden Tag ein Kapitel vom 1. bis 24. Dezember 2026. Deutsche Oberfläche mit HFA 2015, eigenen Benutzerkonten, Likes und Kommentaren pro Vers, persönlichem Lesefortschritt und Community-Statistik.

## Deployment auf Vercel

Die Vercel-Konfiguration steht in `vercel.json`. Das Frontend wird nach `dist/public` gebaut. Anfragen unter `/api/` werden von einer Node.js-Function mit eigenem E-Mail/Passwort-Login verarbeitet. Konten, Sitzungen und Community-Daten liegen dauerhaft in Neon Postgres.

1. Das GitHub-Repository in Vercel importieren.
2. Eine Neon-Datenbank aus dem Vercel Marketplace mit dem Projekt verbinden. Für dieses Projekt ist `bibelchallenge-db` im Free-Tarif mit Region Frankfurt eingerichtet. Die Integration setzt `DATABASE_URL` serverseitig.
3. Vercel verwendet `npm run build:vercel` und das Ausgabeverzeichnis `dist/public` aus der Konfiguration. Datenbankmigrationen laufen dabei automatisch, transaktional und mit einer Sperre gegen parallele Builds.
4. Änderungen auf `main` lösen das Production-Deployment aus.

Für ein weiteres Vercel-Projekt eine eigene Datenbank verbinden. Vorschau-Umgebungen sollten einen eigenen Datenbankzweig verwenden, bevor sie unabhängig von der Production-Site weiterentwickelt werden. Ein lokaler Build kann mit `npm run build` ohne Datenbankverbindung ausgeführt werden.

Für einen gezielten Datenbanktest werden ausschließlich neu erzeugte Testkonten verwendet und anschließend wieder entfernt.

```sh
RUN_POSTGRES_TESTS=1 node --env-file=.env.local --test tests/postgres.test.mjs
```

## Start mit Node.js

Voraussetzung ist Node.js 24 mit npm. Der eigene Node.js-Server nutzt SQLite. Die Vercel-Variante nutzt den Neon-Treiber aus den Projektabhängigkeiten.

```sh
npm ci
npm start
```

Die Website läuft unter `http://localhost:3000`. Beim Start werden die Website-Dateien gebaut und ausstehende Datenbankmigrationen angewendet. Die Datenbank liegt standardmäßig unter `data/lukas.sqlite`.

Für einen öffentlich erreichbaren Server die eigene Adresse setzen und HTTPS über den Reverse Proxy bereitstellen.

```sh
APP_ORIGIN=https://jugend.example.org npm start
```

Der Reverse Proxy leitet an `127.0.0.1:3000` weiter. Ein Beispiel für Caddy folgt.

```caddyfile
jugend.example.org {
    reverse_proxy 127.0.0.1:3000
}
```

`APP_ORIGIN` muss genau der im Browser verwendeten Adresse entsprechen. Darüber werden Herkunftsprüfungen und das Secure-Attribut der Sitzungscookies gesteuert. Der Server verwendet die konfigurierte Adresse und vertraut Host- oder Identitätsheadern aus Anfragen nicht als Benutzeranmeldung.

## Start mit Docker Compose

```sh
APP_ORIGIN=https://jugend.example.org docker compose up -d --build
```

Der Container ist auf dem Host unter `127.0.0.1:3000` erreichbar. Den Reverse Proxy wie oben konfigurieren. Die Daten liegen dauerhaft im Docker-Volume `lukas-data`. Für einen lokalen Test funktioniert `docker compose up --build` mit `http://localhost:3000`.

## Benutzerkonten

Die Website ist ab der Startseite serverseitig durch den Login geschützt. Ohne gültige Sitzung wird die Anmeldeseite angezeigt. Die Kapiteldatei und das Hauptskript sind ebenfalls geschützt. Nur die Anmeldung, Registrierung und zugehörigen Stil- und Skriptdateien sind öffentlich erreichbar. Angemeldete Mitglieder finden den WhatsApp-Gruppenlink in der Seitenleiste.

Im Menü auf **Anmelden** und dann **Neues Konto erstellen** klicken. Erforderlich sind Anzeigename, E-Mail-Adresse und ein Passwort mit 12 bis 256 Zeichen. Die Registrierung meldet den Nutzer direkt an. Mit **Angemeldet bleiben** wird die Anmeldung für 30 Tage auf diesem Gerät gespeichert. Ohne Häkchen wird ein Sitzungscookie gesetzt, dessen serverseitige Sitzung spätestens nach zwölf Stunden abläuft. **Abmelden** im Profil widerruft die Sitzung auf dem Server.

Anzeigename, Lesefortschritt, Likes und Kommentare sind für angemeldete Nutzer sichtbar. E-Mail-Adressen und Passwortdaten werden in diesen Ansichten nicht ausgegeben. Passwörter werden mit scrypt, zufälligem Salt und konstanten Kosten gehasht. Die Datenbank speichert bei Sitzungen ausschließlich den Hash des zufälligen Sitzungstokens. Anmeldeversuche werden begrenzt.

Die Registrierung steht Besuchern mit der Website-Adresse offen. Der Server speichert die E-Mail-Adresse als Login-Kennung. E-Mail-Verifikation und ein „Passwort vergessen“-Versand sind nicht eingerichtet.

## Konfiguration

| Variable | Standardwert | Verwendung |
| --- | --- | --- |
| `APP_ORIGIN` | `http://localhost:3000` | Vollständige Website-Adresse, einschließlich Port falls erforderlich |
| `PORT` | `3000` | Server-Port |
| `HOST` | `127.0.0.1` | Bind-Adresse, im Docker-Image `0.0.0.0` |
| `DATA_DIR` | `./data` | Verzeichnis für die dauerhafte SQLite-Datenbank |

Für den Node.js-Betrieb die Variablen im Service-Manager setzen, etwa systemd. Die Anwendung unter einem eigenen Benutzer ausführen, der Schreibrechte auf `DATA_DIR` hat.

## Datensicherung und Updates

Vor einem Update den Prozess stoppen und das gesamte Datenverzeichnis sichern. Bei Docker umfasst die Sicherung das Volume `lukas-data`. Es enthält gegebenenfalls auch SQLite-WAL-Dateien, die zur Sicherung dazugehören. Das Datenverzeichnis bleibt bei Updates erhalten. Danach den neuen Quellstand bauen und den Server starten. Migrationen werden transaktional angewendet und bereits angewendete Dateien auf unveränderte Prüfsummen kontrolliert.

Für Docker kann das Datenverzeichnis nach dem Stoppen kopiert werden.

```sh
docker compose stop
docker compose cp lukas:/data ./lukas-backup
docker compose start
```

Das Paket startet mit einer neuen Datenbank. Bereits auf der früheren Sites-Version vorhandene Daten werden nicht automatisch heruntergeladen oder übertragen. Die Quelldateien zur bisherigen Veröffentlichung bleiben im Arbeitsordner erhalten. Das Selbsthosting-Paket benötigt deren Hosting-Konfiguration nicht.

## Prüfung

```sh
npm run build
npm test
```

Die Tests prüfen die echte HTTP-Schnittstelle mit einer eigenen temporären SQLite-Datenbank. Sie decken Registrierung, Login, Cookies, Abmeldung, Zugriffsschutz, profilgebundene Änderungen, doppelte Speicheranfragen und den Erhalt der Daten nach einem Serverneustart ab.

## Bibeltext

Hoffnung für alle® — revidierte Fassung 2015, © 1983, 1996, 2002, 2015 by Biblica, Inc. Übersetzt und herausgegeben durch Fontis – Brunnen Basel. EPUB-ISBN 978-3-03848-363-2. Die enthaltenen Kapitel wurden aus den vom Nutzer bereitgestellten HFA-Kapiteldateien des Bibelprojekts übernommen. Kapitel und Fußnoten stehen in `web/chapters.json`.

## Technische Quellen

Die Umsetzung verwendet die eingebauten Node.js-Schnittstellen für [scrypt](https://nodejs.org/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback) und [SQLite](https://nodejs.org/api/sqlite.html).
