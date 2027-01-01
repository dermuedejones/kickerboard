# Kickerboard · Änderungsprotokoll

Die neuesten Änderungen stehen oben. Die erste Veröffentlichung fasst die Funktionen und Korrekturen aus der Zeit vor den nummerierten Versionen zusammen.

## v1.9.9 · 01.01.2027 · Eine Spieladresse für Heimnetz und WireGuard

### Links und QR-Codes

- Mit Pi2help ab 1.12 verwenden Spiellinks, Spielerzugänge, Admin-QR-Codes und persönliche Admin-Einladungen die gemeinsame Adresse für LAN und VPN. Im Adressmenü heißt die Auswahl „LAN + VPN“. Voraussetzung sind LAN-DNS und die passende Nginx-Route auf Port 80.
- Wenn Pi2help für den gemeinsamen Namen HTTPS anbietet, kannst du es auf Geräten mit vertrauenswürdigem Pi-Zertifikat auswählen. Über HTTPS geöffnete Links bleiben standardmäßig bei HTTPS. Die Anmeldungen über HTTP und HTTPS bleiben getrennt.
- Die direkte Adresse über die WireGuard-IP bleibt als Ausweichmöglichkeit verfügbar. Die gewählten Adressen ändern keine Anmeldung oder Freigabe.

### Raspberry Pi und SSH

- Nach dem Portwechsel mit Pi2help prüft kb den Spielserver auf Port 3001. So funktioniert kb admin-url --network auch dann, wenn Nginx Port 80 übernommen hat.
- Mit kb urls kannst du die Adressen vorab prüfen. kb admin-url --network shared fordert die gemeinsame HTTP-Adresse an, kb admin-url --network https die HTTPS-Adresse. Die Fernsteuerung kb-remote.mjs unterstützt dieselben Optionen.

## v1.9.8 · 01.01.2027 · Spiel und Spielerzugang im Heimnetz und über WireGuard teilen

### Links und QR-Codes

- Unter Weitere Optionen → Spiel teilen kannst du eine Spielansicht als Link oder QR-Code weitergeben. Der Link enthält keine Anmeldung.
- Mit Pi2help ab Version 1.10 lassen sich Heimnetz, WireGuard-Name und WireGuard-IP auswählen. Die Auswahl aktualisiert den Link, den QR-Code und die gespeicherte Grafik.
- Auch persönliche Spielerzugänge unterstützen die Adressauswahl. Der Zugang und seine Gültigkeitsdauer bleiben beim Wechsel erhalten.
- Die Hauptleitung kann für ihren eigenen Admin-QR-Code und persönliche Admin-Einladungen eine WireGuard-Adresse wählen. Die Anmeldung bei Kickerboard bleibt erforderlich.

## v1.9.7 · 30.12.2026 · Admin-QR-Code und Fernsteuerung per SSH

### Hauptleitung

- Der Admin-QR-Code erscheint direkt in den Einstellungen ohne erneutes Einfügen des geheimen Links. Die Liste der Netzwerkadressen bleibt auch beim Aufruf über die Hauptadresse sichtbar.
- Der neue Code lässt sich mehrfach verwenden und separat widerrufen. Der Widerruf sperrt alle Kopien und meldet die über diesen Code angemeldeten Geräte ab. Der ursprüngliche Admin-Link und ältere Ausdrucke mit diesem Link bleiben gültig.

### Raspberry Pi und Debian

- Das neue Menü in kb-remote.mjs steuert Kickerboard vom PC über SSH. Du kannst Status, Adressen und Protokolle abrufen, den Dienst neu starten oder den Kurzbefehl kb auf dem Pi einrichten.
- Mit scripts/init-kb.sh richtest du den Befehl kb einmalig für dein Benutzerkonto ein. Er funktioniert aus jedem Ordner und folgt beim Aktualisieren der aktiven Version.
- Der Kurzbefehl behält den vollständigen Pfad zur aktuellen Node-Version auch nach dem Ende der fnm-Sitzung. Vorschau und Deinstallation sind enthalten. Das Skript gibt es auch einzeln auf GitHub.
- Mit kb admin-url zeigt der Server den ursprünglichen Admin-Link im privaten Terminal an.

## v1.9.6 · 30.12.2026 · Tischkamera im Heimnetz

### Raspberry Pi und Server-PC

- Die Hauptleitung kann eine am Server angeschlossene Kamera direkt im Heimnetz über kickerboard.local, die Hauptadresse oder die private IPv4-Adresse des Servers suchen und steuern. Die Vorschau bleibt bis zur Freigabe privat.
- Wenn der Browser über HTTP keine eigene Kamera anbietet, öffnet die Tischkamera für die Hauptleitung die Quelle Server-PC. Die Übertragung läuft nach dem Schließen des Tabs weiter.
- Die Mikrofonsteuerung am Server bleibt auf localhost beschränkt. Die Anleitung erklärt die Einrichtung und die Geräterechte auf dem Raspberry Pi.

## v1.9.5 · 30.12.2026 · Hauptadresse, Port 80 und Kommandozeile

### Zugangslinks und QR-Codes

- Die Hauptleitung kann unter Einstellungen → Hauptadresse einen Hostnamen für neue Links und QR-Codes festlegen. Eine Vorschau zeigt die vollständige Adresse. Die App prüft bei HTTPS, ob das Zertifikat zum Namen passt.
- Beim Start erscheinen die Netzwerkadressen mit dem gewählten Namen. Die Standardports 80 für HTTP und 443 für HTTPS entfallen in den Links.

### Raspberry Pi und Debian

- Der systemd-Installer unterstützt mit --port 80 einen Aufruf ohne Portangabe. Kickerboard läuft weiter unter dem normalen Benutzerkonto. Bestehende Dienste lassen sich mit dem neuen Installer aktualisieren.
- Der Avahi-Helfer verwendet den laufenden Dienst und prüft vor der Installation, ob die Namensabfrage auch aus einem temporären Dienst funktioniert. Bei D-Bus-Problemen lässt sich ein festes Benutzerkonto wählen.
- Die Kommandozeile scripts/kickerboard.mjs zeigt Dienststatus, Erreichbarkeit, Datenbankzustand und Adressen. Der geheime Admin-Link erscheint nur auf ausdrückliche Anforderung im privaten Terminal.

## v1.9.4 · 30.12.2026 · Eigener WLAN-Name mit Avahi

### Raspberry Pi und Debian

- Mit scripts/setup-avahi.sh erhält Kickerboard einen eigenen Namen wie kickerboard.local im Heimnetz. Der bestehende Gerätename bleibt erhalten. Der Zusatzdienst folgt der IPv4-Adresse des ausgewählten Netzwerkadapters auch nach einem Wechsel der WLAN-Adresse.
- Das Skript bietet eine Vorschau, eine Prüfung der Namensauflösung und eine Deinstallation. Die Anleitung erklärt die Verwendung mit HTTPS und QR-Codes.
- Beide Linux-Skripte gibt es auch einzeln auf der GitHub-Seite der Version. Die Anleitung zeigt, wo sie nach einem In-App-Update liegen.

## v1.9.3 · 30.12.2026 · Autostart auf Raspberry Pi und Debian

### Installation

- Mit scripts/install-systemd.sh startet Kickerboard beim Hochfahren als systemd-Dienst unter einem normalen Benutzerkonto. Der Dienst verwendet die gewählte Node-Version auch bei einer Installation mit fnm.
- Der Installer zeigt auf Wunsch zuerst die Konfiguration. Der geheime Admin-Link lässt sich separat im Terminal abrufen. Beim Entfernen des Dienstes bleiben App, Einstellungen, Turnierdaten und Sicherungen erhalten.
- Die Anleitung erklärt den Betrieb ohne Bildschirm und die Einrichtung von HTTPS mit einem lokalen Gerätenamen oder einem eigenen Zertifikat.

## v1.9.2 · 29.12.2026 · Sendelautstärke der Tischkamera

### Liveübertragung

- Die sendende Turnierleitung kann das Mikrofon im Browser und am Server-PC während der Übertragung von 0 bis 400 % regeln. Die Änderung gilt für alle Zuhörer in der Tischkamera und im Dashboard.
- Eine Pegelanzeige macht laute Spitzen sichtbar. Kickerboard begrenzt sie beim Verstärken. Ein Klick setzt den Regler auf 100 % zurück.
- Der Wert bleibt bei einer Mikrofonpause erhalten. Jede neue Kameraübertragung beginnt mit ausgeschaltetem Mikrofon und 100 % Sendelautstärke.

## v1.9.1 · 29.12.2026 · Telegram per QR-Code verbinden

### Telegram

- Spieler, Hauptleitung und Gruppen können einen QR-Code scannen oder den Bot auf demselben Gerät öffnen. Der bisherige Verbindungscode bleibt verfügbar.
- Die Verbindung wird erst nach Bestätigung in Kickerboard aktiv. Eine sechsstellige Prüfnummer hilft, das richtige Konto oder die richtige Gruppe zu erkennen. Für Gruppen prüft der Bot die Adminrechte auch beim Bestätigen.
- Die Befehle für Anmeldung und Planung bieten der Hauptleitung die passende Aktion als Schaltfläche an. Im Ordner scripts/telegram liegen Vorlagen für das Telegram-Menü.

## v1.9.0 · 29.12.2026 · Telegram-Bot und Update-Hinweis

### Telegram

- Die Hauptleitung kann einen eigenen Telegram-Bot aktivieren. Gruppen lassen sich jeweils mit einem Turnier verbinden und können den Live-Stand, den Spielplan, die Tabelle und die letzten Ergebnisse abrufen.
- Im privaten Chat können Spieler einem Turnier beitreten, pausieren, ihre Statistik ansehen und sich zum Spiel rufen lassen. Berechtigte können das Ergebnis der aktuellen Partie nach einer Vorschau bestätigen.
- Die Hauptleitung kann im privaten Chat die Anmeldung und die laufende Spielplanung steuern. Einmalcodes verbinden die Chats. Private Zugänge enden mit der jeweiligen Sitzung.

### Updates

- Ein roter Punkt am Zahnrad zeigt der Hauptleitung eine neue Version auf GitHub an. Bei sichtbarer App wird höchstens alle sechs Stunden automatisch geprüft.
- Die automatische Suche lässt sich unter Kickerboard-Updates abschalten. Die manuelle Suche bleibt verfügbar. Für die Installation ist weiterhin eine Bestätigung nötig.

## v1.8.1 · 29.12.2026 · Mikrofon für die Tischkamera

### Liveübertragung

- Die Turnierleitung kann bei laufendem Kamerabild ein Mikrofon am Server-PC oder im Browser zuschalten und separat ausschalten. Jede Übertragung startet ohne Ton.
- Zuschauer können in der Tischkamera und am Live-Symbol im Dashboard selbst entscheiden, ob sie mithören. Die Toneffekte des Dashboards bleiben unabhängig davon einstellbar.
- Am Server-PC läuft die Übertragung auch mit geschlossenem Browser weiter. Ein getrenntes Mikrofon unterbricht das Kamerabild nicht. Kickerboard speichert keine Aufzeichnung.

## v1.8.0 · 29.12.2026 · Spielerrechte und Vorlagen

### Rechteverwaltung

- Unter Spieler kann die Turnierleitung Profile suchen, nach Zusatzrechten filtern und Berechtigungen mit fünf Vorlagen oder einzeln vergeben. Die Vorlage Standard entfernt alle Zusatzrechte.
- Druck und PDF lassen sich für das eigene Zertifikat, alle Zertifikate, Spielergebnisse, Ranglisten und Turnierbögen getrennt freigeben.
- Wer bei einem Turnier mitspielt, kann dort je nach Freigabe fremde Spiele live zählen und Ergebnisse eintragen, Spiele einschieben oder Pausen beenden.
- Zusatzrechte bleiben beim Spielerprofil. Unter Mein Profil siehst du deine Freigaben. Bei gleichzeitig geänderten Rechten schützt eine Warnung vor dem Überschreiben.

## v1.7.0 · 29.12.2026 · Druckvorschau und PDF

### Dokumente für die Turnierleitung

- Spielerzertifikate enthalten das aktuelle Datum, Profilbild, Namen, Statistik und einen von 50 Kicker-Sprüchen. In der Vorschau lassen sich Spruch und Turnier wechseln.
- Gespeicherte Spielergebnisse, gefilterte Ranglisten und Turnierbögen lassen sich als A4-Dokumente drucken oder direkt als PDF herunterladen.
- Der Turnierbogen kann Tabellen und freie Ergebnisfelder für offene Spiele enthalten. Die Vorschau zeigt alle Seiten mit Zoom und Blätterfunktion.

## v1.6.3 · 26.12.2026 · Offene Spiele löschen

### Spielplan

- Die Turnierleitung und alle Teilnehmer können offene und verschobene Spiele über den Papierkorb löschen. Das gilt auch für Partien anderer Spieler. Vor dem Löschen zeigt eine Bestätigung beide Seiten.
- Playoff-Spiele, Partien mit Live-Toren und gespeicherte Ergebnisse sind geschützt. Gelöschte Gruppenspiele zählen weder als Sieg noch als Niederlage.
- Die laufende Automatik füllt freie Plätze am Ende der Warteschlange auf. Ist die Planung pausiert, wartet sie auf das Fortsetzen.

## v1.6.2 · 26.12.2026 · Pausen und Zusatzspiele

### Spielplan

- Die Turnierleitung kann pausierende Spieler direkt oben im Spielplan wieder aktivieren. Verschobene Spiele kehren zurück, sobald alle Beteiligten aktiv sind.
- Über „Spieler dürfen Spiele einschieben“ kann die Turnierleitung die Funktion für alle Teilnehmer eines Turniers freigeben. Die Option ist beim Erstellen und in der Spielplanung verfügbar und standardmäßig aus.
- „Spiel einschieben“ steht für alle Berechtigten auf Handy und PC am Anfang des Spielplans. Gäste erhalten keinen Zugriff. Die Rechte für die Ergebniseingabe bleiben unverändert.

## v1.6.1 · 26.12.2026 · Spiele spontan einschieben

### Spielplan

- Die Turnierleitung kann in jeder Turnierart über „Spiel einschieben“ ein Einzel, ein Einzel gegen ein Doppel oder zwei Doppel frei zusammenstellen.
- Das Zusatzspiel kommt als Nächstes an die Reihe. Läuft bereits der Torzähler, bleibt die aktuelle Partie zuerst am Tisch. Alle geplanten Begegnungen behalten ihre Reihenfolge.
- Unter „Alle Spiele“ lassen sich Zusatzspiele separat anzeigen. Ihre Ergebnisse zählen für die persönlichen Ranglisten und Statistiken. Gruppentabellen, Playoffs, Titelverteidigung und das automatische Spiellimit bleiben unverändert.

## v1.6.0 · 26.12.2026 · Begegnungspunkte

### Neue Wertung

- Für ein Turnier und für die ewigen Ranglisten lassen sich Begegnungspunkte getrennt auswählen. Bisherige Einstellungen bleiben erhalten.
- Alle Spiele derselben Paarung ergeben zusammen eine Begegnung, auch bei Seitenwechsel und vertauschten Doppelpartnern. Jeder Spieler startet mit dem Grundwert und allen Begegnungsboni. Anschließend wechseln je nach Ergebnis Punkte von den Verlierern zu den Siegern.
- Startpunkte, Bonus, Durchläufe und die fünf Prozentsätze für Einzel und Doppel lassen sich anpassen. Eine Vorschau zeigt die Auswirkung der Einstellungen.

### Begegnungen und Spielvorschau

- Unter Ranglisten zeigt der neue Tab Begegnungen den Stand, die Torsumme und die einzelnen Ergebnisse. Du kannst nach Spielern suchen und nach Turnier, Zeitraum und Spielform filtern.
- Offene Spiele zeigen die bisherige Bilanz der beiden Seiten über alle Turniere hinweg. Nach einer Korrektur oder Löschung aktualisieren sich Bilanz und Tabellen automatisch.

## v1.5.2 · 25.12.2026 · Zurück zum aktiven Turnier

### Navigation

- Von Spieler und Ranglisten führt Turniere direkt zum zuletzt geöffneten Turnier zurück. Ein weiterer Tipp auf Turniere öffnet die vollständige Liste.
- Jeder Browser-Tab merkt sich seine Auswahl auch beim Neuladen. Filter in den Ranglisten ändern das aktive Turnier nicht.
- Wenn das ausgewählte Turnier gelöscht wurde, öffnet sich die Turnierliste.

## v1.5.1 · 25.12.2026 · Mobile Navigation und Admin-QR-Codes

### Neu

- Die Hauptleitung kann in den Einstellungen einen QR-Code für den eigenen Admin-Zugang anzeigen und als PNG speichern. Auf dem Server-PC lässt sich die passende Netzwerkadresse auswählen.
- Persönliche Admin-Einladungen lassen sich im Spielerprofil als QR-Code anzeigen. Sie funktionieren einmal innerhalb von 15 Minuten und nur im passenden Profil.

### Auf dem Handy

- Turniere, Spieler und Ranglisten bleiben sichtbar. Ein Tipp auf den Turniernamen öffnet die Details mit Dashboard, Turnierwechsel und Turnierreaktionen.
- Über das Profilbild kannst du eine Pause starten, wieder mitspielen und dein Profil bearbeiten. Ein Pausensymbol zeigt an, wenn du aussetzt.
- Die kompaktere Rundenanzeige lässt mehr Platz für den Spielplan. Die wichtigsten Turnieransichten bleiben unten erreichbar.

## v1.5.0 · 25.12.2026 · Playoffs und helles Dashboard

### Neu

- Der K.-o.-Baum hat ein eigenes Vollbild. Mit Plus und Minus lässt sich der Ausschnitt ändern. Einpassen zeigt alle Begegnungen. Zum Verschieben ziehen oder wischen.
- Wer weiterkommt, erscheint mit einer kurzen Animation in der nächsten Runde. Nach dem Finale markieren eine goldene Linie und ein Pokal den Weg des Siegerteams.
- Während der Playoffs wechselt das Dashboard automatisch zwischen Spielbetrieb und Turnierbaum. Beide Ansichten lassen sich festhalten.
- Im Dashboard stehen Hell und Dunkel bei allen acht Farbschemata zur Wahl. Der Browser merkt sich die Helligkeit getrennt von der übrigen App.
- Über Kickerboard enthält jetzt dieses Änderungsprotokoll. Es ist auch ohne Verbindung zu GitHub lesbar.

### Behoben

- Auf einem Laptop mit 1366 × 768 Pixeln passen acht Doppel mit allen sieben Begegnungen ohne zusätzliches Scrollen in den Baum. Auf einem Tablet mit 768 Pixeln Breite entfällt der seitliche Überstand.

## v1.4.1 · 25.12.2026 · Stadionton und Jubel

### Neu

- Das Dashboard stellt Paarungen mit Bildern vor. Eigene Klänge und Vollbild-Effekte feiern Tore und bestätigte Siege.
- Das Lautsprechersymbol öffnet getrennte Schalter für Ton und Effekte, einen Lautstärkeregler und drei Vorschauen. Alle Tondateien sind im Paket enthalten.

### Details

- Zurückgenommene Tore, Korrekturen und nachgetragene Ergebnisse lösen keinen Jubel aus. Antippen oder Esc überspringt die Einblendung. Bei reduzierter Bewegung entfällt das Konfetti.
- Ton und Effekte sind anfangs ausgeschaltet. Nach dem Neuladen bleibt die Lautstärke gespeichert. Den Ton musst du erneut einschalten.

## v1.4.0 · 25.12.2026 · Live zählen und neue Spielmodi

### Neu

- Spieler und Turnierleitung können Tore einzeln zählen und bis zur Bestätigung zurücknehmen. Alle Geräte sehen den Zwischenstand. Erst das bestätigte Ergebnis zählt für die Ranglisten.
- Bei König des Tisches bleibt die siegreiche Seite am Tisch. Im Modus Herausforderungen können Spieler einander zu einem Einzel einladen.
- Das Dashboard hebt Tore, Matchball und neue Paarungen hervor. Die Ansichten Fokus und Kompakt ergänzen das Standardlayout.
- Die Spielerstatistik zeigt den Elo-Verlauf, den direkten Vergleich mit Gegnern und die Bilanz mit Doppelpartnern.

### Verbessert

- Vor Änderungen der Spielplanung warnt die App, wenn offene Partien entfallen. Unabhängige Änderungen auf anderen Geräten lassen laufende Eingaben bestehen.
- Der Live-Zähler übersteht einen Serverneustart. Bei einer neuen Paarung verfällt der unbestätigte Zwischenstand der alten Partie.
- Der Wechsel von der Rangliste zur Spielerstatistik übernimmt die gewählten Filter.

### Behoben

- Gleichzeitige Änderungen an Spitzname und Foto überschreiben sich nicht mehr gegenseitig. Die Bildauswahl ist per Tastatur erreichbar.
- Die Großansicht eines gelöschten Galeriefotos schließt sich auch auf anderen Geräten.
- Wer im Dashboard die Tabellenseite manuell wechselt, erhält wieder die vollen zwölf Sekunden bis zum nächsten Wechsel.

## v1.3.1 · 24.12.2026 · Vier weitere Farbschemata

### Neu

- Neon Arcade, Flutlicht, Retro und Oktoberfest erweitern die Auswahl auf acht Farbschemata mit eigenen Motiven und Akzenten für Turnier und Dashboard.

### Verbessert

- Die Farbauswahl zeigt eine Vorschau. Offene Tabs desselben Browsers übernehmen das gewählte Farbschema.

## v1.3.0 · 24.12.2026 · QR-Empfang und Spielerstatistik

### Neu

- Nach einem Ergebnis zeigen die Tabellen und das Dashboard animierte Elo-Änderungen an.
- Beim ersten Besuch über einen persönlichen QR-Code führt eine Willkommensseite zu offenen Turnieren, Anmeldung, Profilbild und Spitzname. Eine Kurzanleitung erklärt den Spielbetrieb.
- Spieler sehen ihre Form, Serien und getrennte Bilanzen für Einzel und Doppel.

## v1.2.1 · 24.12.2026 · Eigener Titel und eigenes Symbol

### Neu

- Die Turnierleitung kann den Seitentitel ändern und ein Symbol hochladen oder mit dem hinterlegten OpenAI-Schlüssel erstellen. Eine Vorschau zeigt die Änderung vor dem Speichern.
- Die Anpassungen gelten für alle Geräte, einschließlich Browsertitel, Startbildschirm-Symbole und persönlicher QR-Karten.

## v1.2.0 · 24.12.2026 · Automatische Installation und Sicherung

### Neu

- Die Hauptleitung kann geprüfte GitHub-Veröffentlichungen direkt auf dem Server installieren. Vor dem Wechsel sichert Kickerboard die lokalen Daten und Einstellungen und startet anschließend neu.

### Verbessert

- Startskripte und Datenpfade bleiben erhalten. Schlägt die Sicherung fehl, stoppt das Update. Startet die neue Version nicht richtig, kehrt der Server zur vorherigen Version zurück.

## v1.1.0 · 24.12.2026 · Turnierwertung und Gesamt-Elo

### Neu

- Neben Elo stehen im Turnier klassische Punkte, Siegquote und Tordifferenz zur Wahl. Die Gesamt-, Jahres-, Einzel- und Doppelranglisten verwenden weiter Elo.
- Die App enthält die Kickerboard Community Licence 1.0 und unter Über Kickerboard die Projektlinks und Lizenzhinweise.

### Verbessert

- Turnierwertung und allgemeine Elo-Einstellungen sind getrennt. Bestehende Turniere behalten ihre bisherige Wertung, wenn sich die allgemeinen Einstellungen ändern.

### Behoben

- Erreicht die Updateprüfung das Anfragelimit von GitHub, gibt der Server jetzt den passenden Fehlercode 429 zurück.

## v1.0.0 · 24.12.2026 · Erste GitHub-Veröffentlichung

### Spielbetrieb

- Handy und PC teilen Spieler, Profilbilder, Spitznamen, Turniere und Ergebnisse. Die Turnierleitung steuert die Anmeldung, bestätigt Profilansprüche und vergibt persönliche Zugänge per Link oder QR-Code.
- Tagesturniere und mehrtägige Turniere unterstützen Einzel, Doppel und Einzel gegen Doppel. Gespielt wird bis fünf Tore.
- Manuelle Runden, mehrere Spiele pro Auslosung, fortlaufende Warteschlangen mit Zeit- oder Spiellimit und klassische Gruppen mit Playoffs stehen zur Wahl.
- Die Planung kann Einsätze ausgleichen oder möglichst viele Personen einsetzen. Spätere Einstiege, Pausen, Neuauslosung und eine gemeinsame Spielhistorie sind möglich.
- Die Ranglisten mitteln Elo über viele Reihenfolgen und berücksichtigen die gewählten Gewichte der Spielformen.

### Rund ums Turnier

- Das Dashboard zeigt Tischkamera, Spielplan, Live-Tabelle, Ergebnisse und neue Fotos. Die Kamera kann direkt am Server laufen.
- Spielaufrufe per Push, lokale HTTPS-Zertifikate, Galerie mit Handyaufnahme, Gästebuch, Emoji-Reaktionen und Turnierstatistiken gehören zum Paket.
- Helle und dunkle Ansichten, vier Farbschemata, eigene Turnierbilder und optionale Bilderzeugung stehen bereit.
- Die erste GitHub-Version prüft und lädt neue Pakete mit Prüfsumme herunter. Die Installation erfolgt in dieser Version noch von Hand.

### Korrekturen bis zur ersten Veröffentlichung

- Gelöschte Turniere hinterlassen keine Spiele in den Ranglisten. Beim Beenden einer freien Runde entfallen offene Partien.
- Die Turnierleitung kann korrigierte oder entfernte Ergebnisse erneut bearbeiten. Die Turnieroptionen sind auch über die Turnierliste erreichbar.
- Verschiedene Emoji-Reaktionen zeigen ihre eigenen Anzahlen. Hinweise lassen sich wegwischen oder schließen. Die Tabellenzeilen im Dashboard bleiben unter der Kopfzeile.
