# Kickerboard

Die Browser-App verwaltet Tischkicker-Turniere, Profile, die Warteschlange und Ranglisten. Alle Geräte, die denselben Server öffnen, nutzen denselben Spielstand. Die Navigation bleibt auf Deutsch.

**Raspberry Pi per SSH erreichen** · Öffne auf dem Windows-Laptop PowerShell und gib `ssh user@kickerboard.local` ein. Ersetze `user` durch dein Konto auf dem Pi. Der Name `kickerboard.local` muss im Netzwerk erreichbar und der SSH-Dienst auf dem Pi aktiv sein. Prüfe bei der ersten Verbindung den SSH-Fingerabdruck. Bei der Passworteingabe bleiben die Zeichen unsichtbar. Mit `exit` kehrst du zu PowerShell zurück. Für diese direkte Anmeldung reicht der OpenSSH-Client.

**Neu in v1.9.9** · [Spiel und Spielerzugang teilen](#spiel-und-spielerzugang-teilen) · [Fernsteuerung per SSH](#fernsteuerung-per-ssh) · [PowerShell und fnm](#windows-mit-powershell-und-fnm) · [kb einrichten](#kommandozeile) · [USB-Kamera im Heimnetz steuern](#kamera-am-server-pc-mit-ffmpeg) · [Port 80 und Hauptadresse](#port-80-und-hauptadresse) · [WLAN-Adresse mit Avahi](#wlan-adresse-mit-avahi) · [Autostart auf Raspberry Pi und Debian](#raspberry-pi-und-debian) · [Änderungsprotokoll aller Versionen](src/CHANGELOG.md)

**Admin-Zugang** · [QR-Code für die Hauptleitung](#qr-code-für-die-hauptleitung) · [Persönliche Admin-Einladung](#mitspielen-und-gleichzeitig-verwalten)

**Spielbetrieb** · [Live zählen](#tore-live-zählen) · [König des Tisches](#könig-des-tisches) · [Herausforderungen](#herausforderungen) · [Elo-Verlauf und Direktvergleich](#spielerstatistik)

## Installation

[Kickerboard.zip herunterladen](https://github.com/dermuedejones/kickerboard/releases/latest/download/Kickerboard.zip) · [Alle Versionen und Prüfsummen](https://github.com/dermuedejones/kickerboard/releases)

Du brauchst einen Rechner mit [Node.js ab Version 24](https://nodejs.org/) und einen aktuellen Browser auf jedem Gerät. Entpacke **Kickerboard.zip** vollständig in einen beschreibbaren Ordner. Öffne darin den Unterordner **Kickerboard** mit `Start.ps1`, `server.ts` und `dist`. Der Web-Build ist enthalten. Ein Paketdownload über npm entfällt bei der ZIP-Version. FFmpeg brauchst du nur für die [direkte Kamera am Server-PC](#kamera-am-server-pc-mit-ffmpeg).

### Windows mit PowerShell und fnm

Wenn du Node.js mit fnm verwaltest, öffne **Windows PowerShell** im Ordner mit dem gewünschten Skript. Aktiviere fnm im aktuellen Fenster vor dem ersten Aufruf von `node` oder `fnm use`. Das gilt auch für die Fernsteuerung vom Laptop aus.

```powershell
fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression
fnm list
```

Wähle eine installierte Node-Version ab 24. Bei installierter Version 26 geht etwa `fnm use 26`. Wenn eine passende Version fehlt, installiere sie einmalig mit `fnm install 24`. Für Version 24 sieht die Prüfung so aus.

```powershell
fnm use 24
node --version
```

**fnm bei jedem PowerShell-Start aktivieren** · Öffne optional das Profil der PowerShell, die du verwendest. Lege es nur an, wenn es fehlt.

```powershell
if (-not (Test-Path -LiteralPath $PROFILE)) {
  New-Item -ItemType File -Path $PROFILE -Force | Out-Null
}
notepad $PROFILE
```

Füge nur die Zeile mit `fnm env` einmal ein. Speichere das Profil, öffne PowerShell erneut und prüfe mit `node --version` die aktive Version. Ohne Profil kannst du die Zeile bei Bedarf direkt in jedem neuen Fenster ausführen.

**Server auf Windows starten** · Wenn der Server auf dem Pi läuft, gehe direkt zur [Fernsteuerung](#fernsteuerung-per-ssh). Für den Betrieb auf Windows führe im entpackten Kickerboard-Ordner diesen Befehl aus.

```powershell
.\Start.ps1
```

Das Skript verwendet eine aktive Node-Version ab 24 oder wählt über `fnm exec` die neueste passende installierte Version. Dafür muss `fnm` im PATH stehen. Dein PowerShell-Profil und deine Standardversion bleiben unverändert. Falls PowerShell das Startskript blockiert, funktioniert im selben Ordner bei installiertem Node 24 auch `fnm exec --using=24 node server.ts`.

Für Push auf Handys starte stattdessen mit `.\Start.ps1 -Https`. Das funktioniert im gemeinsamen WLAN [ohne internen DNS-Server](#https-im-heimnetz-ohne-dns).

Bei einer systemweiten Node-Installation ab Version 24 kannst du auch auf **Start.cmd** doppelklicken.

### macOS und Linux

Öffne ein Terminal im entpackten Kickerboard-Ordner und prüfe mit `node --version`, ob Node.js ab Version 24 aktiv ist. Starte die App mit `sh Start.sh` oder direkt mit `node server.ts`.

### Raspberry Pi und Debian

Auf Raspberry Pi OS oder Debian mit systemd kann Kickerboard beim Hochfahren starten und nach einem Absturz neu starten. Verwende möglichst ein 64-Bit-System. Entpacke die ZIP als normaler Benutzer. Nutze das Konto, dem der Kickerboard-Ordner gehört und das darin schreiben darf. Aktiviere Node.js ab Version 24, bei Bedarf mit `fnm install 24` und `fnm use 24`. Beende einen bereits von Hand gestarteten Server mit **Strg+C**.

Im entpackten Ordner zeigt `--dry-run` zunächst die geplante Konfiguration. Der nächste Aufruf installiert und startet `kickerboard.service`. Das Skript ruft für die Systemänderungen selbst `sudo` auf.

```bash
cd ~/Kickerboard
node --version
bash scripts/install-systemd.sh --dry-run
bash scripts/install-systemd.sh
systemctl status kickerboard.service --no-pager
bash scripts/install-systemd.sh --admin-url
```

**Nach einem In-App-Update** liegen die neuen Skripte in einem versteckten Versionsordner. Der ursprüngliche Startordner bleibt erhalten. So findest du aus dem Kickerboard-Ordner heraus die aktive Version und prüfst den enthaltenen Installer, auch wenn bereits mehrere Updates vorliegen.

```bash
active=$(node -p "require('./.kickerboard/state.json').active")
ls ".kickerboard/versions/$active/scripts/"
bash ".kickerboard/versions/$active/scripts/install-systemd.sh" --dry-run
```

**Einzeldownloads** gibt es ab v1.9.4 auch direkt auf [GitHub](https://github.com/dermuedejones/kickerboard/releases/latest). Lade bei Bedarf nur das gewünschte Skript in den bisherigen Kickerboard-Ordner und prüfe es vor dem Ausführen. Bei einzeln heruntergeladenen Dateien entfällt in den Befehlen der Teil `scripts/`.

```bash
curl -fLO https://github.com/dermuedejones/kickerboard/releases/download/v1.9.9/install-systemd.sh
less install-systemd.sh
bash install-systemd.sh
bash install-systemd.sh --admin-url
```

**Admin-Zugang.** Der Installer zeigt den geheimen Link nur mit `--admin-url` im privaten Terminal. Im Systemprotokoll stehen die öffentlichen Adressen ohne Zugangsschlüssel. Auf einem Pi ohne Bildschirm kannst du am PC mit `ssh -L 3000:127.0.0.1:3000 benutzer@kickertisch` eine Verbindung zum Pi öffnen. Ersetze Benutzer, Rechnername und gegebenenfalls den Port. Lass die Sitzung offen und öffne den ausgegebenen `localhost`-Link am PC. Bei einem eigenen Zertifikat verwendet der Link dessen DNS-Namen.

**Betrieb.** Der Dienst arbeitet unter deinem Benutzerkonto mit dem ursprünglichen Startprogramm. In-App-Updates, Backups, `data/`, `.kickerboard/` und `.env` bleiben am selben Platz. Trage dauerhafte Einstellungen wie `PORT`, `HTTPS_HOST` und `BOT_KEY` in die vorhandene `.env` neben `server.ts` ein. Starte nach Änderungen den Dienst neu. Für FFmpeg benötigt das Dienstkonto auch Zugriff auf die jeweiligen Kamera- und Audiogeräte.

| Aufgabe | Befehl |
| --- | --- |
| Neustart | `sudo systemctl restart kickerboard.service` |
| Bis zum nächsten Start anhalten | `sudo systemctl stop kickerboard.service` |
| Wieder starten | `sudo systemctl start kickerboard.service` |
| Letzte Fehlermeldungen | `sudo journalctl -u kickerboard.service -n 50 --no-pager` |
| Dienst und Autostart entfernen, alle App-Daten behalten | `bash scripts/install-systemd.sh --uninstall` |

Der Installer speichert den absoluten Node-Pfad, damit der Start ohne Anmeldung und ohne fnm-Shell funktioniert. Führe ihn nach einem Wechsel des Node-Pfads oder nach einem Umzug der App erneut aus. Mit `--dir "$HOME/Kickerboard"` und `--node "$(command -v node)"` kannst du beide Pfade vorgeben. Wenn du das Skript als root aufrufst, gib mit `--user` ein normales Dienstkonto an. Ein fremder Dienst gleichen Namens bleibt geschützt.

### Port 80 und Hauptadresse

**Mit Pi2help und Nginx** übernimmt der Proxy Port 80. Kickerboard läuft nach dem Wechsel mit `move-kickerboard.sh` intern auf Port 3001. Überspringe in diesem Fall die folgende Installation auf Port 80. Ab v1.9.9 lesen `kb` und `install-systemd.sh --admin-url` die systemd-Ergänzung `90-pi2help-port.conf` von Pi2help. Für einen Test mit einer älteren CLI kannst du den internen Port angeben.

```bash
kb status --port 3001
kb urls --port 3001
```

Die frühere CLI liefert mit `kb admin-url --network --port 3001` einen direkten Zugang zum Spielserver. Für Links ohne internen Port aktualisiere Kickerboard und prüfe mit `kb urls` die von Pi2help gemeldeten Adressen. Auf Port 80 nimmt Nginx Spielanfragen an. Die lokale Prüfung `/api/health` bleibt dem Spielserver vorbehalten.

**HTTP auf Port 80** ermöglicht den Aufruf über `http://kickerboard.local` ohne Portangabe. Nutze das nur im vertrauten Heimnetz. HTTP ist unverschlüsselt und auf Handys im WLAN funktioniert Web Push damit nicht. Für HTTPS mit Push richte zuerst [HTTPS und Vertrauen in das Zertifikat](#einmalig-das-lokale-zertifikat-einrichten) ein und verwende stattdessen `--port 443`. Eine Portangabe allein schaltet HTTPS weder ein noch aus.

Ein App-Update lässt bestehende systemd-Dienste unverändert. Führe für den Wechsel einmal die neuen Installer als Besitzer der App aus. Das Beispiel verwendet WLAN auf `wlan0` und das eigene Benutzerkonto für den Avahi-Helfer. Prüfe vorher mit `ss -ltn 'sport = :80'`, ob ein anderer Dienst den Port belegt. Der Installer startet Kickerboard neu.

```bash
cd ~/Kickerboard
scripts=scripts
if [ -f .kickerboard/state.json ]; then
  active=$(node -p "require('./.kickerboard/state.json').active")
  scripts=".kickerboard/versions/$active/scripts"
fi
bash "$scripts/setup-avahi.sh" --service-user "$(id -un)"
bash "$scripts/install-systemd.sh" --port 80
node "$scripts/kickerboard.mjs" status
```

Der Dienst läuft weiterhin unter dem normalen Benutzerkonto. Nur bei Ports unter 1024 erhält er über systemd `CAP_NET_BIND_SERVICE`. Andere Node-Anwendungen bleiben unverändert. Wiederhole `--port 80` bei jeder Neuinstallation des Dienstes. Ohne `--port` gilt wieder `PORT` aus der vorhandenen `.env` oder 3000. Der Installer ändert die Datei nicht. Installiere den Dienst bei einem Wechsel von oder zu einem niedrigen Port erneut.

Öffne die Adresse zunächst auf einem zweiten Gerät im WLAN. Wähle als Hauptleitung unter **Einstellungen → Hauptadresse** den gewünschten Namen, zum Beispiel `kickerboard.local`, und prüfe die Vorschau. Gib nur den Namen ohne Protokoll, Port oder Pfad ein. Nach dem Speichern steht diese Adresse im Heimnetz für Spielerlinks, Admin-Einladungen und QR-Codes bereit. Vorhandene Ausdrucke musst du neu erstellen. Die Auswahl richtet keinen DNS-Eintrag ein. Verwende nur einen Namen, den du selbst kontrollierst. Bei HTTPS muss das Zertifikat zum Namen passen.

Die Einstellung gilt sofort und bleibt nach einem Neustart erhalten. Ohne gemeinsame Pi2help-Adresse nutzt HTTP im Automatikmodus einen in der `.env` vorgegebenen `HTTP_HOST` oder den vom Avahi-Helfer bestätigten Namen. Sonst stehen die Netzwerkadressen des Servers zur Verfügung. Beim Aufruf von einem anderen Gerät bleibt ohne bevorzugten Namen die verwendete Browseradresse erhalten. Bei einem Reverse Proxy bleiben Protokoll und Port des externen Aufrufs erhalten.

### Spiel und Spielerzugang teilen

Unter **Weitere Optionen → Spiel teilen** kannst du die aktuelle Spielansicht als Link kopieren oder den QR-Code als PNG speichern. Der Link öffnet zum Beispiel das gewählte Turnier oder die Rangliste. Er enthält keine Anmeldung. Für einen **persönlichen Zugang** öffnet die Turnierleitung unter **Spieler** das gewünschte Profil und wählt **Zugangslink erstellen** oder **QR-Code anzeigen**. Teile diesen Code nur mit der betreffenden Person.

Wenn mehrere Ziele verfügbar sind, ändert die Auswahl sofort den Link und den QR-Code. Ein bestehender Spielerzugang und sein Ablaufdatum bleiben erhalten.

**Eine Adresse für Heimnetz und WireGuard** gibt es ab Pi2help 1.12 und Kickerboard 1.9.9. Richte in Pi2help unter **Lokale Namen** LAN-DNS und VPN-DNS für denselben Namen ein, zum Beispiel `kickerboard.home.arpa`. Aktiviere die passende Nginx-Route von Port 80 zum Spielserver. Im Heimnetz muss das Zielgerät den Pi nach `.home.arpa` fragen. In WireGuard muss die DNS-Einstellung im Profil aktiv sein. Die gemeinsame Adresse bleibt im LAN verfügbar, wenn WireGuard pausiert. Unter **Einstellungen → Hauptadresse** zeigt Kickerboard die von Pi2help gemeldete Adresse an. Prüfe sie im WLAN und anschließend über Mobilfunk mit aktivem Tunnel.

| Auswahl | Wann passt sie? |
|---|---|
| Automatisch | Bei HTTP hat die gemeinsame Pi2help-Adresse Vorrang. HTTPS bleibt erhalten. Ohne gemeinsame Adresse bleibt die aktuelle VPN-Adresse erhalten. Auf dem Server ersetzt eine verfügbare Netzwerkadresse den Namen `localhost`. |
| LAN + VPN | Die gemeinsame HTTP-Adresse ohne Portangabe. Geeignet für Gäste im vertrauten Heimnetz oder im Tunnel. Im LAN ist HTTP unverschlüsselt. |
| LAN + VPN · HTTPS | Derselbe Name mit HTTPS, wenn Pi2help ein passendes Zertifikat anbietet. Das Zielgerät muss dem Zertifikat vertrauen. |
| Heimnetz | Für Geräte am selben Router. Prüfe, ob der angezeigte Name oder die IP dort erreichbar ist. |
| WireGuard · DNS | Für Gäste mit aktivem Pi2help-Tunnel und eingerichteter VPN-Namensauflösung, zum Beispiel `http://kickerboard.home.arpa/`. |
| WireGuard · IP | Für Gäste ohne VPN-DNS. Die Adresse `http://10.77.0.1:18080/` funktioniert im aktiven Tunnel. |

Der **Spiel-QR-Code richtet keinen Tunnel ein**. Gäste importieren zuerst ihr eigenes WireGuard-Profil und aktivieren es. Anschließend öffnen sie den Spiellink.

HTTP und HTTPS verwenden unter dem gemeinsamen Namen getrennte Anmeldungen. Verwende für ein Spielerprofil und seine persönliche Admin-Einladung dasselbe Protokoll und dieselbe Adresse. Für Geräte mit eingerichtetem Pi-Zertifikat empfiehlt sich HTTPS. Öffne geheime Links nur auf vertrauenswürdigen Geräten und ignoriere keine Zertifikatswarnungen.

**Admin-Zugang über WireGuard** · Als Hauptleitung kannst du bei [Admin-QR-Codes](#qr-code-für-die-hauptleitung) und [persönlichen Admin-Einladungen](#mitspielen-und-gleichzeitig-verwalten) ausdrücklich den WireGuard-Namen oder die IP wählen. Verwende dafür nur einen vertrauenswürdigen Tunnel. Die VPN-Verbindung allein gewährt keine Admin-Rechte. Kickerboard prüft die Anmeldung wie im Heimnetz. Bei einer persönlichen Einladung muss das Zielgerät unter derselben Adresse mit dem passenden Spielerprofil angemeldet sein. Ein Wechsel zwischen DNS-Name und IP öffnet eine andere Browsersitzung.

Wenn du aus dem VPN einen Admin-QR-Code fürs Heimnetz erstellst, nutzt Kickerboard die in Pi2help gespeicherte Adresse des Spiels. So funktioniert beispielsweise `http://kickerboard.local/` über Nginx, auch wenn Kickerboard intern auf Port 3001 läuft. Für einen eigenen Namen trägst du ihn zusätzlich unter **Einstellungen → Hauptadresse** in Kickerboard ein. Kickerboard verwendet die Heimnetzadresse aus Pi2help für persönliche Spieler- und Admin-Links nur dann, wenn der Server den Zielnamen selbst kennt. Ein Hostname mit der Endung `.home.arpa` allein aktiviert keine zusätzlichen WireGuard-Ziele. Ist der Hub nicht erreichbar, bleibt die aktuelle Adresse nutzbar.

Mit Pi2help ab 1.10 auf demselben Pi liest Kickerboard beim Öffnen die erreichbaren Adressen über `http://127.0.0.1:8088/api/vpn-links`. Bei einem anderen Hub-Port setze in der Kickerboard-Datei `.env` zum Beispiel `PI2HELP_PORT=8090` und starte Kickerboard neu. Erlaubt sind Ports von 1024 bis 65535. Kickerboard überträgt dabei weder Anmeldung noch Spielerdaten. Ohne Hub bleibt die bisherige Adressauswahl der Turnierleitung verfügbar.

### Kommandozeile

Mit dem Kurzbefehl **kb** erreichst du die Verwaltung in Bash aus jedem Ordner. Das Skript richtet ihn auf dem Raspberry Pi oder unter Debian für dein Benutzerkonto ein. Verwende das normale Konto, dem die Installation gehört, und aktiviere Node.js 24 oder neuer, bei Bedarf mit `fnm use 24`.

**In einer frisch entpackten ZIP** öffnest du den Ordner mit der ursprünglichen `server.ts` und führst die folgenden Befehle aus.

```bash
cd ~/Kickerboard
source scripts/init-kb.sh --install
kb status
```

**Nach einem In-App-Update ab v1.9.7** findest du das Skript im aktiven Versionsordner. Die Einrichtung ist nur einmal nötig.

```bash
cd ~/Kickerboard
active=$(node -p "require('./.kickerboard/state.json').active")
source ".kickerboard/versions/$active/scripts/init-kb.sh" --install
kb status
```

**Für eine vorhandene Installation ab v1.9.5** genügt auch der [Einzeldownload von init-kb.sh](https://github.com/dermuedejones/kickerboard/releases/download/v1.9.9/init-kb.sh). Lade ihn herunter, prüfe ihn vor der Ausführung und gib den bisherigen Startordner an.

```bash
source ~/Downloads/init-kb.sh --install --dir "$HOME/Kickerboard"
```

Das Skript legt `~/.local/bin/kb` an. Es benötigt kein sudo und verändert weder den Dienst noch `.env` oder die Startdateien deiner Shell. Mit `source` ist der Befehl sofort in der aktuellen Bash verfügbar. Bei einer neuen SSH-Anmeldung fügt das Standardprofil von Debian ein vorhandenes `~/.local/bin` zum Suchpfad hinzu. Fehlt der Ordner in deinem Profil, verwende `~/.local/bin/kb` direkt oder ergänze in deiner `~/.bashrc` die Zeile `export PATH="$HOME/.local/bin:$PATH"`. Falls eine frühere temporäre Funktion den Befehl verdeckt, prüfe `type -a kb` und entferne diese Funktion mit `unset -f kb`.

| Befehl | Ausgabe |
| --- | --- |
| `kb --help` | Übersicht aller Befehle |
| `kb status` | Serverversion, Laufzeit, SQLite und Adressen. Auf systemd-Systemen zusätzlich Dienststatus und Autostart für Kickerboard, mDNS und Avahi. |
| `kb urls` | Netzwerkadressen des laufenden Servers, Hauptadresse zuerst |
| `kb health` | Lokaler Test von Server und Datenbank, bei Ausfall Rückgabewert 1 |
| `kb health --json` | Derselbe Test für die automatische Überwachung |
| `kb admin-url` | Geheimer Zugang aus der lokalen Schlüsseldatei, auch bei gestopptem Server |
| `kb admin-url --network` | Geheimer Zugang. Bei HTTP kommt zuerst die gemeinsame Adresse, dann die bekannte Heimnetzadresse, sonst die direkte Adresse des Spielservers. |
| `kb admin-url --network shared` | Fordert die gemeinsame HTTP-Adresse von Pi2help an. |
| `kb admin-url --network https` | Fordert die gemeinsame HTTPS-Adresse für Geräte mit vertrauenswürdigem Pi-Zertifikat an. |
| `kb admin-url --network lan` | Verwendet die Heimnetzadresse. |
| `kb admin-url --network vpn` | Verwendet den aktiven WireGuard-DNS-Namen. |
| `kb admin-url --network ip` | Verwendet die WireGuard-IP mit Port 18080. |

Fehlt die ausdrücklich angeforderte Adresse, zeigt `kb` eine Fehlermeldung. Prüfe zuerst `kb urls`. Wenn die gemeinsame Adresse fehlt, prüfe die DNS- und Proxy-Einstellungen in Pi2help und `PI2HELP_PORT` in der `.env`.

Der Kurzbefehl speichert den absoluten Node-Pfad und den ursprünglichen App-Ordner. Auch nach einem Update oder einer Rückkehr zur vorherigen Version verwendet er automatisch die aktive CLI. Wenn du die App verschiebst oder die gewählte Node-Version entfernst, führe die Einrichtung erneut aus. Mit `--node /pfad/zu/node` kannst du die ausführbare Datei auswählen. Mit `bash scripts/init-kb.sh --dry-run` prüfst du die Pfade ohne Installation. Mit `bash scripts/init-kb.sh --uninstall` entfernst du nur den Kurzbefehl. Passe den Skriptpfad bei Bedarf wie oben an.

Ohne Installation kannst du weiterhin `node scripts/kickerboard.mjs status` im entpackten Ordner ausführen. Nach einem Update verwende `node ".kickerboard/versions/$active/scripts/kickerboard.mjs" status`. Die [CLI gibt es auch einzeln](https://github.com/dermuedejones/kickerboard/releases/download/v1.9.9/kickerboard.mjs).

**Geheime Links nur im privaten Terminal anzeigen.** Wer den Link hat, bekommt die Rechte der Hauptleitung. Prüfe vor dem Öffnen die Zieladresse. Teile den Link und Screenshots davon mit niemandem. Die Statusabfrage sendet keinen Schlüssel. Sie prüft über die lokale Schnittstelle, ob die App und ihre Datenbank antworten. Die Erreichbarkeit im WLAN prüfst du separat von einem anderen Gerät.

Mit `--dir "$HOME/Kickerboard"` gibst du den Installationsordner an. Die CLI berücksichtigt einen mit dem Installer gesetzten Port und die Portumstellung durch Pi2help. Mit `--port` gibst du den tatsächlichen Port des Spielservers an, etwa `--port 3001` hinter Nginx. Für eigenständiges HTTPS am Spielserver gelten die Einstellungen der `.env`.

### Fernsteuerung per SSH

Auf deinem **PC** brauchst du Node.js ab Version 24 und den OpenSSH-Client. Das [einzelne Skript kb-remote.mjs](https://github.com/dermuedejones/kickerboard/releases/download/v1.9.9/kb-remote.mjs) läuft in PowerShell, Bash und im macOS-Terminal. In der ZIP liegt es unter `scripts`. Du musst auf dem Pi keinen zusätzlichen Dienst installieren. SSH muss dort bereits eingerichtet sein.

**Direkter Zugang** · Mit `ssh user@kickerboard.local` öffnest du die Bash auf dem Pi. Ersetze `user` durch dein Konto auf dem Pi. Mit `exit` wechselst du zurück auf den PC.

**Fernsteuerung über den Windows-Laptop** · Öffne auf dem Laptop PowerShell im Ordner mit `kb-remote.mjs`. Das Skript stellt die SSH-Verbindung selbst her. Wenn du fnm verwendest, aktiviere es zuerst wie unter [Windows mit PowerShell und fnm](#windows-mit-powershell-und-fnm) beschrieben. Ohne automatische Einrichtung im Profil beginnt jedes neue Fenster mit dieser Zeile.

```powershell
fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression
```

Prüfe mit `node --version`, ob Node.js ab 24 aktiv ist. Wähle bei Bedarf mit `fnm use 24` oder `fnm use 26` eine installierte Version. Ersetze auch im folgenden Beispiel `user` durch dein Konto und prüfe bei der ersten Verbindung den SSH-Fingerabdruck.

```powershell
node kb-remote.mjs setup user@kickerboard.local
node kb-remote.mjs status
node kb-remote.mjs
```

Der letzte Aufruf öffnet das Auswahlmenü. Die Einrichtung speichert nur Ziel und Ordner auf diesem PC in `~/.config/kickerboard/remote.json`. Passwörter und Schlüssel verwaltet weiterhin SSH. Wenn die Namensauflösung nicht klappt, geht auch `user@192.168.1.40` mit der tatsächlichen IP oder ein Host-Alias aus der SSH-Konfiguration. Der Standardordner ist `~/Kickerboard` auf dem Pi. Bei einer anderen Installation ergänze beim Einrichten z. B. `--dir /srv/Kickerboard`. Verwende den ursprünglichen Startordner. Die aktive Version wird bei jedem Aufruf ermittelt.

**Zwei getrennte Einrichtungen** · `fnm env` aktiviert Node.js für PowerShell auf dem Laptop. `node kb-remote.mjs init` richtet den Befehl `kb` auf dem Pi ein. Den Hinweis `export PATH="$HOME/.local/bin:$PATH"` verwendest du bei Bedarf erst in der Bash auf dem Pi.

| Direktaufruf auf dem PC | Funktion |
| --- | --- |
| `node kb-remote.mjs init` | Richtet ab v1.9.7 den lokalen Befehl `kb` auf dem Pi ein. Die Fernsteuerung funktioniert auch ohne diesen Schritt. |
| `node kb-remote.mjs status` | Zeigt Dienststatus, Serverversion und Adressen. |
| `node kb-remote.mjs health --json` | Prüft Server und Datenbank, auch für Skripte. |
| `node kb-remote.mjs urls` | Zeigt die öffentlichen Netzwerkadressen. |
| `node kb-remote.mjs admin-url` | Zeigt den **geheimen** ursprünglichen Admin-Link für das Netzwerk. Mit `--local` erhältst du auch bei gestopptem Server einen Link für den Pi selbst. |
| `node kb-remote.mjs admin-url --network shared` | Fordert die gemeinsame HTTP-Adresse an. Für diese und die weiteren Optionen `https`, `lan`, `vpn` oder `ip` benötigst du Kickerboard und das Laptop-Skript `kb-remote.mjs` ab v1.9.9. |
| `node kb-remote.mjs logs` | Zeigt die letzten 80 Journalzeilen, soweit das SSH-Konto sie lesen darf. |
| `node kb-remote.mjs follow` | Zeigt laufende Meldungen bis Strg+C. |
| `node kb-remote.mjs restart` | Startet den Dienst neu. Auch `start` und `stop` sind verfügbar. Direkte Befehle werden sofort ausgeführt. |

Für Start, Stopp und Neustart prüft das Skript den Arbeitsordner von `kickerboard.service`. Diese drei Aktionen benötigen sudo-Rechte für den Dienst. Die anderen Befehle laufen als SSH-Benutzer. Die Fernsteuerung nutzt die Node-Version des von Kickerboard eingerichteten Dienstes, alternativ Node aus dem Suchpfad oder die fnm-Standardversion. Für Status und Links reicht Kickerboard ab v1.9.5. Mit `node kb-remote.mjs --help` siehst du alle Optionen.

### WLAN-Adresse mit Avahi

Avahi macht Namen mit der Endung `.local` per Multicast DNS (mDNS) im lokalen Netz bekannt. Wenn der Speedport den Gerätenamen des Pi noch zur Ethernet-Adresse auflöst, kannst du für Kickerboard eine zweite Adresse einrichten. Standardmäßig verweist `kickerboard.local` auf die aktuelle IPv4-Adresse von `wlan0`. Der bisherige Gerätename, der Router, die WLAN-Verbindung und die `.env` bleiben unverändert.

1. Verbinde den Pi mit dem WLAN. Prüfe mit `ip -br -4 addr`, wie der WLAN-Adapter heißt. Für einen Adapter wie `wlan1` ergänze bei Vorschau und Installation `--interface wlan1`. Mit `--name tisch-2` wählst du stattdessen den Namen `tisch-2.local`. Verwende pro Pi einen eigenen Namen.
2. Nutze das Skript aus der ZIP unter `scripts/setup-avahi.sh` oder lade es wie im Beispiel einzeln herunter. Die Vorschau zeigt die gewählte IP und den geplanten Dienst. Die Installation nutzt sudo und installiert bei Bedarf die Debian-Pakete `avahi-daemon` und `avahi-utils`. Falls die Paketlisten veraltet sind, führe vorher `sudo apt-get update` aus.

```bash
curl -fLO https://github.com/dermuedejones/kickerboard/releases/download/v1.9.9/setup-avahi.sh
less setup-avahi.sh
bash setup-avahi.sh --dry-run
bash setup-avahi.sh
bash setup-avahi.sh --status
```

3. Öffne auf einem zweiten Gerät im gleichen WLAN bei Standardkonfiguration **http://kickerboard.local:3000**, mit `--port 80` **http://kickerboard.local**. Bei aktiviertem HTTPS passe zuerst den Namen wie unten beschrieben an. Auf Linux kannst du mit `avahi-resolve -4 -n kickerboard.local` testen. Ein normales `nslookup` fragt meist nur den DNS-Server ab und kann trotz funktionierendem mDNS scheitern.

Der separate Dienst `kickerboard-mdns.service` startet beim Hochfahren. Er prüft die Adresse regelmäßig, zieht den Eintrag bei Verbindungsverlust zurück und übernimmt bei erneuter Verbindung die neue Adresse. Er wechselt dabei nicht auf Ethernet. Die gewählte Netzwerkkarte bestimmt die IP-Adresse für den Namen. Avahi kann ihn auf allen für Avahi freigegebenen Schnittstellen bekannt machen. Die Auswahl beschränkt den Serverzugriff nicht. Gastnetze mit Client-Isolation, gesperrtes Multicast und Geräte ohne mDNS-Unterstützung können die Verbindung verhindern.

**D-Bus-Fehler bei laufendem Avahi.** Ein bereits gestarteter Avahi-Dienst kann weiterlaufen. Die überarbeitete Skriptversion mit `--check` prüft die Namensabfrage unter deinem Login und über einen kurzlebigen systemd-Dienst mit denselben Schutzoptionen wie der Helfer. Sie benötigt sudo und ändert keine installierten Dienste. Das ursprüngliche Skript aus v1.9.4 kennt diese Option noch nicht. Prüfe mit `bash setup-avahi.sh --help`, welche Fassung du hast.

```bash
bash setup-avahi.sh --check
```

Scheitert nur der Test mit `DynamicUser=yes`, kannst du ein vorhandenes normales Linux-Konto auswählen. Verwende möglichst ein eigenes Konto mit wenigen Rechten. Das Beispiel nimmt dein aktuelles Konto und installiert den Helfer nur bei erfolgreicher Prüfung. Ergänze bei Bedarf dieselben Optionen `--name` und `--interface` bei beiden Aufrufen.

```bash
bash setup-avahi.sh --check --service-user "$(id -un)" &&
  bash setup-avahi.sh --service-user "$(id -un)"
```

Wenn bereits die Abfrage unter deinem Login scheitert, prüfe `systemctl status dbus.service avahi-daemon.service` und die Einstellung `enable-dbus` in `/etc/avahi/avahi-daemon.conf`. Eine Änderung des Dienstkontos hilft bei diesem Befund normalerweise nicht.

**HTTPS und QR-Codes.** Für das eingebaute lokale HTTPS setze `HTTPS_HOST=kickerboard.local` in der bestehenden `.env` neben `server.ts`. Lass `HTTPS_KEY` und `HTTPS_CERT` weg. Starte Kickerboard mit `sudo systemctl restart kickerboard.service` oder von Hand neu. Richte auf jedem Gerät das [Vertrauen in die lokale CA](#einmalig-das-lokale-zertifikat-einrichten) ein und öffne **https://kickerboard.local:3000**. Erstelle QR-Codes für diese Adresse neu und aktiviere Push bei Bedarf erneut. Öffentliche Zertifikate gibt es nur für geeignete [öffentliche Namen](#eigene-zertifikate).

**Wartung.** Bei einem Namenskonflikt prüfe zuerst frühere Einträge in `/etc/avahi/hosts` oder verwende einen freien Namen. Eine erneute Installation mit anderen Optionen aktualisiert den Dienst. Details liefert `sudo journalctl -u kickerboard-mdns.service -n 30 --no-pager`. Mit `bash setup-avahi.sh --uninstall` entfernst du den Zusatzdienst und seinen Helfer. Kickerboard, Avahi und die Daten bleiben erhalten. Passe eine manuell geänderte `HTTPS_HOST`-Einstellung anschließend wieder an.

### Erster Start und WLAN

1. Im Startfenster erscheinen die normalen Adressen für Zuschauer und Spieler sowie ein **geheimer Admin-Link**. Öffne den vollständigen Admin-Link mit `localhost` auf dem Server-PC. Der Browser tauscht den Schlüssel gegen eine Sitzung ein und entfernt ihn aus der Adresszeile. Anschließend siehst du die Bedienelemente für die Turnierleitung.
2. Gib nur die normale Netzwerkadresse an die Gruppe weiter. Auf dem Server selbst funktioniert [http://localhost:3000](http://localhost:3000). Für Handys und weitere PCs im selben WLAN nutze die im Startfenster angezeigte Netzwerkadresse. Bei mehreren Adressen wähle die des gemeinsamen WLANs. Falls nötig, erlaube Node.js in der Firewall den Zugriff im privaten Netzwerk.
3. Lass Rechner und Startfenster während des Spielbetriebs laufen. Zum Stoppen drücke Strg+C. Beim nächsten Start aus demselben Ordner sind alle gespeicherten Daten wieder da.

**Zugriff und Datenschutz.** Jeder mit Netzwerkzugriff kann Spielpläne, Profile, Fotos und eine aktive Kameraübertragung sehen. Die Bearbeitung ist nach Rollen geschützt. Der lokale Server verwendet standardmäßig HTTP. Für Push auf Handys richte [HTTPS im Heimnetz](#https-im-heimnetz-ohne-dns) ein. Nutze ein vertrauenswürdiges Netzwerk, gib den Port nicht im Internet frei und verwende bei Fernzugriff eine geschützte HTTPS-Verbindung. Behandle Admin-Links, persönliche Zugangslinks und QR-Codes wie Passwörter.

Der geheime Admin-Schlüssel liegt auf dem Server in `data/admin.key`. Falls er weitergegeben wurde, stoppe den Server und verschiebe die Schlüsseldatei an einen sicheren Ort außerhalb des App-Ordners. Beim Neustart erzeugt der Server einen neuen Schlüssel. Damit erlöschen die bisherigen Admin-Rechte und alle persönlichen Zugangslinks samt QR-Codes.

### Bisherige Installation aktualisieren

Ab dem startfertigen Paket **v1.2.0** kann der Server die nächste Version selbst installieren. Von **v1.1.0 oder älter** wechselst du einmal manuell, wie unten beschrieben. Bei einer Installation aus dem Quellcode bleibt der manuelle Weg verfügbar.

#### Update-Hinweis

Ein **roter Punkt am Zahnrad** zeigt der Hauptleitung eine neuere stabile Version an. Die Suche ist standardmäßig aktiv. Wenn die Hauptleitung die App außerhalb des Dashboards geöffnet und sichtbar hat, prüft der Server höchstens alle sechs Stunden automatisch auf GitHub. Mehrere Geräte teilen sich das Ergebnis. Es werden keine Turnierdaten oder Zugangsschlüssel an GitHub gesendet.

Unter **Einstellungen → Kickerboard-Updates → Automatisch nach Updates suchen** schaltest du die Prüfung für diese Installation aus oder wieder ein. Die Einstellung bleibt beim Neustart erhalten. **Nach Updates suchen** funktioniert weiterhin und kann den Punkt auch bei ausgeschalteter Automatik anzeigen. Jede Installation musst du ausdrücklich bestätigen.

#### Automatisch mit Sicherung und Neustart

1. Warte die letzte Partie ab. Öffne als **Hauptleitung** die **Einstellungen → Kickerboard-Updates → Nach Updates suchen**. Das geht auch am Handy. Spielende mit freigeschaltetem Admin-Modus haben keinen Zugriff auf die Installation.
2. Ist eine neuere stabile Version verfügbar, wähle **Automatisch aktualisieren** und bestätige mit **Jetzt installieren**. Lass das Startfenster auf dem Server-PC offen. Ab jetzt darfst du den Browser schließen.
3. Der Server lädt das Paket aus dem offiziellen GitHub-Repository, prüft die SHA-256-Prüfsumme, die Version und den Paketaufbau und entpackt es separat. Erst dann stoppt der laufende Server. Alle Geräte sind für die Sicherung und den Neustart kurz getrennt.
4. Bei geschlossener Datenbank sichert Kickerboard den gesamten Ordner `data` und die vorhandene `.env` und prüft die gesicherte SQLite-Datei. Der bisherige Startbefehl, die Port-Einstellung und die HTTPS-Optionen bleiben erhalten. Die Einstellungen zeigen nach erfolgreichem Neustart den Sicherungspfad. Die Seite lädt neu. Andere aktive Geräte aktualisieren die App bei der nächsten Synchronisierung, sobald kein Eingabefenster offen ist.

Die Installation vertraut den Veröffentlichungen des Projekts auf GitHub. Eine Prüfsumme bestätigt die Übereinstimmung mit dem veröffentlichten Paket. **Kickerboard.zip herunterladen** bleibt eine separate Option für eine manuelle Installation.

**Die Ordner bleiben am selben Platz.** Starte weiterhin über die bisherige `Start.ps1`, `Start.cmd`, `Start.sh` oder `node server.ts`. Die Grundinstallation bleibt als Startprogramm erhalten. Welche Version läuft, siehst du unter **⋯ → Über Kickerboard** und im Startfenster. Die Dateien im Hauptordner zeigen weiterhin den Stand der Grundinstallation.

| Pfad im bisherigen Kickerboard-Ordner | Inhalt |
| --- | --- |
| `data/`, `.env` | Aktuelle, weiterhin direkt genutzte Daten und Konfiguration |
| `.kickerboard/` | Versionsordner, aktive Version und Neustartstatus. Beim Verschieben der Installation mitnehmen, auch wenn der Ordner ausgeblendet ist. |
| `backups/<Zeitstempel>-v<Version>-<Kennung>/` | Eine lokale Sicherung vor jedem Versionswechsel mit `data/`, gegebenenfalls `.env` und Prüfdatei |

Halte genug Platz für das Paket, eine vollständige Sicherung und eine mögliche Wiederherstellung frei. Alte Sicherungen bleiben erhalten. Sie enthalten vertrauliche Daten einschließlich privater Schlüssel. Beschränke den Zugriff auf das Serverkonto. Kopiere wichtige Sicherungen zusätzlich auf ein anderes geschütztes Laufwerk. Externe Zertifikate außerhalb von `data` und Umgebungsvariablen des Betriebssystems musst du separat sichern.

**Bei Problemen** bleibt die bisherige Version bei Download- oder Prüffehlern aktiv. Scheitert die Sicherung, startet Kickerboard die bisherige Version wieder. Kann die neue Version die Datenbank, den Web-Build oder den Port beim Start nicht bereitstellen, stellt der Server die Sicherung und die letzte laufende Version wieder her. Dateien des fehlgeschlagenen Starts bleiben unter `.kickerboard/rollback-…` erhalten. Nach einer Unterbrechung starte den ursprünglichen Befehl erneut. Ist die Sicherung beschädigt oder fehlt Speicherplatz für die Wiederherstellung, prüfe die Meldung im Startfenster. Die automatische Rückkehr greift beim Startversuch. Später eingetragene Ergebnisse werden nicht durch ein Zurücksetzen im laufenden Betrieb überschrieben.

#### Manuell oder erstmalig von einer älteren Version wechseln

Öffne als Hauptleitung **Einstellungen → Kickerboard-Updates → Nach Updates suchen → Kickerboard.zip herunterladen** oder lade **Kickerboard.zip** von [GitHub Releases](https://github.com/dermuedejones/kickerboard/releases/latest). Die automatischen Quellcode-Archive enthalten keinen Web-Build.

1. Beende den alten Server mit Strg+C. Sichere den vollständigen Ordner `data` und eine eventuell vorhandene `.env`. Behandle beide vertraulich.
2. Entpacke die neue ZIP-Datei in einen eigenen Ordner. Lass den darin enthaltenen Ordner `node_modules` dort, er enthält die Bibliotheken für Web Push und die Zertifikatserstellung. Kopiere vor dem ersten Start den gesicherten Ordner `data` und gegebenenfalls deine `.env` neben die neue `server.ts`.
3. Starte die neue Version, unter Windows mit `.\Start.ps1`. Lade die App auf den Geräten neu. Bei unveränderter Adresse und gültiger Sitzung bleiben auch bestehende Push-Anmeldungen erhalten. Für [Zugangslinks und QR-Codes](#zugangslinks-und-qr-codes) ist keine zusätzliche Installation nötig.

Der Ordner `data` enthält die Datenbank mit Spielständen, Profilen, Galerie, Gästebuch, Reaktionen und Push-Anmeldungen sowie die Datei `admin.key` für den geheimen Admin-Link. Bei automatischem HTTPS liegen die Zertifikate und privaten Schlüssel unter `data/https`. Die Cloud-Vorschau und die lokale App haben eigene Datenbanken.

**Einstellungen → Datensicherung** exportiert eine kleinere JSON-Datei für Profile, Profil- und Turnierbilder, Turniere, Ergebnisse, Spielpläne, Turnierwertungen und die Einstellungen der Gesamtwertung. Galerie, Gästebuch, Reaktionen, Push-Anmeldungen, Zugangslinks, Sitzungen und Schlüssel sind davon ausgenommen. Das Einlesen ersetzt nach Bestätigung alle Spieler- und Turnierdaten. Galerie und Gästebuch bleiben bei gleicher Turnier-ID erhalten. Fehlt ein bisheriges Turnier in der eingelesenen Datei, werden seine Fotos, Einträge und Reaktionen gelöscht.

## Administration und Profile

- **Hauptleitung.** Über den geheimen Admin-Link im Startfenster stehen **Neues Turnier**, **Spieler** und die Einstellungen bereit. Die Hauptleitung erkennt ihre Sitzung am gelben **Admin**-Button mit Zahnrad. Auf kleinen Bildschirmen legt das Plus oben rechts ein Turnier an. Diese Sitzung gilt 24 Stunden ab Anmeldung. Über das Zahnrad kann sich die Hauptleitung abmelden.
- **Anmeldung.** Bei der Turniererstellung ist die öffentliche Anmeldung zunächst geschlossen. Mit **Anmeldung öffnen** kannst du ein Turnier bereits vor der ersten Anmeldung anlegen. Über **… → Anmeldung öffnen** oder **Anmeldung schließen** lässt sich der Zugang je Turnier umstellen. Bereits angemeldete Spieler behalten die Teilnahme. **Spieler hinzufügen** funktioniert auch während des Turniers.
- **Registrierung.** Über **Mitspielen → Registrieren** wählt jeder einen eindeutigen Benutzernamen. Spitzname und Foto sind optional. Ein vorhandenes Profil kann mit **Mitspielen** an weiteren offenen Turnieren teilnehmen. In **Mein Profil** lässt sich das Foto oder der angezeigte Spitzname ändern. Der Benutzername bleibt zur Identifizierung erhalten. Bilder werden auf dem Gerät mittig zugeschnitten und auf 320 × 320 Pixel verkleinert.
- **Sitzung verloren.** Die Spielersitzung gilt **30 Tage** im jeweiligen Browser. Nach einem Gerätewechsel oder dem Löschen von Cookies öffne deinen [Zugangslink](#zugangslinks-und-qr-codes) oder scanne deinen QR-Code. Alternativ wähle in **Mein Profil** deinen Benutzernamen und tippe auf **Profil beanspruchen**. Die Turnierleitung prüft die Identität persönlich und bestätigt oder verwirft die Anfrage unter **Spieler**. Anfragen verfallen nach 24 Stunden.
- **Mitglieder.** Die Turnierleitung kann Profile bearbeiten und noch nicht verwendete Profile löschen. **… → Teilnahme verwalten** pausiert einzelne Spieler oder holt sie zurück. Wer noch keiner Partie zugeordnet ist, kann aus dem Turnier entfernt werden. Frühere Spielergebnisse bleiben erhalten.
- **Darstellung.** Öffne oben rechts **Weitere Optionen → Darstellung**. Du erkennst das Menü am Symbol **⋯**. Wähle zwischen **Klassisch**, **Weihnachten**, **Geburtstag**, **Party**, **Neon Arcade**, **Flutlicht**, **Retro** und **Oktoberfest**. Alle acht Farbschemata gibt es in **Hell** und **Dunkel**. Über **Dunkelmodus** oder **Hellmodus** wechselst du direkt zwischen beiden Modi. Der Browser speichert deine Auswahl und übernimmt sie sofort in allen Tabs mit derselben Kickerboard-Adresse. Im Dashboard kannst du Hell oder Dunkel unabhängig von den übrigen Seiten einstellen. Auf anderen Geräten kann jeder seine eigenen Farben wählen.
- **Änderungsprotokoll.** Unter **⋯ → Über Kickerboard → Änderungsprotokoll** findest du alle Versionen seit v1.0.0. Wechsle über die Versionsliste oder die Pfeile zwischen Neuerungen, Verbesserungen und Fehlerbehebungen. Die Einträge sind auch ohne Internet lesbar.

### Seitentitel und Symbol

Öffne als Hauptleitung oder mit aktivem Admin-Modus **Einstellungen → Seitentitel & Symbol**. Der Seitentitel hat bis zu 60 Zeichen und lautet standardmäßig **Kickerboard**. Die Vorschau zeigt dir, wie Titel und Symbol in der Kopfzeile aussehen.

- **Hochladen** akzeptiert PNG, JPEG oder WebP bis 10 MB. Die App schneidet das Bild mittig auf ein Quadrat zu und erhält transparente Bereiche.
- **Generieren** schlägt eine Bildbeschreibung zum eingegebenen Titel vor. Du kannst sie anpassen. Erst **Mit OpenAI generieren** sendet die Beschreibung an OpenAI und kann Kosten verursachen. Dafür verwendet der Server den [hinterlegten Schlüssel](#openai-schlüssel-einrichten) aus `OPENAI_API_KEY`. Der Schlüssel bleibt auf dem Server.
- **Speichern** übernimmt die Änderung für alle Geräte. Titel und Symbol lassen sich einzeln oder zusammen zurücksetzen. Bereits installierte Startbildschirm-Verknüpfungen behalten manchmal das alte Symbol. Füge die Verknüpfung bei Bedarf neu hinzu.

Titel und Symbol liegen in der SQLite-Datenbank und sind in der vollständigen Sicherung beim Update enthalten. Ein JSON-Export oder -Import der Turnierdaten lässt diese Einstellungen aus.

### Zugangslinks und QR-Codes

Nur die Hauptleitung und Personen mit eingeschaltetem **Admin**-Schalter können persönliche Zugangslinks verwalten. Wer den Link oder QR-Code hat, kann sich mit dem Profil anmelden. Gib beides nur der betreffenden Person.

1. Öffne unter **Spieler** das Profil. Wähle **24 Stunden** (Standard) oder **Unbegrenzt** und tippe auf **Zugangslink erstellen**.
2. Der QR-Code erscheint automatisch mit dem Kickerboard-Symbol und dem gespeicherten Spitznamen. Fehlt der Spitzname, steht dort der Benutzername. Kickerboard erzeugt den Code lokal ohne externen Dienst.
3. Prüfe für Handys die [Netzwerkadresse](#server-starten-und-adresse-wählen). Bei HTTPS muss das Handy vor dem ersten Scan dem [Zertifikat vertrauen](#einmalig-das-lokale-zertifikat-einrichten). Lass die Person den Code scannen und den Link öffnen. Mit **QR-Code speichern** erhältst du eine PNG-Datei, mit **Kopieren** den Link.

**Willkommensseite.** Beim ersten Öffnen des QR-Codes oder des kopierten Links begrüßt dich die App mit dem Seitentitel und deinem Namen. Der Server merkt sich die Begrüßung einmal pro Spielerprofil, auch bei einem Gerätewechsel oder Ersatzlink. Über **Mein Profil → Willkommensseite** kannst du sie jederzeit wieder öffnen.

- Mit **Profil bearbeiten** änderst du dein Profilbild und legst einen Spitznamen fest. Nach dem Speichern kehrst du zur Begrüßung zurück.
- **Offene Turniere** zeigt laufende und geplante Turniere mit offener Anmeldung. Erst mit **Mitspielen** trittst du dem ausgewählten Turnier bei und öffnest seinen Spielplan. Der Scan allein meldet dich zu keinem Turnier an.
- Bei einer bestehenden Teilnahme siehst du deine nächste Partie und wie viele Spiele noch vor dir liegen. Bei mehreren laufenden Turnieren kannst du oben im Bild wechseln. **Zum Turnier** öffnet den Spielplan.
- Weiter unten erklärt **So spielst du mit** die Ergebniseingabe, Spielaufrufe und Pausen sowie die Statistik, Galerie und das Gästebuch.

Pro Profil gilt jeweils ein Link. Er lässt sich bis zum Ablauf auf dem Server mehrfach verwenden. Über **QR-Code anzeigen** rufst du den Code erneut auf.

- **Link ersetzen** → Gültigkeitsdauer wählen → **Neuen Link erstellen**. Der alte Link und sein QR-Code werden sofort ungültig.
- **Zugangslink deaktivieren** → **Deaktivieren**. Das sperrt weitere Anmeldungen über den Link und den QR-Code. Die laufende Sitzung bleibt bestehen.
- Beim Löschen des Profils oder Wechsel des Admin-Schlüssels verfallen auch unbegrenzte Links und QR-Codes.

**Gerätewechsel.** Bist du im selben Browser bereits mit diesem Profil angemeldet, bleibt deine Sitzung beim erneuten Scan erhalten. Eine Anmeldung auf einem anderen Gerät oder in einem anderen Browser ersetzt die bisherige Sitzung. Dabei erlöschen auch deren Admin-Rechte und eine offene Admin-Einladung für dieses Profil. Der QR-Code gewährt nur Spielerzugang.

### QR-Code für die Hauptleitung

**Dieser QR-Code gewährt vollen Admin-Zugriff.** Nutze ihn ausschließlich für deine eigenen Geräte. Für andere Personen gibt es [persönliche Admin-Einladungen](#mitspielen-und-gleichzeitig-verwalten).

1. Öffne als angemeldete Hauptleitung **Einstellungen → Admin-QR-Code**. Der Code erscheint sofort, auch nach dem Neuladen und ohne erneute Eingabe des Startlinks. Auf einem neuen Gerät brauchst du zur ersten Anmeldung den QR-Code oder den ursprünglichen Admin-Link. Auf dem Pi kannst du den Link mit [`kb admin-url`](#kommandozeile) im privaten Terminal abrufen.
2. Unter **Adresse für diesen QR-Code** ist die Hauptadresse vorausgewählt. Die Liste bleibt sichtbar, auch wenn du die App schon über diese Adresse geöffnet hast. Wähle zum Beispiel `kickerboard.local` oder die WLAN-Adresse des Pi. Bei HTTPS muss das Zertifikat die gewählte Adresse abdecken. Die Auswahl ändert nur den angezeigten Code. Die gespeicherte Hauptadresse bleibt erhalten.
3. Scanne den Code mit einem zweiten Gerät im vertrauten Netzwerk. Verwende möglichst [HTTPS](#https-im-heimnetz-ohne-dns). Das Gerät erhält eine Sitzung für 24 Stunden. Ist bereits ein Spielerprofil angemeldet, fragt Kickerboard vor dem Wechsel nach.
4. Über **QR-Code speichern** erhältst du eine PNG-Datei. Verwahre sie wie ein Passwort. Der Dialog schließt sich beim Verlassen des Tabs oder nach fünf Minuten. Der Code bleibt für weitere Anmeldungen gültig, solange seine Adresse erreichbar ist und du ihn oder den Admin-Schlüssel nicht widerrufst.

**QR-Code widerrufen → Jetzt widerrufen** sperrt sämtliche Kopien dieses Codes auf allen Adressen. Bereits darüber angemeldete Geräte werden abgemeldet, gegebenenfalls auch dein aktuelles Gerät. Sitzungen über den ursprünglichen Startlink bleiben bestehen. Mit **Neuen QR-Code erstellen** erzeugst du einen neuen Zugang. Der Browser rendert die QR-Bilder lokal. Der Server sendet den ursprünglichen Admin-Schlüssel dafür nie an den Browser.

**Wichtig bei älteren Ausdrucken** · Bis einschließlich v1.9.6 enthielten Admin-QR-Codes den ursprünglichen Admin-Link. Diese Kopien funktionieren nach dem Widerruf des neuen QR-Codes weiter. Um sie ungültig zu machen, [wechsle den Admin-Schlüssel](#erster-start-und-wlan). Das beendet auch alle Admin-Sitzungen und macht persönliche Zugangslinks ungültig.

### Mitspielen und gleichzeitig verwalten

Ein persönlicher Admin-Link ergänzt eine bestehende Spielersitzung. Die Person behält ihr Profil, ihre Turnierteilnahmen und ihre Push-Anmeldung. Nur die Hauptleitung mit dem geheimen Link aus dem Startfenster kann solche Links erstellen und Admin-Zugriff entziehen.

1. Verbinde das Spielerprofil auf dem Gerät, mit dem die Person mitspielen möchte. Wenn du selbst mitspielen und verwalten möchtest, öffne für die Hauptleitung ein eigenes Browserprofil oder ein privates Fenster. So bleibt deine normale Spielersitzung erhalten.
2. Öffne als Hauptleitung **Spieler** und wähle das betreffende Profil. Wähle im gelb markierten Bereich **Admin-Link erstellen** und dann **Admin-QR-Code anzeigen** oder **Kopieren**. Die Person kann den Code mit dem bereits angemeldeten Gerät scannen. Mit **QR-Code speichern** erhältst du dieselbe Einladung als PNG. Gib sie nur an diese Person weiter.
3. Öffne den persönlichen Admin-Link innerhalb von **15 Minuten** im Browser mit dem passenden Spielerprofil. Bei einer installierten App oder einer anderen WLAN-Adresse kannst du ihn direkt unter **Mein Profil → Admin-Link einlösen** einfügen. Der Link funktioniert einmal. Beim falschen Profil bleibt der Link ungenutzt. Ein neu erstellter Admin-Link ersetzt den vorherigen.
4. Oben erscheint der eingeschaltete **Admin**-Schalter. Gelb markierte Bedienelemente helfen beim Unterscheiden von Verwaltung und Spielbetrieb. Dein Profil, deine Benachrichtigungen, **Pause starten** und die eigene Ergebniseingabe bleiben erreichbar. Schalte **Admin** aus, um die Verwaltung auszublenden und die Admin-Aktionen auf dem Server für die Sitzung zu sperren. Der Schalter bleibt zum Wiedereinschalten sichtbar. Die Wahl gilt auch nach dem Neuladen und für andere Tabs derselben Sitzung.

**Umfang und Widerruf.** Der Zugriff umfasst die Verwaltung aller Turniere, Spieler, Einstellungen und Beiträge dieser Installation. Vergib ihn nur an Personen, denen du diese Aufgaben anvertraust. Unter **Spieler** sieht die Hauptleitung, welche Profile einen offenen Link oder Admin-Zugriff haben. Über **Admin-Link zurückziehen** oder **Admin-Zugriff entziehen** kann sie beides jederzeit beenden. Das Spielerprofil bleibt verbunden.

Die Berechtigung gilt bis zum Ende der aktuellen Spielersitzung. Durch Abmelden, Profilübernahme auf einem anderen Gerät oder Zurücksetzen des geheimen Admin-Schlüssels erlischt sie. Anschließend ist für die Verwaltung ein neuer persönlicher Admin-Link nötig. Ein normaler **Zugangslink** stellt nur den Spielerzugang wieder her.

### Spielerrechte und Vorlagen

Einzelne Aufgaben kannst du ohne Admin-Link freigeben. Im aktiven Admin-Modus darfst du die Zusatzrechte anderer Spieler bearbeiten.

1. Öffne **Spieler → Rechte verwalten** (auf dem Handy **Rechte**). Suche nach Name oder Spitzname. Über **Mit Zusatzrechten** findest du alle Profile mit Freigaben. Alternativ öffne das Spielerprofil und wähle **Rechte verwalten**.
2. Wähle eine Vorlage und passe die Schalter nach Bedarf an. Für Zertifikate kannst du zwischen **Keine**, **Eigenes** und **Alle** wählen.
3. Tippe auf **Rechte speichern**. Die Änderungen erscheinen nach wenigen Sekunden auch auf verbundenen Geräten. Falls jemand die Rechte gleichzeitig geändert hat, prüfe mit **Neu laden** zuerst den neuen Stand.

| Vorlage | Freigaben |
|---|---|
| Standard | Entfernt alle Zusatzrechte. Die normalen Spielerrechte und die allgemeinen Freigaben im Turnier bleiben erhalten. |
| Eigenes Zertifikat | Nur das eigene Spielerzertifikat drucken oder als PDF herunterladen |
| Druckservice | Alle Zertifikate, Spielergebnisse, Ranglisten und Turnierbögen |
| Turnierhilfe | Auch fremde offene Partien live zählen und das erste Ergebnis eintragen, Spiele einschieben und Pausen anderer Spieler beenden |
| Alle Zusatzrechte | Druckservice und Turnierhilfe zusammen. Die Verwaltung von Profilen, Turnieren und Einstellungen bleibt der Turnierleitung vorbehalten. |

Die **Turnierhilfe** gilt in allen laufenden Turnieren, an denen die Person teilnimmt. **Spiele einschieben** funktioniert dort auch dann, wenn die allgemeine Freigabe im Turnier aus ist. Die **Druckrechte** gelten für die gesamte Installation. Wer einem Turnierbogen Tabellen anhängen soll, braucht zusätzlich **Ranglisten**. Die Rechte steuern die Druckvorlagen und PDF-Downloads der App. Öffentlich sichtbare Seiten lassen sich weiterhin über den Browser ausdrucken.

Spieler finden ihre Freigaben unter **Mein Profil → Meine Zusatzrechte**. Sie gelten auch bei ausgeschaltetem Admin-Modus und nach einer erneuten Anmeldung mit demselben Profil. Gib persönliche Zugangslinks und QR-Codes deshalb nur an die richtige Person weiter. Durch **Standard → Rechte speichern** entziehst du alle Zusatzrechte. Ein separater Admin-Zugang bleibt davon unberührt.

Kickerboard speichert die Freigaben in der lokalen Datenbank. Die vollständige Datensicherung enthält sie, der JSON-Export der Turnierdaten enthält sie nicht. Wenn du das Profil löschst oder den geheimen Admin-Schlüssel wechselst, werden die zugehörigen Freigaben entfernt.

### Wenn die Admin-Funktionen fehlen

Ein Spieler darf den ersten Spielstand einer eigenen offenen Partie eintragen. Mit **Ergebnisse eintragen** gilt das auch für fremde Partien im eigenen Turnier. Zum Ändern oder Entfernen eines gespeicherten Ergebnisses brauchst du den aktiven Admin-Modus.

- **Admin-Schalter sichtbar, aber aus.** Schalte ihn oben wieder ein. Alle Tabs für dieselbe Adresse im selben Browserprofil nutzen dieselbe Sitzung. Auch ein anderer Tab kann den Modus umschalten.
- **Zahnrad der Hauptleitung verschwunden.** Öffne den geheimen Admin-Link aus dem Startfenster erneut. Prüfe, ob du dieselbe Serveradresse und dasselbe Browserprofil verwendest. Für `localhost` und die LAN-IP speichert der Browser getrennte Cookies.
- **Spielerprofil mit Admin-Zugriff.** Wenn der Schalter fehlt, prüfe, ob noch das richtige Profil verbunden ist. Bei entzogenem oder abgelaufenem Zugang muss die Hauptleitung einen neuen persönlichen Admin-Link ausstellen.

Bevor ein Spielerlink den Admin-Zugang ersetzt oder der Hauptleitungslink ein Spielerprofil abmeldet, erscheint **Zugang wechseln?**. Mit **Abbrechen** behältst du die Sitzung und der Spielerlink bleibt bis zu seinem Ablauf gültig. Für getrennte Rollen verwende zwei Browserprofile. Ein zweiter Tab genügt dafür nicht.

## Druckvorschau und PDF

Im **Admin-Modus** oder mit dem passenden [Druckrecht](#spielerrechte-und-vorlagen) öffnet das Druckersymbol zuerst eine A4-Vorschau. Mit der Lupe vergrößerst du die Seite. Bei mehreren Seiten blätterst du mit den Pfeilen. **Drucken** öffnet den Druckdialog des Geräts. **PDF herunterladen** speichert alle Seiten der Vorschau als eine Datei. Die PDF entsteht im Browser auf deinem Gerät, ohne zusätzlichen Dienst.

| Dokument | Wo öffnen | Was steht auf dem Ausdruck? |
|---|---|---|
| Spielerzertifikat | **Spieler → Zertifikat** oder **Spielerstatistik → Spielerzertifikat** | Aktuelles Datum, Foto oder Initialen, Name, Spitzname, Statistik, Sinnspruch und Platz für eine Unterschrift |
| Spielergebnis | **Alle Spiele** beim gespeicherten Ergebnis oder **Ergebnis bearbeiten** | Turnier, Runde oder Gruppe, Datum, Teams, Endstand und Unterschriftsfelder |
| Rangliste | **Ranglisten → Drucken** oder Druckersymbol an der Turniertabelle | Die ausgewählte Wertung mit den aktuellen Filtern für Turnier, Spielform und Zeitraum |
| Turnierbogen | **Turnierdetails → Turnierbogen drucken**, im Admin-Modus auch in den **Turnieroptionen** | Alle Spiele inklusive Zusatzspielen, Tore und Ergebnisse. Offene Spiele haben Platz für handschriftliche Ergebnisse. |

Beim **Spielerzertifikat** kannst du ein Turnier oder die Gesamtwertung auswählen. Das Beispielturnier zählt nur in seiner eigenen Wertung. **Neuer Spruch** wechselt zufällig durch 50 Kicker-Sprüche. Jeder kommt einmal vor, bevor neu gemischt wird. Mit dem Pfeil daneben holst du den vorherigen Spruch zurück.

Beim **Turnierbogen** beschränkt **Nur Spiele mit Ergebnis** die Liste auf abgeschlossene Partien. Über **Tabellen anhängen** wählst du die Spielerwertung und bei klassischen Turnieren auch die Gruppentabellen dazu. Der Turniersieg im Finale steht separat auf dem Bogen.

Die Vorschau behält den Stand vom Öffnen bei. Öffne sie erneut, wenn zwischenzeitlich Ergebnisse eingetragen wurden. Die App speichert weder die PDF noch die Spruchauswahl im Turnier.

## Ablauf und Planung

Der Feierabend-Cup ist ein Beispiel mit offener Anmeldung. Seine Ergebnisse zählen ausschließlich in seiner eigenen Turniertabelle. Unter **Ranglisten → Turnier filtern** kannst du ihn gezielt auswählen. Unter **Einstellungen → Beispieldaten entfernen** lässt er sich löschen. Wenn du einen Beispielspieler in ein eigenes Turnier aufnimmst, bleibt sein Profil nach dem Entfernen der Demo erhalten.

Wähle unter **Neues Turnier** den Namen, das Datum und die Turnierart. Ein Tagesturnier verwendet in allen Runden dasselbe Datum. Bei einem mehrtägigen Turnier kann jede manuelle Runde ein eigenes Datum haben. Spiele benötigen mindestens zwei aktive Teilnehmer. Die Kombinationen Einzel gegen Einzel, Einzel gegen Doppel und Doppel gegen Doppel sind möglich.

Über **Turniere** kommst du aus **Spieler** und **Ranglisten** direkt zum zuletzt geöffneten Turnier zurück. Tippe dort erneut auf **Turniere**, um alle Turniere zu sehen. Die Auswahl bleibt in diesem Tab auch beim Neuladen erhalten. Der Turnierfilter in den Ranglisten ändert sie nicht. Wenn noch kein Turnier ausgewählt ist oder es gelöscht wurde, öffnet sich die Turnierliste.

Auf dem Handy bleiben **Turniere**, **Spieler** und **Ranglisten** oben sichtbar. Tippe auf den **Turniernamen**, um die **Turnierdetails** zu öffnen. Hier kannst du das **Dashboard** starten, **Turnier wechseln** wählen und auf das Turnier reagieren. In der Turnierliste öffnet das **Info-Symbol** dieselben Details.

Über **Mitspielen** kannst du einem offenen Turnier beitreten. Wenn du mitspielst, tippe oben auf dein **Profilbild** für **Pause starten**, **Wieder mitspielen** oder **Mein Profil**. Während einer Pause erscheint ein Pausensymbol am Profilbild.

Auf dem PC öffnet der **Turniername** die Turnierauswahl und das **Info-Symbol** die Turnierdetails. Auf beiden Geräten enthalten die Details den vollständigen Namen, Bild und Beschreibung, Turnierart, Datum und die laufend aktualisierte Statistik.

Im **Admin-Modus** siehst du die Statistik zusätzlich in der Turnierliste. Unter **Turniere** öffnet **⋯** rechts in der Zeile die **Turnieroptionen**. Im geöffneten Turnier auf dem Handy findest du sie über das Reglersymbol neben der Navigation. Wenn du gleichzeitig mitspielst und das Turnier leitest, bleiben der Admin-Schalter neben deinem Profil und **Einstellungen** und **Neues Turnier** im Menü **⋯** oben rechts erreichbar.

Die Navigation unten bleibt erreichbar, auch wenn du durch eine lange Warteschlange scrollst. Im freien Spiel öffnet **Tabelle** die ausführliche Live-Tabelle über der aktuellen Ansicht. Über **×** kommst du zur gleichen Stelle zurück. In der klassischen Gruppenphase findest du die Gruppentabellen unter **Spielplan → Tabellen**.

Die Statistik zählt alle Teilnehmer einschließlich pausierender Spieler. Für Spiele und Tore zählen nur Partien mit eingetragenem Ergebnis. Ein 5:3 bringt also ein Spiel und acht Tore, auch im Doppel. Fotos und Gästebucheinträge stammen aus der jeweiligen Turniergalerie. Die Zahl der Reaktionen umfasst alle Emojis auf dem Turnier, seinen Spielen, Fotos und Gästebucheinträgen. Unter **Turnierreaktionen** siehst du auf dem Handy nur die Reaktionen auf das Turnier selbst.

Unter **Weitere Optionen → Layout** wählst du die Ansicht für diesen Browser. **Standard** zeigt eine Karte pro Spiel. **Fokus** hebt die aktuelle Partie im freien Spiel hervor. **Kompakt** zeigt mehr Spiele auf einmal und verschiebt die Navigation auf breiten Bildschirmen nach links. Die Wahl hat keinen Einfluss auf die anderen Geräte, die Reihenfolge oder die Wertung.

### Spieler wieder aktivieren

Im Admin-Modus oder mit dem Zusatzrecht **Pausen beenden** siehst du oben im **Spielplan**, wer pausiert. Tippe beim gewünschten Namen auf **Aktivieren**. Wenn mehr als zwei Spieler pausieren, öffne zuerst die Liste. Die Änderung gilt sofort für dieses Turnier, auch wenn du als Turnierleitung kein eigenes Spielerprofil hast.

Verschobene Partien sind wieder spielbar, sobald alle Beteiligten aktiv sind. Wenn du als Turnierleitung einen Spieler reaktivierst, bleibt ein Spiel mit laufendem Torzähler am Tisch. Dauerhaft übersprungene Spiele bleiben im Verlauf. Unter **Turnieroptionen → Teilnahme verwalten** kannst du weiterhin mehrere Pausen auf einmal ändern und mit **Speichern** bestätigen.

### Spiele spontan einschieben

Die Turnierleitung kann in jeder Turnierart Spiele einschieben, auch vor der ersten Auslosung. Um diese Funktion für alle Teilnehmer mit Spielerprofil freizugeben, aktiviere **Spieler dürfen Spiele einschieben** beim Erstellen oder unter **Turnieroptionen → Turnier & Spielplanung**. Die Freigabe ist pro Turnier standardmäßig aus. Wenn du sie zurücknimmst, bleiben bereits eingeschobene Spiele erhalten.

1. Tippe oben im **Spielplan** auf **Spiel einschieben**. Du kannst auch eine Partie für andere Spieler organisieren. Für die Ergebniseingabe gelten weiterhin die bisherigen Rechte.
2. Wähle **1 gegen 1**, **1 gegen 2** oder **2 gegen 2** und besetze beide Teams mit aktiven Teilnehmern. Jeder Spieler kann nur einen Platz belegen. Über **Seiten tauschen** kannst du auch das Doppel links aufstellen.
3. Tippe auf **Als Nächstes einplanen**. Die neue Partie steht vorne. Werden für die laufende Partie schon Tore gezählt, spielt ihr diese zuerst zu Ende. Die bisherigen Paarungen behalten ihre Reihenfolge und ihre Nummern.

Bei mehreren Zusatzspielen kommt das zuletzt eingeschobene zuerst. Unter **Alle Spiele** findest du sie im Filter **Zusatzspiele** mit eigenen Nummern wie **Z1** und **Z2**. Für Pausen gilt die Einstellung des Turniers. Beendest du eine Runde, werden ihre noch offenen Zusatzspiele ebenfalls abgesagt.

Die Ergebnisse zählen für die persönlichen Ranglisten, Begegnungsbilanzen und Statistiken. Das Spiellimit der Automatik, die Titelverteidigung bei **König des Tisches**, die Gruppentabellen und der Playoff-Baum bleiben unverändert.

### Offene Spiele löschen

Tippe bei einem offenen oder verschobenen Spiel auf den **Papierkorb**. Prüfe im Dialog die beiden Seiten und bestätige mit **Spiel löschen**. Die Partie und ihre Reaktionen verschwinden dauerhaft für alle. Die übrigen Spiele behalten ihre Reihenfolge.

Die Turnierleitung und alle Teilnehmer des Turniers können auch Partien anderer Spieler löschen. Das gilt auch während einer eigenen Pause und unabhängig von der Freigabe für „Spiel einschieben“. Gäste haben keinen Zugriff.

- **Playoff-Spiele** sind immer geschützt. In der Gruppenphase zählen nur die verbleibenden Ergebnisse. Ein gelöschtes Spiel vergibt keinen Sieg und keine Punkte.
- **Spiele mit Live-Toren oder einem Ergebnis** bleiben erhalten. Hat inzwischen jemand ein Tor eingetragen oder den Plan geändert, prüfe den aktuellen Spielplan erneut.
- **Automatische Warteschlange** – Bei laufender Planung kann hinten ein neues Spiel nachrücken. Bei pausierter Planung geschieht das erst nach dem Fortsetzen.

### Klassisches Turnier mit Gruppen und Playoffs

1. Wähle **Neues Turnier → Gruppen & Playoffs**. Der Modus funktioniert bei Tages- und mehrtägigen Turnieren. Wähle **Einzel**, **Feste Doppel** oder **Einzel & Doppel**. Lege die Anzahl der Gruppen und unter **Weiter pro Gruppe** die Zahl der Qualifikationsplätze fest.
2. Wähle Spieler aus oder öffne die Anmeldung und tippe auf **Turnier erstellen**. Bis zum Start kannst du Spieler hinzufügen und die Einstellungen ändern. Wer sich selbst anmelden möchte, wählt **Mitspielen**.
3. Öffne **Gruppen auslosen**. Bei **Einzel & Doppel** kannst du hier die Zahl der Doppel festlegen. Mit **Neu mischen** erhältst du eine neue Auslosung. Tippe zwei Namen an, um ihre Plätze zu tauschen, auch zwischen verschiedenen Gruppen. Prüfe die Teams und wähle **Gruppenphase starten**. Damit schließt die Anmeldung. Die Teams bleiben bis zum Finale zusammen.
4. In jeder Gruppe spielt jede Seite einmal gegen jede andere. Kickerboard wechselt bei der Spielplanung zwischen den Gruppen. Trage wie gewohnt die Tore ein. Die Tabelle markiert die Qualifikationsplätze. Am Handy wechselst du über **Spiele** und **Tabellen** zwischen den Ansichten. Pausierte Spieler behalten ihre Spiele, die bis zur Rückkehr warten.
5. Sobald alle Gruppenspiele gewertet sind, zeigt **Playoffs ansehen** den K.-o.-Baum. Die Turnierleitung bestätigt den Start jeder K.-o.-Runde. Tippe zum Eintragen auf eine freigegebene Begegnung im Baum oder im Spielplan. Die Sieger erreichen die nächste Runde. Nach dem Finale steht der Turniersieger fest. Wähle **Turnier beenden**, um das Ergebnis zu sichern.

**Beispiel mit acht Spielern.** Bei zwei Vierergruppen und zwei Qualifikationsplätzen pro Gruppe gibt es zwölf Gruppenspiele. Im Halbfinale spielt der Erste aus A gegen den Zweiten aus B und der Erste aus B gegen den Zweiten aus A. Mit dem Finale sind es 15 Spiele.

**Wertung und Freilose.** Ein Sieg bringt drei Punkte, eine Niederlage null. Bei Punktgleichheit zählen nacheinander Tordifferenz, erzielte Tore und die ursprüngliche Reihenfolge der Auslosung in der Gruppe. Für die Setzliste kommen erst alle Gruppenersten, dann alle Zweiten usw., jeweils in Gruppenreihenfolge. Der Baum vermeidet frühe Wiederholungen von Gruppenduellen, soweit es die Setzliste zulässt. Bei ungerader oder unvollständiger Feldgröße erhalten die höchstgesetzten Teilnehmer Freilose. Ein Freilos erzeugt kein Spiel und keine Punkte. Alle tatsächlich gespielten Partien zählen zusätzlich für die persönliche Turnierwertung und die turnierübergreifenden Ranglisten. Den Titel entscheidet das Finale.

**Korrekturen.** Die Turnierleitung kann auch nach Turnierende Ergebnisse ändern. Bei früheren Phasen prüft Kickerboard, ob alle späteren Paarungen unverändert bleiben. Eine Änderung, die etwa andere Teams für das Halbfinale qualifizieren würde, wird abgelehnt. Entfernen kannst du Ergebnisse nur in der letzten gestarteten Phase. Solange eine neue Phase noch kein Ergebnis hat, kannst du sie unter **… → [Phase] zurücknehmen** entfernen. Entfernst du das Finalergebnis eines abgeschlossenen Turniers, wird das Turnier nach Bestätigung wieder geöffnet. Nach dem erneuten Eintragen kannst du es wieder beenden.

**Größe.** Möglich sind 1 bis 16 Gruppen mit jeweils mindestens zwei Seiten und 1 bis 8 Qualifikationsplätzen je Gruppe. Insgesamt brauchen die Playoffs 2 bis 64 Teilnehmer oder Teams. Die Gruppen unterscheiden sich höchstens um eine Seite. Es sind bis zu 4.096 Gruppenspiele möglich. Bei mehreren Turniertagen gilt für die Wertung jeweils das Startdatum der Phase.

### Playoffs im Vollbild

Öffne **Spielplan → Playoffs**. Das Vollbildsymbol am K.-o.-Baum zeigt das Turnier auf der ganzen Fläche. Falls der Browser kein echtes Vollbild unterstützt, füllt der Baum den Tab aus. Über dasselbe Symbol oder **Esc** kehrst du zurück. Die Berechtigungen zum Eintragen und Korrigieren von Ergebnissen bleiben erhalten.

- Bei **acht festen Doppeln** mit je vier Qualifikationsplätzen in zwei Gruppen spielen alle 16 Personen nach der Gruppenphase im Viertelfinale weiter. Es folgen vier Viertelfinalspiele, zwei Halbfinalspiele und das Finale.
- **Einpassen** zwischen Minus und Plus zeigt den ganzen Baum. Bei großen Turnieren werden die Namen in der Übersicht klein. Vergrößere den gewünschten Bereich mit **+** und verschiebe den Baum per Maus, Wischgeste oder Scrollrad. **Zur Runde** springt direkt zu einer Phase. Auf schmalen Handys steht zunächst die aktuelle Runde im Mittelpunkt.
- Die Sieger rücken nach Bestätigung des Ergebnisses in die nächste Runde. Nach dem Finale führt der goldene Weg vom ersten K.-o.-Spiel des Siegerteams zum Pokal. Bei reduzierter Bewegung entfällt die Animation.

### Freies Spiel

Im Modus **Freies Spiel** kannst du manuelle Runden, die fortlaufende Warteschlange, König des Tisches oder Herausforderungen auswählen. Vor der ersten Runde kannst du unter **… → Turnier & Spielplanung** auch zwischen den beiden Turniermodi wechseln.

**Spielplanung** kannst du bei der Erstellung und später unter **… → Turnier & Spielplanung** ändern. Strategie und Spielform gelten für neue Ziehungen. Würde eine neue Pausenregel verschobene Spiele überspringen oder ein neues Limit die Runde sofort beenden, zeigt dir Kickerboard vor dem Speichern die Anzahl der betroffenen Spiele. Mit **Zurück** kannst du deine Eingaben weiter bearbeiten. Erst **Trotzdem speichern** übernimmt die Änderung.

### Tore live zählen

1. Öffne bei der ersten spielbereiten Partie des Turniers **Ergebnis eintragen → Live zählen**. Die Beteiligten und die Turnierleitung können zählen. Alle anderen sehen den Zwischenstand im Spielplan, unter **Alle Spiele** und auf dem Dashboard.
2. Tippe bei jedem Tor auf die jeweilige Seite. **Seiten tauschen** dreht nur deine Ansicht. **Tor zurück** nimmt das letzte Tor für alle zurück. Wenn zwei Geräte gleichzeitig zählen, akzeptiert der Server nur die erste Eingabe für denselben Stand. Vergleiche bei einer Warnung die Torfolge mit dem tatsächlichen Spielstand.
3. Beim fünften Tor stoppt der Zähler. Prüfe den Endstand und bestätige ihn. Auch das fünfte Tor kannst du vorher zurücknehmen. Erst das bestätigte Ergebnis zählt für die Wertung und löst gegebenenfalls die nächste Partie aus.

Der Zwischenstand bleibt beim Schließen des Fensters und bei einem normalen Serverneustart erhalten. Wechselt die Partie am Tisch durch eine Pause, eine neue Auslosung oder das Rundenende, verfällt der unbestätigte Stand. Behalte beim Neuauslosen das erste Spiel, wenn dort bereits gespielt wird.

Du kannst auch direkt **Endstand** wählen. Falls du schon Tore gezählt hast, nimm sie vorher mit **Tor zurück** zurück. Für alle übrigen Partien bleibt die direkte Ergebniseingabe verfügbar.

### König des Tisches

Wähle unter **Neues Turnier → Freies Spiel → Spielplanung** die Option **König des Tisches**. Starte die Runde mit mindestens zwei aktiven Personen im Einzel oder vier im Doppel. Es gibt jeweils nur eine offene Partie. Nach dem Ergebnis bleibt die Siegerseite am Tisch, im Doppel als Team. Wartende haben Vorrang vor einer direkten Revanche.

- **Längste Wartezeit zuerst** berücksichtigt, wer am längsten nicht gespielt hat. **Wenigste Einsätze zuerst** gibt Personen mit weniger Spielen Vorrang.
- Die Pausenregel bestimmt, ob eine angesetzte Partie auf die Rückkehr wartet oder übersprungen wird. Beim Überspringen zieht die App zwei neue Seiten, falls jemand von der Siegerseite pausiert.
- Du kannst die Planung pausieren, fortsetzen und mit einem Spiel- oder Zeitlimit versehen. Eine Ergebniskorrektur ändert die bereits angekündigte Paarung erst, wenn du **Neu auslosen** wählst.

### Herausforderungen

Wähle unter **Neues Turnier → Freies Spiel → Spielplanung** die Option **Herausforderungen**. Aktive Teilnehmer wählen im Spielplan einen Gegner und tippen auf **Herausfordern**. Nur die eingeladene Person kann mit **Annehmen** ein gewertetes Einzel starten. Sie kann auch ablehnen. Der Absender kann die Einladung zurückziehen, die Turnierleitung kann sie aufheben.

Pro Turnier kann eine Einladung oder ein Spiel offen sein. Eine Spielerpause vor der Zusage hebt die betreffende Einladung auf. Nach der Zusage wartet die Partie bei einer Pause auf die Rückkehr. Sobald das Ergebnis feststeht, ist der Tisch für die nächste Einladung frei.

Beende vor dem Wechsel zu oder aus einem der beiden neuen Modi die laufende Planung und schließe offene Spiele oder Einladungen ab. Bei **König des Tisches** und **Herausforderungen** findest du entfernte Ergebnisse unter **Alle Spiele → Ergebnis entfernt**. Du kannst sie dort erneut eintragen, ohne die nächste Partie zu verdrängen.

### Mehrere Spiele in einer Runde

1. Wähle **Runden manuell starten** als Spielplanung. Öffne **Spielplan → Neue Runde** oder **Runde auslosen**. Bei einem neuen Turnier mit Spielern erscheint die Auslosung direkt.
2. Trage oben bei **Spiele pro Runde** die Gesamtzahl von 1 bis 100 ein oder tippe auf **5**, **10** oder **20**. Die Vorschau zeigt sofort alle Paarungen in Spielreihenfolge. Mit zwei Personen und der Zahl **12** entstehen zwölf Einzel in derselben Runde. Bei vier Personen und der Spielform **Doppel** wechseln nach Möglichkeit Partner und Gegner.
3. **Auto** oder ein leeres Feld plant höchstens einen Einsatz pro Person. Wenn du eine Zahl angibst, kann jede Person mehrfach antreten. Pausierte Spieler setzen aus. Wähle die Strategie und die Spielform. **Neu auslosen** erstellt einen neuen Vorschlag mit derselben Spielanzahl.
4. Über die Namensfelder kannst du Plätze tauschen, zweite Spieler ergänzen oder aus einem Doppel entfernen. Über den Papierkorb entfernst du eine geplante Partie. Prüfe die Vorschau und wähle **Runde starten** oder beim Anlegen eines Turniers **Turnier starten**.
5. Die Runde zeigt den Fortschritt. **Nur offene** filtert auf spielbare Partien. Unter **Paarungen bearbeiten** kannst du die Anzahl ändern, solange noch offene Partien vorhanden sind. Die neue Zahl gilt für die gesamte Runde. Gespielte, verschobene und übersprungene Partien zählen mit und bleiben erhalten. Die offenen Paarungen werden bei einer neuen Auslosung ersetzt.

### Runde beenden und offene Spiele absagen

Wähle im **Spielplan** als Turnierleitung **Runde beenden**. Bei manueller Planung gilt das für die ausgewählte Runde. Prüfe die Rundennummer und die Zahl der betroffenen Spiele und bestätige. Kickerboard sagt alle offenen und verschobenen Partien dieser Runde ab, auch außerhalb der sichtbaren Warteschlange. Gespielte Ergebnisse und bereits übersprungene Partien bleiben erhalten.

Mit **Runde starten** endet auch die unmittelbar vorherige Runde, falls sie noch läuft. Die Vorschau weist auf ausstehende Spiele hin. Solange du die neue Auslosung nur ansiehst, änderst oder abbrichst, bleibt die bisherige Runde unverändert.

Unter **Alle Spiele → Spielstatus → Abgesagt** findest du die abgesagten Partien. Sie bleiben im Verlauf, zählen weder für Elo noch als Einsatz und lösen keinen Spielaufruf aus. Auch nach einer Spielerpause kommen sie nicht zurück.

### Ergebnis korrigieren oder erneut eintragen

1. Öffne im Admin-Modus **Alle Spiele** und tippe auf den Spielstand. Dort findest du auch gespielte Partien, die bereits aus der Warteschlange verschwunden sind. Bei mehreren Runden hilft dir die Nummer **#** im Eingabefenster, die Partie mit der Zeile im Verlauf abzugleichen. Über **Zuletzt** oberhalb der Warteschlange öffnest du den letzten Spielstand der Runde direkt.
2. Wähle direkt den richtigen Endstand und speichere ihn. Du kannst einen Spielstand auch in einer beendeten Runde oder einem abgeschlossenen Turnier korrigieren. Die App aktualisiert die Wertungen auf allen Geräten.
3. Um einen Spielstand zu löschen, bestätige **Ergebnis entfernen → Entfernen**. Über **Erneut eintragen** in der Meldung kannst du dieselbe Partie sofort wieder öffnen. Bei manueller Planung oder einer normalen Warteschlange wird eine laufende Partie ohne pausierte Spieler wieder **Offen**. Bei abgeschlossenen Runden, beendeten Turnieren oder pausierten Spielern im freien Spiel findest du sie unter **Alle Spiele → Spielstatus → Ergebnis entfernt**. Tippe auf **Eintragen**. Die Runde bleibt geschlossen und es erfolgt kein neuer Spielaufruf.
4. Ältere Versionen haben manche Partien beim Entfernen eines Ergebnisses als **Abgesagt** oder **Übersprungen** gespeichert. Prüfe unter **Alle Spiele**, welche Partie tatsächlich gespielt wurde. Über **Nachtragen** kannst du ihr Ergebnis erfassen. Das geht auch bei **Verschoben**. Ohne Eingabe bleiben solche Partien ungewertet.

Endet eine Runde während der Bestätigung, bleibt das Ergebnis erhalten. Öffne die Partie erneut und prüfe den aktuellen Stand. Bei **Gruppen & Playoffs** gelten die oben beschriebenen Regeln für spätere Paarungen und das Finale.

### Fortlaufende Warteschlange

Wähle unter **Spielplanung** die **Fortlaufende Warteschlange**. Bestimme mit **Vorschau**, wie viele Spiele gleichzeitig in der Warteschlange stehen sollen. Möglich sind 1 bis 50, voreingestellt sind 5.

- **Runde starten** legt eine Runde an und füllt die Warteschlange. Nach jedem Ergebnis ergänzt der Server die fehlenden Spiele in derselben Runde. Eine fortlaufende Runde kann auch mehr als 100 Spiele umfassen.
- **Pausieren** unterbricht das Auslosen und die Zeitmessung. Spieler können die vorhandenen Partien weiter spielen und werten. **Fortsetzen** füllt die Warteschlange in derselben Runde auf. Die Pause bleibt auch nach dem Schließen des Browsers oder einem Serverneustart erhalten.
- **Runde beenden** stoppt die Automatik und sagt die übrigen Partien der Runde ab. Das funktioniert auch bei pausierter Spielplanung.
- **Limits** beenden die Runde automatisch. Das Zeitlimit zählt die Minuten ab Rundenstart ohne Pausen der Spielplanung. Das Spiellimit ist erreicht, sobald im gesamten Turnier entsprechend viele Ergebnisse vorliegen. Offene und verschobene Partien reservieren Plätze beim Nachfüllen. Abgesagte und übersprungene Partien zählen nicht mit. 0 bedeutet unbegrenzt. Beim Erreichen eines Limits werden alle ausstehenden Partien der aktuellen Runde abgesagt. Der Server lehnt verspätete Ergebnisse auch bei bereits geöffnetem Eingabefenster ab.

### Warteschlange nach einem Beitritt neu auslosen

1. Warte, bis der neue Spieler in der Turniertabelle erscheint. Öffne als Turnierleitung **Spielplan → Neu auslosen**. Das funktioniert in einer laufenden oder pausierten Runde.
2. Prüfe die Liste der aktiven Spieler und die Anzahl der neuen Paarungen. Die Auslosung umfasst alle offenen Spiele der aktuellen Runde, auch jene außerhalb der sichtbaren Vorschau. Die eingestellte Spielform und Strategie bleiben gültig. Bei gleich vielen Einsätzen haben bisher unberücksichtigte Spieler Vorrang.
3. Läuft das erste Spiel bereits, wähle **Erstes Spiel behalten**. Verschobene Spiele bleiben standardmäßig reserviert. Mit **Verschobene Spiele einbeziehen** ersetzt du auch diese Paarungen. Pausierte Spieler setzen bei der Auslosung aus.
4. Bestätige mit **Neu auslosen**. Auf allen Geräten erscheint die aktualisierte Warteschlange. Gespeicherte Ergebnisse, übersprungene Spiele, frühere Runden und die Zeitmessung bleiben erhalten. Eine pausierte Runde bleibt pausiert. Falls in der Zwischenzeit jemand ein Ergebnis einträgt, bricht die App die Auslosung ab. Prüfe den aktualisierten Spielplan und starte sie bei Bedarf erneut.

### Wechsel zur manuellen Planung

Wähle **… → Turnier & Spielplanung → Runden manuell starten → Speichern**. Dabei stoppt die Automatik. Jede bisher gestartete Runde bleibt mit ihren Ergebnissen und offenen Spielen erhalten. Wenn du die offenen Spiele noch austragen möchtest, wechsle direkt zur manuellen Planung, ohne vorher **Runde beenden** zu wählen. Mit den Pfeilen und dem Rundenauswahlfeld wechselst du zwischen Runden. Auch bei mehr als 100 Spielen kannst du die Runde ansehen und Ergebnisse eintragen. Das Bearbeiten der Paarungen ist auf 100 Spiele begrenzt.

Beim Wechsel zurück zur Warteschlange kannst du offene Spiele noch unter **Alle Spiele** werten. Sobald du **Runde starten** bestätigst, endet die unmittelbar vorherige Runde und ihre ausstehenden Spiele werden abgesagt.

**Ältere Runden zusammenfassen** hilft bei Spielständen aus früheren Versionen. Diese haben für jedes Spiel eine einzelne Runde angelegt und keine zuverlässigen Start- und Stoppgrenzen gespeichert. Deshalb bleiben die alten Runden zunächst getrennt. Wähle in der manuellen Spielplanung unter **Ältere Runden zusammenfassen** die erste und letzte Rundennummer eines zusammengehörenden Abschnitts und speichere. Die Auswahl erscheint nur bei passenden aufeinanderfolgenden Einzelpartien desselben Tages. Die Reihenfolge und die Ergebnisse bleiben erhalten. Nachfolgende Runden werden neu nummeriert. Wenn du mehrere Abschnitte zusammenfassen möchtest, beginne mit den höchsten Rundennummern. Sichere die Daten vorher unter **Einstellungen → Datensicherung**.

### Spielerverteilung, Pausen und Ergebnisse

- **Strategien.** „Möglichst viele Spieler einsetzen“ nutzt möglichst alle verfügbaren Plätze und bevorzugt bei automatischer Spielform große Teams. „Anzahl der Einsätze ausgleichen“ priorisiert Spieler mit weniger Einsätzen und berücksichtigt auch offene Reservierungen. So können nachträglich beigetretene Personen in kleineren Runden aufholen. Die Auslosung versucht, Partner und Gegner abzuwechseln.
- **Pausen.** Wähle **Pause starten** oder **Wieder mitspielen**. Auf dem Handy findest du beides über dein Profilbild im Turnier. Je nach Einstellung werden seine offenen Spiele verschoben oder endgültig übersprungen. Verschobene Spiele kehren bei Rückkehr in der ursprünglichen Reihenfolge zurück. Wenn dadurch die Vorschau voll ist, bleiben weitere Paarungen in **Alle Spiele** sichtbar.
- **Dein Spiel.** Sobald du im freien Spiel dran bist, steht deine Partie im Spielplan der aktuellen Runde ganz oben. Die Reihenfolge und die Spielnummern bleiben erhalten. In manuellen Runden kannst du über **Gespielt** die bisherigen Ergebnisse ein- und ausklappen.
- **Ergebnisse.** Öffne eine eigene Partie und wähle in der Zeile des Siegerteams den Endstand aus. Oben siehst du den Spielstand zwischen den beiden Teams. Du kannst die Auswahl ändern, bis du etwa mit **5:3 speichern** bestätigst. Es gibt zehn mögliche Ergebnisse, von 5:0 bis 5:4 und umgekehrt. Die Turnierleitung kann auch fremde Partien eintragen und bestehende Ergebnisse korrigieren.
- **Alle Spiele** zeigt die Warteschlange, offene, gespielte, verschobene, übersprungene und abgesagte Spiele in einer Tabelle mit Filtern für Runde, Status und Spieler. Die Turnierleitung kann dort ein einzelnes Spiel überspringen.
- **… → Turnier beenden** stoppt die Automatik und sagt nach Bestätigung alle ausstehenden Spiele des Turniers ab. Gespielte Partien zählen weiterhin für die Ranglisten. Du kannst das Turnier später über dasselbe Menü fortsetzen. Abgesagte Spiele bleiben geschlossen. Die Navigation **Turniere** zeigt laufende und abgeschlossene Turniere.
- **… → Turnier löschen → Löschen** entfernt das Turnier mit allen Runden, Spielen, Ergebnissen und der Warteschlange dauerhaft. Auch Galerie, Gästebuch und Reaktionen des Turniers werden gelöscht. Die Spielerprofile und alle anderen Turniere bleiben erhalten. Kickerboard berechnet die Gesamt-, Einzel-, Doppel- und Jahresranglisten sowie die Spielerstatistiken aus den verbleibenden Ergebnissen neu. Wer damit kein gewertetes Spiel mehr hat, erscheint nicht mehr in der Gesamtwertung. Das Profil zeigt dann 0 Spiele und 1000 Elo.

## HTTPS im Heimnetz ohne DNS

Kickerboard kann die private IPv4-Adresse des Server-PCs direkt für HTTPS nutzen. Du brauchst weder eine eigene Domain noch einen DNS-Eintrag im Router. PC und Handy müssen einander im Netzwerk erreichen können. Für Web Push brauchen beide außerdem eine Internetverbindung zum Push-Dienst des Browsers. Lass die Portfreigaben ins Internet geschlossen.

### Server starten und Adresse wählen

1. Verbinde den Server-PC mit dem gemeinsamen WLAN oder LAN. Beende einen laufenden Server mit Strg+C.
2. Prüfe bei einem Update die Datei `.env`. Entferne einen alten Eintrag wie `HTTPS_HOST=kickerboard.fritz.box`, falls du auf die automatische IP-Auswahl umstellst. Die automatische lokale Zertifikatserstellung setzt voraus, dass `HTTPS_CERT` und `HTTPS_KEY` frei bleiben.
3. Starte Kickerboard aus seinem Ordner.

   ```powershell
   .\Start.ps1 -Https
   ```

   Auf allen Systemen mit Node.js ab Version 24 geht auch `node server.ts --https`. Für dauerhaften HTTPS-Betrieb genügt die Zeile `HTTPS=1` in der `.env` neben `server.ts`. Dann reicht der normale Start, auch mit `Start.cmd` oder `sh Start.sh`.
4. Unter **Handy oder PC im selben Netzwerk** steht die Adresse für die Gruppe, zum Beispiel `https://192.168.1.23:3000`. Verwende die tatsächlich angezeigte Adresse. Den geheimen Admin-Link mit `localhost` öffnest du nur am Server-PC. Richte vor dem ersten Aufruf auf jedem Gerät das [Zertifikat](#einmalig-das-lokale-zertifikat-einrichten) ein.

**Mehrere Netzwerkadressen.** Vergleiche die Ausgabe mit `ipconfig` unter Windows. Wähle die IPv4-Adresse des Adapters, der mit dem gemeinsamen WLAN oder LAN verbunden ist. Wenn du am Server über `localhost` persönliche Zugangslinks oder Admin-Links erstellst, wähle bei mehreren Adressen das passende Netzwerk, bevor du den Link kopierst oder den QR-Code weitergibst. Du kannst die Adresse auch beim Start für alle Links festlegen.

```powershell
.\Start.ps1 -Https -IpAddress 192.168.1.23
```

Das entspricht `node server.ts --https=192.168.1.23` oder `HTTPS_HOST=192.168.1.23` in der `.env`. Die Angabe beim Start hat Vorrang. Ersetze die Beispiel-IP durch die Adresse des PCs. Die Option bestimmt den Zertifikatseintrag und die Adresse für Links. Die IP-Zuweisung des PCs bleibt unverändert.

**Adresse beibehalten.** Wenn möglich, reserviere die IPv4-Adresse des PCs per DHCP im Router. Das funktioniert unabhängig von internem DNS. Bei einem IP-Wechsel starte den Server neu und aktualisiere eine fest eingetragene IP. Das automatische Zertifikat enthält alle beim Start erkannten privaten IPv4-Adressen und `localhost`. Das Vertrauen in die bisherige CA bleibt bestehen, solange du `data/https` übernimmst. Bei einem Wechsel von Adresse, Port oder Protokoll musst du Push neu aktivieren und eventuell das Spielerprofil erneut verbinden. Passe auch gespeicherte Links und das Symbol auf dem Home-Bildschirm an.

**QR-Code nach einem IP-Wechsel.** Gespeicherte Codes enthalten noch die alte Adresse. Öffne im Spielerprofil **QR-Code anzeigen**, wähle die aktuelle WLAN-Adresse und speichere den Code erneut. Ein noch gültiger Zugangslink kann bestehen bleiben.

**Keine Verbindung.** Achte auf `https://` und die Portnummer, standardmäßig `3000`. Prüfe, ob die Firewall des PCs eingehende Verbindungen im privaten Netzwerk erlaubt. Ein Gastnetz mit Gerätesperre, ein VPN oder getrennte WLANs können die Verbindung verhindern. Wenn der PC beim Start noch keine private IPv4-Adresse hat, funktioniert zunächst nur der lokale Zugriff. Starte Kickerboard nach dem Verbinden erneut. Pro Start ist ein Protokoll auf dem gewählten Port aktiv. Ohne HTTPS-Einstellungen und Startoptionen bleibt HTTP aktiv.

### Einmalig das lokale Zertifikat einrichten

Beim ersten HTTPS-Start erzeugt der Server eine eigene Zertifizierungsstelle (CA) und ein von ihr signiertes Serverzertifikat. **Übertrage nur die öffentliche Datei `data\https\Kickerboard-CA.crt`** direkt vom Server-PC auf deine vertrauenswürdigen Geräte, etwa per Kabel oder AirDrop. Vergleiche den SHA-256-Fingerabdruck des Zertifikats mit der Anzeige im Startfenster. Klicke bei Browserwarnungen nicht einfach auf „Weiter“. Ein übergangener Zertifikatsfehler kann Web Push blockieren.

- **Windows**, auch auf dem Server-PC. Öffne die Datei und wähle **Zertifikat installieren → Aktueller Benutzer → Alle Zertifikate in folgendem Speicher speichern → Vertrauenswürdige Stammzertifizierungsstellen**. Starte den Browser anschließend neu.
- **Android**. Suche in den Sicherheitseinstellungen nach **Zertifikat installieren** und wähle **CA-Zertifikat**. Die Menünamen variieren je nach Hersteller. Verwende einen Browser, der benutzerinstallierte Zertifikate akzeptiert.
- **iPhone und iPad**. Öffne die Datei und installiere das geladene Profil in **Einstellungen → Allgemein → VPN und Geräteverwaltung**. Aktiviere danach unter **Allgemein → Info → Zertifikatsvertrauenseinstellungen** das volle Vertrauen für **Kickerboard Local CA**.
- **macOS**. Importiere die Datei in der Schlüsselbundverwaltung in **Anmeldung**. Öffne das Zertifikat und erlaube unter **Vertrauen** die Verwendung für SSL.

**Private Schlüssel schützen.** Wer den privaten CA-Schlüssel hat, kann auch Zertifikate für andere Websites ausstellen. Behalte `Kickerboard-CA.key` und `Kickerboard.key` auf dem Server und in einer geschützten Sicherung. Schränke den Dateizugriff auf das Serverkonto ein, unter Windows über die Sicherheitseinstellungen des Ordners. Gib keine Schlüssel oder vollständigen Datenordner weiter. Entferne das Vertrauen auf den Geräten, wenn du diese CA nicht mehr verwendest oder ihr Schlüssel verloren geht.

### Verbindung prüfen und Push aktivieren

Öffne die HTTPS-Adresse aus dem Startfenster auf dem Handy. Die Seite muss ohne Zertifikatswarnung laden. Prüfe bei einer Warnung die IP, die Uhrzeit und den Fingerabdruck der installierten CA. Auf iPhones und iPads öffne die App über den Home-Bildschirm. Verbinde dein Spielerprofil und wähle **Mein Profil → Spielaufruf → Push aktivieren**. Mit **Push testen** kannst du deine Einrichtung sofort prüfen. Die [Anleitung zum Spielaufruf](#spielaufruf-und-push-nachrichten) erklärt die einzelnen Schritte.

Das Serverzertifikat gilt höchstens 364 Tage. Bei veränderten Adressen oder weniger als 30 Tagen Restlaufzeit erneuert es sich beim Serverstart. Die lokale CA bleibt dabei erhalten und gilt rund zehn Jahre. Sichere den ganzen Ordner `data`, damit beim Umzug auf einen anderen Rechner das Vertrauen bestehen bleibt.

### Optionaler DNS-Name im Heimnetz

Wenn ein lokaler DNS-Dienst vorhanden ist, kannst du weiterhin einen Namen wie `kickerboard.fritz.box` verwenden. Prüfe mit `Resolve-DnsName kickerboard.fritz.box -Type A`, ob die Adresse mit der LAN-Adresse des PCs aus `ipconfig` übereinstimmt. Den DNS-Eintrag verwaltet zum Beispiel die FRITZ!Box unter **Heimnetz → Netzwerk**. Der Startbefehl lautet dann `.\Start.ps1 -Https -DnsName kickerboard.fritz.box` oder `node server.ts --https=kickerboard.fritz.box`. Dauerhaft geht auch `HTTPS_HOST=kickerboard.fritz.box` in der `.env`. Das Zertifikat muss auf jedem Gerät als vertrauenswürdig eingerichtet sein.

Bei einem Update mit bestehender lokaler CA und bisherigem automatischem FRITZ!Box-Namen bleibt der alte Name im Zertifikat erhalten. Setze ihn ausdrücklich als `HTTPS_HOST`, wenn du ihn weiterhin für neue Links verwenden möchtest.

### HTTPS mit einem Gerätenamen

Die Datei `/etc/hostname` legt den Namen des Pi fest. Bei der Adressvergabe per DHCP kann der Pi diesen Namen an den Router melden. Liefert `nslookup kickertisch` auf einem zweiten Gerät den Router als DNS-Server und die LAN-Adresse des Pi aus `hostname -I` als Antwort, löst der Router den Namen auf. Mit Avahi ist auf Geräten mit mDNS oft auch `kickertisch.local` erreichbar. Der aufgerufene Name muss genau zum Zertifikat passen.

Für den **kurzen Namen** trage `HTTPS_HOST=kickertisch` mit deinem tatsächlichen Gerätenamen in die vorhandene `.env` ein. Lass `HTTPS_CERT` und `HTTPS_KEY` weg. Starte den Dienst mit `sudo systemctl restart kickerboard.service` neu. Vergleiche den Fingerabdruck über `openssl x509 -in data/https/Kickerboard-CA.crt -noout -fingerprint -sha256` und richte auf jedem Gerät das [Vertrauen in die lokale CA](#einmalig-das-lokale-zertifikat-einrichten) ein. Öffne dann `https://kickertisch:3000`. Bei einem Wechsel von HTTP auf HTTPS musst du Push auf dieser Adresse neu aktivieren.

### Eigene Zertifikate

Mit einem eigenen Zertifikat hinterlegst du in der `.env` den vollständigen Namen und die Pfade zur Zertifikatskette und zum zugehörigen Schlüssel im PEM-Format.

```dotenv
HTTPS_HOST=kicker.example.org
HTTPS_CERT=/etc/kickerboard/tls/fullchain.pem
HTTPS_KEY=/etc/kickerboard/tls/privkey.pem
```

**Für Gäste ohne Zertifikatsinstallation** eignet sich ein Name unter einer Domain, deren DNS-Einträge du verwalten kannst. Öffentliche Zertifizierungsstellen stellen keine Zertifikate für kurze Gerätenamen oder private LAN-Adressen aus.

1. Reserviere dem Pi eine feste LAN-Adresse. Richte für die gewählte Subdomain im Heimnetz einen DNS-Eintrag auf diese Adresse ein. Teste ihn im WLAN eines Teilnehmers. Falls der Router private Antworten aus dem öffentlichen DNS als Schutz vor DNS-Rebinding sperrt, verwende einen lokalen DNS-Eintrag, etwa mit Pi-hole. Lasse den Schutz eingeschaltet.
2. Besorge das Zertifikat beispielsweise über [Let's Encrypt mit DNS-01](https://letsencrypt.org/de/docs/challenge-types/#dns-01-challenge). Ein ACME-Client wie Certbot mit passendem DNS-Plugin setzt bei deinem Anbieter vorübergehend einen öffentlichen TXT-Eintrag. Der Webserver braucht dafür keine Portfreigabe. Der Zertifikatsname wird öffentlich protokolliert.
3. Passe die Beispielpfade an. Unter Windows kannst du etwa `C:/Kicker-Zertifikate/fullchain.pem` und `C:/Kicker-Zertifikate/privkey.pem` verwenden. Der Dienst muss beide PEM-Dateien lesen können. Schütze den privaten Schlüssel vor anderen Nutzern. Automatisiere die Erneuerung mit dem ACME-Client, aktualisiere beide Dateien und starte danach den Dienst mit `sudo systemctl restart kickerboard.service` neu.
4. Öffne auf den Geräten den vollständigen Namen mit Port, im Beispiel `https://kicker.example.org:3000`. Prüfe, dass keine Warnung erscheint. Erstelle QR-Codes für diese Adresse neu.

Für die [Steuerung der Serverkamera](#kamera-am-server-pc-mit-ffmpeg) öffne als Hauptleitung die direkte Adresse im Heimnetz. Zugriffe über einen Reverse Proxy mit Weiterleitungsheadern sind dafür gesperrt. Nutze bei HTTPS einen Namen, der im Serverzertifikat steht.

## Spielaufruf und Push-Nachrichten

Kickerboard ruft pro Turnier die Spieler auf beiden Seiten der **ersten spielbaren Partie** auf. Das gilt für manuelle Runden und die fortlaufende Warteschlange. Nach einem Ergebnis, einer Pause oder einer Neuauslosung prüft der Server, wer jetzt dran ist. Übersprungene und verschobene Partien zählen dabei nicht. Solange dieselbe Partie an erster Stelle steht, erhält ein bereits aufgerufener Spieler keine erneute Nachricht.

Mit verbundenem Spielerprofil erscheint in der geöffneten App automatisch **Du bist dran!**. Tippe auf den Hinweis, um das Ergebnis einzutragen. Das funktioniert auch über die normale HTTP-Adresse im WLAN.

Wische den Spielaufruf nach links oder rechts oder tippe auf **×**, um ihn zu schließen. Der Aufruf bleibt in diesem Tab auch nach dem Neuladen für diese Partie ausgeblendet. Du kannst das Ergebnis weiterhin im Spielplan eintragen. Beim nächsten Spiel bekommst du wieder einen Hinweis. Auch kurze Bestätigungen lassen sich wegwischen oder mit **×** schließen.

Für Nachrichten bei geschlossenem Tab brauchst du einen Browser mit Web Push, eine aktive Spielersitzung und Internetzugang auf Server und Gerät.

1. Öffne Kickerboard auf dem Handy über **HTTPS** mit einem vom Gerät als vertrauenswürdig anerkannten Zertifikat. Auf dem Server-PC funktioniert auch `http://localhost:3000`. Die normale HTTP-Adresse des PCs im WLAN reicht für Hintergrundnachrichten auf Handys nicht aus.
2. Auf iPhones und iPads ab Version 16.4 öffne die Seite in Safari und wähle **Teilen → Zum Home-Bildschirm**. Starte Kickerboard anschließend über das Symbol auf dem Home-Bildschirm. Verbinde dort dein Spielerprofil.
3. Öffne oben rechts **Weitere Optionen → Benachrichtigungen** oder **Mein Profil → Spielaufruf**. Wähle **Push aktivieren** und erlaube die Mitteilungen. Tippen auf eine Push-Nachricht öffnet das Turnier. Bei blockierten Mitteilungen prüfe die Website-Berechtigungen und die Mitteilungseinstellungen des Geräts.
4. Tippe auf **Push testen**. Der Test sendet genau diesem Gerät eine Nachricht und hat keinen Einfluss auf die Spielreihenfolge. Die Bestätigung in der App bedeutet, dass der Push-Dienst den Auftrag angenommen hat. Prüfe, ob die Benachrichtigung tatsächlich auf dem Gerät erscheint. Bleibt sie aus, prüfe die Internetverbindung, die Mitteilungseinstellungen und den Fokusmodus. Zwischen Tests liegen mindestens 15 Sekunden.
5. Über **Push deaktivieren** kannst du den Versand beenden. Auch Abmelden, Sitzungsablauf und ein Wechsel der Spielersitzung beenden den Versand an die alte Sitzung. Aktiviere Push nach dem erneuten Verbinden deines Profils wieder.

Push-Nachrichten außerhalb der App kannst du über die Mitteilungszentrale deines Geräts wegwischen. Auf unterstützten Geräten gibt es zusätzlich die Aktion **Schließen**. Damit verschwindet nur diese Nachricht, ohne das Turnier zu öffnen. Push bleibt aktiv.

**Hinweis für die Turnierleitung.** Der Server erzeugt die Web-Push-Schlüssel automatisch und sendet verschlüsselte Nachrichten über den Push-Dienst des Browsers. Du kannst in der `.env` mit `PUSH_SUBJECT=mailto:kontakt@example.org` eine eigene Kontaktadresse für diese Dienste hinterlegen. Ersetze die Beispieladresse und starte den Server neu.

## Telegram-Bot

Der Bot ist optional und anfangs ausgeschaltet. Der Server holt Nachrichten direkt über HTTPS bei Telegram ab. Dazu braucht er Internetzugang. Eine öffentliche Adresse, eine Portfreigabe und ein geöffneter Browser sind dafür nicht erforderlich. Manche Befehle und Benachrichtigungen übermitteln Anzeigenamen, Spielstände und Tabellen an Telegram. Verbinde nur Gruppen, in denen alle Mitglieder diese Daten sehen dürfen.

### Bot einrichten

1. Lege bei [@BotFather](https://t.me/BotFather) über `/newbot` einen eigenen Bot für diesen Server an. Erlaube Gruppen und lass den Gruppen-Datenschutz eingeschaltet. Verwende den Bot nur mit einer laufenden Kickerboard-Installation. Ein bestehender Webhook wird nicht überschrieben.
2. Ergänze auf dem Server-PC in der Datei `.env` neben `server.ts` die Zeile `BOT_KEY=DEIN_BOT_TOKEN`. Ersetze den Platzhalter durch den geheimen Schlüssel. Eine bereits gesetzte Umgebungsvariable hat Vorrang. Behandle auch Sicherungen der Datei vertraulich.
3. Starte Kickerboard neu und öffne als Hauptleitung **Einstellungen → Telegram-Bot**. Wähle **Verbindung prüfen** und anschließend **Bot aktivieren**. Die Prüfung allein liest keine Chatnachrichten. Nach der Aktivierung startet der Bot bei weiteren Serverstarts mit.

### Chats verbinden

**Per QR-Code oder direkt auf dem Handy**

1. Öffne als Spieler **Mein Profil → Telegram**. Als Hauptleitung öffnest du **Einstellungen → Telegram-Bot** und wählst **Admin** oder **Gruppe**. Für eine Gruppe wählst du zuerst das Turnier. Gibt es schon Verbindungen, tippe zuerst auf **Chat verbinden**.
2. Wähle **QR-Code erstellen**. Scanne den Code mit deinem Handy oder tippe auf demselben Gerät auf **In Telegram öffnen**. Starte den Bot im privaten Chat. Bei einer Gruppe wählst du als Telegram-Gruppenadmin die gewünschte Gruppe aus.
3. Vergleiche den Namen und die sechs Ziffern in Telegram und in Kickerboard. Wähle **Verbindung bestätigen** nur bei Übereinstimmung. Der Scan allein erteilt keine Rechte. Stimmt etwas nicht, brich den Vorgang ab und erstelle einen neuen QR-Code.
4. Öffne in Telegram mit `/start` das Menü. Der Bot zeigt die Aktionen für deinen Zugang an.

Der QR-Code wird lokal erzeugt und gilt einmalig für fünf Minuten. Halte den Dialog bis zur Bestätigung offen. Die ursprüngliche Sitzung muss die Verbindung freigeben. Ein neuer QR-Code ersetzt den vorherigen dieser Sitzung. Der Bot prüft die Telegram-Gruppenrechte beim Scannen und erneut beim Bestätigen. Falls Telegram den Bot einer bestehenden Gruppe nicht erneut hinzufügen kann, nutze den manuellen Code.

**Mit manuellem Code**

Jeder Code gilt einmalig für fünf Minuten. Gib einen privaten Code nur selbst in Kickerboard ein. Sende niemals den geheimen Admin-Link, einen Spielerlink oder den Bot-Schlüssel an einen Chat.

| Zugang | So verbindest du ihn |
| --- | --- |
| Spieler | Öffne **Mein Profil → Telegram**. Sende dem Bot privat `/verbinden` und gib den Code im Profil ein. Auf Wunsch bekommst du eine Nachricht, wenn du am Tisch dran bist. |
| Hauptleitung | Wähle **Einstellungen → Telegram-Bot → Admin** und nutze einen Code aus deinem eigenen privaten Chat. Für ein zusätzliches Spielerprofil im selben Chat verbindest du die Spielersitzung mit einem zweiten Code. |
| Gruppe | Wähle **Einstellungen → Telegram-Bot → Gruppe** und ein Turnier. Füge den Bot der Gruppe hinzu. Ein Telegram-Gruppenadmin sendet dort `/verbinden@DeinBot` mit dem tatsächlichen Bot-Namen. Gib als Hauptleitung den Gruppencode in Kickerboard ein. Optional meldet der Bot Spielaufrufe und Ergebnisse. |

Sind schon Verbindungen vorhanden, wähle zuerst **Chat verbinden**. Kann Telegram den Gruppenadmin nicht bestätigen, prüfe, ob er unter seinem eigenen Namen schreibt. Telegram garantiert die Abfrage fremder Mitgliedschaften nur, wenn der Bot selbst Gruppenadmin ist. Gib ihm nur die nötigen Rechte.

### Befehle

Öffne nach dem Verbinden das Menü mit `/start` oder `/hilfe`. In Gruppen kannst du den Bot mit seinem Namen ansprechen, zum Beispiel `/tabelle@DeinBot`.

Optional kannst du das Befehlsmenü in [@BotFather](https://t.me/BotFather) mit `/setcommands` einrichten. Wähle deinen Bot und sende den Inhalt von [BotFather.txt](scripts/telegram/BotFather.txt) als eine Nachricht. Für getrennte Menüs stehen zwei JSON-Dateien für die Telegram-Methode `setMyCommands` bereit. Verwende [all_private_chats.json](scripts/telegram/all_private_chats.json) für private Chats und [all_group_chats.json](scripts/telegram/all_group_chats.json) für Gruppen. Die Menüeinträge verändern keine Zugriffsrechte.

| Wer | Befehle |
| --- | --- |
| Alle verbundenen Chats | `/live` zeigt den Spielstand, `/plan` die nächsten drei Spiele, `/tabelle` die Wertung und `/ergebnisse` die letzten fünf Ergebnisse. Eine Gruppe sieht nur ihr zugeordnetes Turnier. |
| Privat | Mit `/turniere` wechselst du das Turnier. Mit `/ergebnis` wählst du den Endstand aus oder gibst ihn direkt ein, etwa `/ergebnis 5:3`. Prüfe beide Seiten und tippe auf **Speichern**. Das geht nur für die aktuelle offene Partie mit deinen bestehenden Rechten. Eine laufende Live-Zählung muss zuerst abgeschlossen sein. |
| Spieler privat | `/ich` zeigt Statistik und nächsten Einsatz. Mit `/beitreten` meldest du dich bei offener Anmeldung an. Mit `/pause` und `/weiter` änderst du deinen Status. |
| Hauptleitung privat | `/anmeldung auf` und `/anmeldung zu` steuern die Anmeldung. `/planung pause` und `/planung weiter` steuern die laufende Spielplanung. |

Private Verbindungen enden beim Abmelden oder Ablauf der jeweiligen Sitzung. Eine Sitzung der Hauptleitung gilt 24 Stunden, eine Spielersitzung 30 Tage. Der Admin-Modus eines Spielers verleiht dem Bot keine Leitungsrechte. Mit `/trennen` löst du alle Verbindungen des privaten Chats. In der Gruppe darf das nur ein bestätigter Gruppenadmin. Die Hauptleitung kann Verbindungen einzeln in der App lösen oder mit **Bot deaktivieren** alle trennen. Auch ein Wechsel der Bot-Identität oder des Hauptschlüssels erfordert neue Verbindungen. Die SQLite-Datenbank enthält die Verknüpfungen, der JSON-Export lässt sie aus.

**Verbindung testen** · `node scripts/check-telegram.mjs` prüft Bot-Identität und Webhook-Status, ohne Nachrichten zu senden oder abzurufen. In GitHub Actions verwendet der manuell gestartete Workflow **Test Telegram bot** auf `main` dafür das Repository-Secret `BOT_KEY`. Die normalen Tests verwenden simulierte Antworten. Das Secret wird weder ins ZIP eingebaut noch auf deinen Server übertragen.

## Fotogalerie und Gästebuch

Öffne im gewünschten Turnier **Galerie**. Alle mit Zugriff auf das Turnier können die Collage und das Gästebuch darunter sehen. Neue Beiträge erscheinen auf den anderen Geräten automatisch. Die Galerie bleibt auch nach dem Turnierende verfügbar.

- **Foto aufnehmen** öffnet auf unterstützten Handys die Kamera, bevorzugt die Rückkamera. Je nach Browser erscheint zuerst eine Auswahl. Wähle dann die Kamera. Nach der Aufnahme siehst du die Vorschau in der Galerie. Mit dem **×** kannst du das Foto vor dem Teilen verwerfen.
- **Fotos hinzufügen** öffnet die Fotoauswahl. Spieler mit verbundenem Profil und die Turnierleitung können neue Aufnahmen und vorhandene Bilder kombinieren, insgesamt bis zu zehn Fotos auf einmal. Ergänze bei Bedarf Bildunterschriften. Erst mit **Hochladen** werden die Bilder an den Server gesendet und für alle im Turnier sichtbar. Teile nur Fotos, mit denen die abgebildeten Personen einverstanden sind.
- Tippe auf eine Kachel für die Großansicht. Wische auf dem Bild nach links oder rechts oder nutze die Pfeile am Bild oder auf der Tastatur.
- Wenn du zwischendurch innerhalb des Turniers zum Spielplan oder zur Kamera wechselst, bleiben die ausgewählten Fotos, Bildunterschriften und dein Gästebuchentwurf im selben Tab erhalten. Die Entwürfe liegen nur im Arbeitsspeicher. Beim Neuladen, Verlassen des Turniers oder Profilwechsel gehen sie verloren.
- Unter der Collage können auch Gäste einen Gruß mit bis zu 600 Zeichen schreiben. Der Name ist für Gäste optional. Gastbeiträge tragen den Zusatz **Gast**. Bei einem verbundenen Profil erscheint der Spielername.
- Spieler können eigene Fotos in der Großansicht und eigene Gästebucheinträge über den Papierkorb löschen. Gäste können eigene Einträge mit derselben Gastsitzung löschen. Die Turnierleitung kann alle Beiträge entfernen. Das Löschen des Turniers entfernt auch dessen Galerie und Gästebuch.

Ein Original darf bis zu 32 MiB groß sein. Der Browser verkleinert die Fotos auf höchstens 1920 Pixel an der längsten Seite und entfernt EXIF-Daten wie den GPS-Standort. Bewahre die Originale separat auf. Je Turnier sind 300 Fotos und 1000 Gästebucheinträge möglich. Alle Galerien der Installation teilen sich 512 MiB Bildspeicher und ein Limit von 20.000 Beiträgen.

## Emoji-Reaktionen

Tippe auf das Smiley-Symbol oder die vorhandenen Reaktionen. In der ersten Reihe findest du 👍, ❤️, 😂, 🔥, 👏 und 😮. Die zweite Reihe bietet Fußball und Tor (⚽ 🥅), Party (🎉 🥳) und Jubel (🙌 📣). Mit den Pfeiltasten kannst du zwischen den Emojis wechseln.

Mit einem anderen Emoji änderst du deine Reaktion. Tippe erneut auf dein ausgewähltes Emoji, um es zu entfernen. Neben jedem verwendeten Emoji steht die jeweilige Anzahl, zum Beispiel ⚽ 3 und 🎉 2. Deine eigene Reaktion ist hervorgehoben. Die Zahlen aktualisieren sich auf allen Geräten automatisch.

- **Turniere** lassen sich auf dem Handy in den **Turnierdetails** bewerten. Tippe dazu auf den Turniernamen oder in der Turnierliste auf das Info-Symbol. Am PC findest du die Reaktionen direkt in der Übersicht und in der Turnierleiste.
- **Partien** haben im Spielplan und in **Alle Spiele** dieselben Reaktionen, auch nach der Ergebniseingabe.
- **Galeriefotos** lassen sich auf der Kachel und in der Großansicht kommentarlos bewerten. Auch bei jedem **Gästebucheintrag** findest du das Symbol.

Jedes Spielerprofil hat pro Inhalt eine Reaktion, auch beim Wechsel des Geräts oder des Admin-Modus. Gäste reagieren pro Browsersitzung. Die Hauptleitung ohne Spielerprofil hat eine gemeinsame Reaktion. Die Anzeige enthält keine Namensliste. Reaktionen haben keinen Einfluss auf Elo oder Spielplanung und werden beim Löschen des jeweiligen Inhalts entfernt.

## Dashboard für Fernseher und Beamer

Tippe auf dem Handy auf den **Turniernamen** und dann auf **Dashboard**. Am PC öffnest du es über das Monitor-Symbol in der Turnierleiste. Das Symbol oben rechts neben dem **×** schaltet das **Vollbild** ein und aus. Mit **×** kommst du zum Turnier zurück. Wenn der Browser die Funktion unterstützt, hält Kickerboard den Bildschirm im Vollbild wach.

Öffne das Palettensymbol **Darstellung** und wähle **Hell** oder **Dunkel**. Das Dashboard startet beim ersten Besuch dunkel. Der Browser speichert diesen Modus unabhängig von der normalen Turnieransicht. Die acht Farbschemata gelten weiterhin für beide Ansichten. Der Kamerabereich behält für lesbare Spielstände eine dunkle Einblendung.

Während der Playoffs wechselt das Dashboard automatisch zwischen Kamera mit Tabelle (24 Sekunden) und K.-o.-Baum (12 Sekunden). Ein Live-Tor holt im Automatikbetrieb die Spielansicht zurück. Das Baum- bzw. Tabellensymbol oben wählt eine Ansicht und hält sie fest. Auch beim Verschieben oder Zoomen bleibt der Baum stehen. Mit der Pause- und Wiedergabetaste daneben steuerst du den **Ansichtswechsel**. Der Baum im Dashboard ist auch für die Turnierleitung schreibgeschützt.

Für einen zweiten Bildschirm öffnest du die normale Netzwerkadresse auf dem Anzeigegerät und wählst das Turnier und **Dashboard**. Die Adresse mit `#dashboard/` und der Turnier-ID lässt sich als Lesezeichen speichern. Verwende auf einem öffentlich zugänglichen Bildschirm einen Browser ohne Admin-Sitzung.

- **Jetzt am Tisch.** Das Dashboard zeigt die erste spielbare Partie der Warteschlange. Die Zuordnung folgt dem Spielplan. Ohne Kamerabild erscheinen die Teams mit großen Profilbildern vor dem Turnierbild. Das letzte Ergebnis steht darunter. Bei aktivem Livebild erscheinen die Namen in einer schmalen Einblendung. Du kannst die Kamera separat über **Tischkamera** starten. Bei der Quelle **Server-PC** kannst du den Admin-Browser nach der Freigabe schließen.
- **Live-Spielstand.** Neue Paarungen erscheinen mit einer kurzen Animation. Beim Live-Zählen zeigt das Dashboard nach jedem Tor die erfolgreiche Seite und den Spielstand. Ab vier Toren erscheint **Matchball**. Nach dem fünften Tor wartet das Dashboard auf die Bestätigung. Wer am Gerät die Bewegung reduziert, sieht den Spielstand ohne Toranimation.
- **Danach am Tisch.** Unter der aktuellen Begegnung stehen bis zu drei weitere Partien. Verdeckt eine Meldung die aktuelle Begegnung, rückt sie vorübergehend an die erste Stelle der Liste. Verschobene und übersprungene Spiele bleiben außen vor. Im fortlaufenden Modus gilt die eingestellte Vorschau der aktuellen Runde.
- **Platzwechsel.** Ein Pfeil neben dem Namen zeigt acht Sekunden lang an, wie viele Plätze jemand aufgestiegen oder zurückgefallen ist.
- **Live-Tabelle.** Im freien Spiel und während der Playoffs zeigt die Tabelle die gewählte Turnierwertung. Während der Gruppenphase wechselt sie zwischen den Gruppentabellen mit Punkten und Tordifferenz. Nach dem Finale steht der Turniersieger anstelle der nächsten Spiele im Dashboard. Bei mehreren Seiten wechselt die Anzeige alle zwölf Sekunden. Mit den Pfeilen und der Pausentaste unter der Tabelle kannst du selbst blättern und den Seitenwechsel anhalten.
- **Neue Fotos.** Wenn jemand bei geöffnetem Dashboard ein Foto in die Galerie dieses Turniers stellt, erscheint es für sieben Sekunden mit dem Namen der Person und, soweit Platz ist, der Bildunterschrift. Die Kamera läuft neben dem Foto weiter. Ergebnisse, Warteschlange und Tabelle bleiben sichtbar.
- **Hinweise schließen.** Wische eine Fotovorschau oder eine Ergebnismeldung zur Seite oder tippe auf ihr **×**. Das schließt nur die aktuelle Meldung auf diesem Bildschirm. Gespeicherte Fotos und Spielstände bleiben erhalten.
- **Mehrere Uploads.** Bei vielen neuen Bildern bleibt das aktuelle Foto stehen, danach folgen bis zu zwei der neuesten Aufnahmen. Alle Fotos bleiben in der Galerie. Gelöschte Fotos verschwinden auch aus der Vorschau. Beim Öffnen oder Neuladen des Dashboards werden vorhandene Bilder und Gästebucheinträge übersprungen.
- **Ergebnisse und Bewegung.** Neue Ergebnisse erscheinen fünf Sekunden lang im Kamerabereich. Die Anzeige hebt das Siegtor hervor, die nächsten Partien rücken nach und geänderte Platzierungen und Punkte werden kurz betont. Die Einstellung „Bewegung reduzieren“ des Geräts schaltet die Animationen ab. Die Hinweise erscheinen weiterhin.

### Ton und Vollbild-Effekte

Öffne über das Lautsprechersymbol im Dashboard **Ton und Effekte**. **Stadionton** und **Vollbild-Effekte** lassen sich unabhängig voneinander einschalten. Beide sind anfangs aus. Der Browser merkt sich die Lautstärke und die Auswahl der Vollbild-Effekte. Aktiviere den Ton nach jedem Öffnen oder Neuladen des Dashboards erneut, am besten nur auf dem Gerät mit den Lautsprechern.

- **Einlauf** stellt die nächste Paarung mit Namen und Bildern vor. Steht die erste Partie schon fest, kannst du vor dem ersten Tor **Aktuelle Partie vorstellen** wählen.
- **Tor** zeigt beim Live-Zählen die erfolgreiche Seite und den neuen Spielstand. Ein zurückgenommenes Tor löst keinen Jubel aus.
- **Sieg** feiert das Siegerteam mit Endstand und Konfetti, sobald das Ergebnis bestätigt wurde. Das funktioniert auch bei direkter Ergebniseingabe. Danach folgt der Einlauf der nächsten Paarung, falls sie schon feststeht und noch kein Tor gefallen ist.

Mit **Vorschau** probierst du die drei Sequenzen ohne Änderung am Spielstand aus. Tippe auf die Einblendung oder drücke **Esc**, um sie zu überspringen. Bei reduzierter Bewegung im Betriebssystem bleiben die Anzeigetafeln ruhig und das Konfetti entfällt. Alle Töne liegen im Installationspaket und funktionieren im lokalen Netz ohne Internetzugang.

## Kamera und Turnierbild

Richte die Webcam über dem Tisch aus und informiere die Anwesenden vorab. **Tischkamera** bietet der Turnierleitung zwei Quellen. In beiden Fällen gibt es zuerst eine private Vorschau. Erst **Live übertragen** zeigt das Bild allen mit Zugriff auf das Turnier. Zuschauer öffnen auf ihrem Gerät das Turnier und dann **Tischkamera**. Dafür genügen die normale Netzwerkadresse und ein Browser.

### Kamera am Server-PC mit FFmpeg

Die Kamera ist per USB angeschlossen oder im Rechner eingebaut, auf dem Kickerboard läuft. Node startet FFmpeg für die Aufnahme. Der Stream läuft auch dann weiter, wenn du den Browser schließt. Die Kamera wird beim Serverstart weder gesucht noch eingeschaltet.

1. Installiere [FFmpeg](https://ffmpeg.org/download.html) auf diesem Rechner. Unter Windows geht das mit dem folgenden PowerShell-Befehl.

   ```powershell
   winget install --id Gyan.FFmpeg --exact
   ```

   Auf macOS mit Homebrew funktioniert `brew install ffmpeg`, unter Debian oder Ubuntu `sudo apt install ffmpeg`.

2. Öffne nach der Installation ein neues Terminal und prüfe mit `ffmpeg -version`, ob FFmpeg gefunden wird. Starte Kickerboard in diesem Terminal neu. Bei einer manuellen Installation ohne PATH-Eintrag kannst du stattdessen den vollständigen Pfad vor dem Start angeben. Passe den Beispielpfad an.

   ```powershell
   $env:FFMPEG_PATH = 'C:\ffmpeg\bin\ffmpeg.exe'
   .\Start.ps1
   ```

3. Öffne den geheimen Link der **Hauptleitung** am Handy oder PC im selben privaten Netz. Die [Kommandozeile](#kommandozeile) zeigt ihn mit `admin-url --network` im privaten Terminal an. Prüfe den Zielnamen vor dem Öffnen. Eine Anmeldung auf `localhost` gilt nicht automatisch auf `kickerboard.local`. Am Server selbst funktioniert weiterhin der Link mit `localhost`.
4. Wähle **Tischkamera → Server-PC → Kameras suchen**. Wähle die Kamera aus und klicke **Vorschau starten**. Die private Vorschau schließt sich nach 60 Sekunden oder beim Verlassen der Kameraansicht.
5. Prüfe den Bildausschnitt und wähle **Live übertragen**. Beende die Übertragung ausdrücklich mit **Übertragung beenden**. Auch das Turnierende oder das Beenden des Servers schaltet die Übertragung ab.

**Raspberry Pi ohne Bildschirm** · Für die Fernsteuerung verbindest du dich direkt mit dem Pi, zum Beispiel über `kickerboard.local`, die konfigurierte Hauptadresse oder seine private IPv4-Adresse. Verwende den tatsächlichen Port des Dienstes. Befinden sich Handy und Server im privaten IPv4-Netz, kann die Hauptleitung die Kamera steuern. Die App sperrt diese Steuerung bei erkennbaren Proxy-Anfragen und für Spieler mit persönlichen Admin-Rechten im WLAN. Ein aktives Livebild kann die Turnierleitung weiterhin beenden. Das Server-Mikrofon und die Sendelautstärke bleiben auf `localhost` beschränkt.

Bei HTTP im WLAN wählt Kickerboard für die Hauptleitung **Server-PC** vor, wenn der Browser keine eigene Kamera anbietet. Der Pi greift auf die USB-Kamera zu. Das Handy braucht dafür keine Kamerafreigabe. Verwende vorzugsweise [HTTPS](#https-im-heimnetz-ohne-dns). HTTP überträgt das Bild und die Sitzung unverschlüsselt. Gib den Port nicht im Internet frei.

Prüfe bei einer leeren Geräteliste auf dem Pi die FFmpeg-Installation und die Videogeräte.

```bash
ffmpeg -version
ls -l /dev/video*
systemctl show kickerboard.service -p User
```

Der Dienstbenutzer braucht Lese- und Schreibzugriff auf das Videogerät. Gehört es zur Gruppe `video`, prüfe mit `id BENUTZER` die Gruppen dieses Kontos. Falls die Gruppe fehlt, füge das Konto mit `sudo usermod -aG video BENUTZER` hinzu und starte den Dienst mit `sudo systemctl restart kickerboard` neu. Ersetze `BENUTZER` durch den angezeigten Namen. Die Kamera kann mehrere Einträge haben. Wähle den USB-Videoeingang, der in der Vorschau das Tischbild liefert.

### Kamera im Browser ohne FFmpeg

Der Browser liest die Kamera des Geräts, auf dem du die Vorschau öffnest. Der Server verteilt die Bilder an die Zuschauer. Öffne den Admin-Link über `localhost` auf dem Server-PC oder über HTTPS auf dem sendenden Gerät. Wähle **Tischkamera → Browser → Kamera öffnen**, erlaube den Zugriff und wähle gegebenenfalls die passende Kamera. Prüfe die Vorschau und tippe auf **Live übertragen**. Lass die Turnierseite im Vordergrund geöffnet. Du kannst innerhalb des Turniers zum Spielplan wechseln. Beim Verlassen des Turniers oder unter **Übertragung beenden** stoppt die Aufnahme.

### Mikrofon und Live-Ton

Die private Vorschau und jede neue Übertragung starten **ohne Ton**. Informiere alle Anwesenden vor dem Einschalten. Alle Personen mit Zugriff auf das Turnier können mithören, auch Gäste. Für die Übertragung im WLAN empfiehlt sich [HTTPS](#https-im-heimnetz-ohne-dns).

1. Starte als Turnierleitung unter **Tischkamera** zuerst das Bild mit **Live übertragen**.
2. **Server-PC** · Öffne die Tischkamera lokal über `localhost`. Klicke **Mikrofone suchen**, wähle das gewünschte Eingabegerät aus und klicke **Mikrofon einschalten**. Unter Windows und macOS kannst du auch ein separates USB-Mikrofon wählen. Unter Linux nutzt Kickerboard den Standardeingang über PulseAudio, PipeWire oder ALSA. Die Übertragung läuft mit FFmpeg weiter, wenn du den Browser schließt.
3. **Browser** · Klicke auf dem sendenden Gerät **Mikrofon einschalten** und erlaube den Mikrofonzugriff. Verwende HTTPS oder `localhost`. Manche Browser zeigen weitere Eingänge erst nach der ersten Freigabe. Schalte dann das Mikrofon aus, wähle den gewünschten Eingang und schalte es wieder ein. Lass den Tab mit dem Turnier geöffnet. Ein rotes Mikrofon am Kamerareiter zeigt auch im Spielplan, dass der Ton läuft.
4. **Zuhören** · Zuschauer tippen in der Tischkamera auf **Ton einschalten** oder im Dashboard auf das Lautsprechersymbol neben **Live**. Der Schalter für Torjubel und andere Effekte ist davon unabhängig. Am sendenden Server-PC heißt die Taste **Hier mithören**. Verwende dafür Kopfhörer, um Rückkopplungen zu vermeiden.
5. **Mikrofon ausschalten** beendet die Tonübertragung und lässt das Bild weiterlaufen. **Übertragung beenden** stoppt beides. Wenn du das Mikrofon wieder einschaltest, entscheiden Zuschauer erneut, ob sie zuhören möchten.

**Sendelautstärke einstellen** · Sobald das Mikrofon eingeschaltet ist, erscheint der Regler in der Tischkamera. Bei einer Browser-Kamera regelst du den Ton im sendenden Tab, bei einer Server-Kamera als Turnierleitung über `localhost` am Server-PC. Alle Zuschauer in der Tischkamera und im Dashboard hören die Änderung sofort. Die Lautstärke der Tor- und Jubelgeräusche bleibt unverändert.

- **100 %** entspricht dem Originalpegel. Mit dem Pfeil neben der Prozentangabe kehrst du jederzeit zu diesem Wert zurück. Für leise Mikrofone kannst du die Verstärkung bis **400 %** erhöhen. Beginne mit 150 % und beobachte den Pegel, während jemand am Tisch spricht.
- Kickerboard begrenzt laute Spitzen bei der Verstärkung. Siehst du häufig **Spitzen begrenzt**, ziehe den Regler etwas zurück. Bei starkem Rauschen hilft es, das Mikrofon näher an den Tisch zu stellen.
- **0 %** sendet Stille. Das Mikrofon bleibt dabei aktiv. Um die Aufnahme am Gerät zu beenden, wähle **Mikrofon ausschalten**.
- Der Wert bleibt während der laufenden Kameraübertragung erhalten, auch bei einer Mikrofonpause. Beim nächsten Start einer Kameraübertragung gilt wieder 100 %.

Wenn das Mikrofon fehlt, prüfe die Mikrofonfreigabe in den Systemeinstellungen für den Browser bzw. FFmpeg. Unter Windows muss auch der Zugriff für Desktop-Apps erlaubt sein. Bei gesperrtem Mikrofon bleibt das Livebild verfügbar.

### Wenn das Bild fehlt

- **Browser sperrt die Kamera.** Browser erlauben die Aufnahme normalerweise nur über `localhost` oder HTTPS. Über die normale HTTP-Adresse im WLAN ist das Ansehen möglich. Prüfe auch die Kamerafreigabe in der Adressleiste.
- **Kamera ist belegt oder nicht verfügbar.** Schließe die Windows-Kamera-App, andere Kamera-Tabs und Videokonferenzen. Prüfe unter Windows **Einstellungen → Datenschutz und Sicherheit → Kamera**, ob Kamerazugriff und Zugriff für Desktop-Apps erlaubt sind. Prüfe auf macOS die Kamerafreigabe und unter Linux die Rechte für `/dev/video*`. Bei mehreren Einträgen für eine USB-Kamera probiere einen anderen Videoeingang.
- **FFmpeg findet in Windows kein Gerät.** Prüfe mit `ffmpeg -hide_banner -list_devices true -f dshow -i dummy`, ob die Kamera als Videogerät erscheint. Der abschließende Fehler für `dummy` ist bei dieser Abfrage normal. Mit einem eigenen Pfad lautet der Aufruf `& $env:FFMPEG_PATH -hide_banner -list_devices true -f dshow -i dummy`.
- **Andere Geräte sehen nichts.** Öffne dasselbe Turnier, prüfe die Anzeige **Live** auf dem sendenden Rechner und die Verbindung zum gemeinsamen WLAN. Bei der Browser-Quelle kann ein minimiertes Fenster die Aufnahme aussetzen.

Beide Quellen liefern bis zu acht JPEG-Bilder pro Sekunde mit maximal 960 Pixeln an der längsten Seite. Der optionale Ton benötigt pro zuhörendem Gerät rund 256 kbit/s (16 kHz, 16 Bit, mono). Bild und Ton können je nach Gerät und Netzwerk leicht zeitversetzt ankommen. Kickerboard hält das aktuelle Bild im Arbeitsspeicher und gibt den Ton live weiter. Es speichert keine Aufzeichnung.

### Turnierbild

Unter **Beschreibung & Turnierbild** kannst du ein Foto hochladen oder **Bild generieren** auswählen. Die App erstellt aus Turniername und Beschreibung einen Vorschlag für die Bildbeschreibung. Du kannst ihn vor dem Absenden ändern. Erst **Mit OpenAI generieren** sendet die Beschreibung an die OpenAI Images API. Eine erfolgreiche Generierung kann API-Kosten verursachen. Die App fordert jeweils ein Bild an und verkleinert es bei Bedarf im Browser.

#### OpenAI-Schlüssel einrichten

- **Für den Server.** Setze `OPENAI_API_KEY` in der Umgebung des Prozesses, der Kickerboard startet. Alternativ lege im Kickerboard-Ordner neben `server.ts` eine Textdatei namens `.env` an. Achte unter Windows darauf, dass sie keine zusätzliche Endung wie `.txt` hat. Ersetze den Platzhalter in der folgenden Zeile durch deinen eigenen API-Schlüssel.

  ```dotenv
  OPENAI_API_KEY=DEIN_API_SCHLUESSEL
  ```

  Starte den Server anschließend neu, unter Windows mit `.\Start.ps1`. Bei **Bild generieren** zeigt die App der Turnierleitung an, ob ein Schlüssel hinterlegt ist. Lass in diesem Fall das Eingabefeld leer. Die Anzeige prüft die Konfiguration. Die API selbst wird erst beim Generieren aufgerufen.
- **Für ein einzelnes Turnierbild.** Auf `localhost` oder über HTTPS kannst du einen Schlüssel direkt im Formular eingeben. Er hat für diese Anfrage Vorrang vor dem Serverschlüssel. Die App löscht die Eingabe beim Absenden.
- **Schutz des Schlüssels.** Die Datei `.env` enthält den Schlüssel im Klartext. Schütze sie und gib sie niemals weiter. Die App speichert den Schlüssel weder in den Turnierdaten noch in der JSON-Sicherung. Die ZIP-Datei enthält keine lokalen Zugangsdaten. Die Cloud-Vorschau und dein eigener PC haben jeweils eine eigene Umgebung. Bei einem manuellen Update übernimm deine eigene `.env` separat. Beim automatischen Update bleibt sie am selben Ort.

#### Falls die Bildgenerierung fehlschlägt

Das Standardmodell ist `gpt-image-2`. Die optionale Einstellung `OPENAI_IMAGE_MODEL` überschreibt es. Ist noch das ältere `gpt-image-1` eingetragen, entferne die Einstellung und starte den Server neu. Bereits gesetzte Prozessvariablen haben Vorrang vor Werten in `.env`.

Prüfe bei einer API-Fehlermeldung die Projektberechtigungen für Bilder, den Modellzugriff und das verfügbare API-Guthaben. Ein ChatGPT-Abonnement umfasst keine API-Abrechnung. Der Server benötigt eine HTTPS-Verbindung zu `api.openai.com`. Bei einem Netzwerk mit Proxy verwende eine aktuelle Node.js-24-Version oder neuer und die Systemvariablen `HTTPS_PROXY` und `NO_PROXY`. Nach einem Verbindungsabbruch oder Zeitlimit prüfe zuerst den API-Verbrauch, bevor du die Anfrage wiederholst.

## Wertung

**Turnierwertung** gilt nur für das ausgewählte Turnier. Wähle sie bei der Erstellung oder später unter **Turnieroptionen → Turnierwertung**. Auch unter **Ranglisten** findest du nach Auswahl eines Turniers denselben Schalter. Änderungen berechnen die Tabelle aus allen bisherigen Ergebnissen neu. Du kannst jederzeit wieder wechseln. Die Einstellung gilt für die persönliche Live- und Abschlusstabelle, die vergrößerte Ansicht, die gefilterte Rangliste und das Dashboard. Für die Qualifikation bei **Gruppen & Playoffs** bleibt die separate Gruppenwertung erhalten. Über den Titel entscheidet das Finale.

| Turnierwertung | Maßstab | Bei Gleichstand |
| --- | --- | --- |
| Elo (Standard) | Spielstärke der Gegner und Gewichtung der Spielform | Gleicher gerundeter Wert ergibt denselben Rang |
| Begegnungspunkte | Jede Paarung zählt einmal, der Spielstand bestimmt den Punkteübertrag | Gleiche Punkte auf zwei Nachkommastellen ergeben denselben Rang |
| Klassische Punkte | 3 Punkte pro Sieg, 0 bei Niederlage | Tordifferenz, dann erzielte Tore |
| Siegquote | Siege geteilt durch Spiele, vor dem Runden verglichen | Siege, dann Tordifferenz |
| Tordifferenz | Erzielte Tore abzüglich Gegentore | Siege, dann erzielte Tore |

Bleibt es nach diesen Kriterien beim Gleichstand, teilen sich die Spieler den Rang. Wer noch kein Ergebnis hat, steht am Ende der Turniertabelle.

**Gesamtwertung** gilt für die ewige Rangliste, die turnierübergreifenden Jahres-, Einzel- und Doppelwertungen sowie die Spielerprofile. Wähle als Admin unter **Ranglisten → Tabelle → Alle Turniere → Gesamtwertung** oder in den **Einstellungen** zwischen Elo und Begegnungspunkten. Jedes Ergebnis aus einem eigenen Turnier zählt sofort, auch wenn dort beispielsweise klassische Punkte gelten. Korrekturen und Löschungen fließen automatisch ein. Andere geöffnete Geräte prüfen den Spielstand alle zwei Sekunden. Der Beispielcup bleibt ausgenommen.

Neue Turniere übernehmen bei der Erstellung eine Kopie der aktuellen Elo-Parameter. Jede Turnierwertung bleibt danach unabhängig. Beim Update behalten ältere Turniere ihre bisherigen Werte. Auch beim Einlesen einer älteren Sicherung gelten für die darin enthaltenen Turniere die Elo-Parameter dieser Sicherung.

### Begegnungspunkte

Unter **Ranglisten → Begegnungen** siehst du für jede Paarung den Stand, die Summe der Tore und die Zahl der Spiele. Tippe auf die Zeile, um die einzelnen Ergebnisse mit Datum und Turnier aufzurufen. Suche nach Namen oder Spitznamen. Die Filter für Turnier, Zeitraum und Spielform gelten auch hier. Die Übersicht steht bei jeder Wertungsart zur Verfügung.

Für die Live-Tabelle zählen die Spiele des jeweiligen Turniers. Für die ewige Tabelle fasst Kickerboard die Spiele derselben Paarung über alle eigenen Turniere hinweg zusammen. Bei offenen Spielen steht diese bisherige Gesamtbilanz in der angezeigten Seitenreihenfolge. „Erstduell“ bedeutet, dass es bisher kein gewertetes Spiel dieser Paarung gibt.

1. **Paarungen bilden.** A gegen B und B gegen A ergeben dieselbe Begegnung. Auch A + B gegen C + D und D + C gegen B + A gehören zusammen. Andere Partner ergeben eine neue Begegnung. Offene und abgesagte Spiele zählen erst, wenn tatsächlich ein Ergebnis vorliegt.
2. **Tore zusammenzählen.** Die stärkere Seite erhält 5 Tore. Die andere erhält `5 × kleinere Torsumme / größere Torsumme`, abgerundet. So ergeben 5:3, 5:2 und 4:5 zusammen 14:10 und damit 5:3. Aus 27:28 wird 4:5. Bei Gleichstand gewinnt die Seite mit dem alphabetisch ersten hinterlegten Spielernamen 5:4. Spitznamen bleiben dabei unberücksichtigt.
3. **Alle Boni vorab gutschreiben.** Jeder startet pro Durchlauf mit dem Grundwert plus dem Bonus für jede eigene Begegnung. Bei den Standardwerten ergeben drei verschiedene Paarungen 100 + 3 × 10 = 130 Punkte. Wiederholungen derselben Paarung ändern nur das Torverhältnis.
4. **Punkte übertragen.** Jede Begegnung zählt pro Durchlauf genau einmal. Jeder Verlierer gibt den zum Ergebnis passenden Anteil seines aktuellen Punktestands ab. Die Gewinner teilen sich die Summe gleichmäßig. Bei Einzel gegen Doppel gelten die Doppelwerte. Alle Spieler behalten ihr eigenes Punktekonto. Bei nur einer Begegnung mit 5:3 im Einzel starten beide mit 110 Punkten. 4 % davon sind 4,40 Punkte. Das Ergebnis sind 114,40 und 105,60 Punkte.
5. **Durchläufe mitteln.** Die Reihenfolge wird für jeden Durchlauf neu gemischt. Der Zufallsgenerator startet bei jeder vollständigen Neuberechnung mit demselben Startwert, damit alle Geräte dieselbe Tabelle zeigen. Erst die Anzeige rundet den Mittelwert auf bis zu zwei Nachkommastellen.

Die folgenden Standardwerte lassen sich für Einzel und Doppel getrennt von 0 bis 100 % einstellen.

| Ergebnis | 5:0 | 5:1 | 5:2 | 5:3 | 5:4 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Einzel | 10 % | 9 % | 8 % | 4 % | 2 % |
| Doppel und Einzel gegen Doppel | 10 % | 9 % | 8 % | 4 % | 2 % |

Die Voreinstellung sind 1.000 Durchläufe, 100 Startpunkte und 10 Punkte je Begegnung. Möglich sind 1 bis 10.000 Durchläufe sowie jeweils 0 bis 1.000.000 Start- und Bonuspunkte. Bei dieser Wertung beziehen sich die Tabellenspalten für Siege, Niederlagen und Tore auf die zusammengefassten Begegnungen. Die Spielerstatistik zeigt darunter weiterhin alle einzelnen Spiele.

### Elo-Änderungen nach dem Spiel

Nach einem neuen Ergebnis siehst du kurz die aktualisierten Elo-Werte der Beteiligten und ihre Veränderung mit Vorzeichen. In der Turnieransicht und im Dashboard gilt dafür das **Turnier-Elo**. Bei einer anderen Turnierwertung zeigt die Ergebnismeldung das **Gesamt-Elo**, sofern Elo für die Gesamtwertung ausgewählt ist. Die Turniertabelle behält ihre eigene Wertung. Im Beispielturnier gibt es keine Änderung am Gesamt-Elo.

Die Differenz ergibt sich aus den gerundeten Werten vor und nach der Neuberechnung. Treffen mehrere Ergebnisse zwischen zwei Aktualisierungen ein, zeigt die Tabelle die gemeinsame Änderung. Beim Öffnen der Seite, beim Wechsel des Filters oder bei Korrekturen erscheint keine neue Spielmeldung. Bei reduzierter Bewegung im Betriebssystem siehst du die Werte direkt.

### Spielerstatistik

Öffne **Spieler → Statistik**, tippe in der Rangliste auf einen Namen oder wähle **Mein Profil → Meine Statistik**. Die Statistik ist für alle sichtbar. Das Profil selbst kann weiterhin nur die berechtigte Person bearbeiten.

- Wähle die Gesamtbilanz oder ein einzelnes Turnier. Die Platzierung und der Wert oben richten sich nach der gewählten Wertung. Die Gesamtbilanz verwendet die gewählte Gesamtwertung und lässt das Beispielturnier aus.
- Du siehst Spiele, Siege, Niederlagen, Teamtore, Siegquote und die aktuelle Serie. Die letzten fünf Ergebnisse stehen aus deiner Sicht von links nach rechts, das neueste rechts. Fehlt bei älteren Ergebnissen die Spielzeit, gilt die Reihenfolge nach Rundendatum und Spielplan.
- Die Aufteilung in Einzel und Doppel richtet sich nach deiner eigenen Seite. Im Doppel zählen die Teamtore. **Häufigstes Doppel** zeigt den Partner mit den meisten gemeinsamen Spielen und eure Siege.
- **Elo-Verlauf** zeigt bei Elo-Wertungen den Startwert und bis zu zwölf Zeitpunkte. Über die Pfeile kannst du einzelne Werte prüfen. Jeder Punkt berücksichtigt die bis dahin gewerteten Spiele mit den aktuellen Einstellungen. Korrekturen und gelöschte Spiele verändern deshalb auch den Verlauf.
- **Direktvergleich** zeigt Siege, Teamtore und die letzten fünf Duelle gegen eine ausgewählte Person. Gemeinsame Einsätze als Doppel stehen separat darunter. Für **Bestes Doppel** und **Schwierigster Gegner** braucht ihr mindestens zwei gemeinsame Spiele bzw. Begegnungen. Entscheidend ist die Siegquote, bei Gleichstand die Zahl der Spiele.
- Beim Öffnen aus der Rangliste übernimmt die Statistik die gewählten Zeit- und Spielformfilter. Über **Filter zurücksetzen** siehst du wieder alle Spiele der ausgewählten Wertung.

### Filter und Elo-Berechnung

Unter **Ranglisten** lassen sich Gesamt, Einzel und Doppel mit einem Turnier, Kalenderjahr und einem Monat als Stichtag kombinieren. Die Jahreswertung reicht von Januar bis zum Ende des ausgewählten Monats. Maßgeblich ist das Datum der jeweiligen Runde.

- Die Gesamt- und Turnierwertung berücksichtigt jede abgeschlossene Partie für alle Beteiligten. Im Einzel gegen Doppel zählt die Einzelperson in der Einzelrangliste, die beiden Teammitglieder in der Doppelrangliste.
- Jede Elo-Auswertung startet für alle bei 1000 Elo. Ein Doppel tritt mit dem Mittelwert beider Mitglieder an. Für Seite A ist die erwartete Siegchance `E = 1 / (1 + 10 ^ ((EloB − EloA) / 400))`. Jedes Mitglied von A erhält `K × Gewicht / 100 × (Siegwert − E)` Punkte, jedes Mitglied von B die gegenteilige Änderung. Der Siegwert ist 1 bei Sieg und 0 bei Niederlage. Die Torhöhe fließt in die Statistik ein.
- Die App mischt die passenden Partien wiederholt und wertet jede Reihenfolge sowie ihre Umkehrung aus. Ein fester Startwert des Zufallsgenerators macht die Anzeige reproduzierbar. Erst nach der Mittelung wird gerundet.
- Standard sind 1000 Durchläufe, K-Faktor 32 und jeweils 100 % für alle drei Spielformen. Sowohl für **Gesamt-Elo** als auch innerhalb einer **Turnierwertung** mit Elo lassen sich 100, 500, 1000 oder 2000 Durchläufe, ein K-Faktor von 1 bis 100 und Gewichte von 1 bis 300 % wählen. Bei gleicher Spielstärke und K-Faktor 32 ändern sich die Werte der Beteiligten in einem einzelnen Spiel bei 100 % um je 16 Elo, bei 50 % um je 8 Elo.

## Daten und Entwicklung

Die SQLite-Datei liegt in `data/kicker.sqlite`. Für eine vollständige Sicherung den Server zuerst beenden und den gesamten Ordner `data` kopieren. Der Spielstand einschließlich der Profil- und Turnierbilder ist auf 32 MiB begrenzt. Fotos der Galerie, Gästebuch, Reaktionen und Push-Anmeldungen liegen in separaten Tabellen. Die offene Ansicht prüft alle zwei Sekunden, ob es einen neueren Spielstand gibt.

Für einen leeren ersten Start kann vor der ersten Datenbankerstellung die Umgebungsvariable `DEMO=0` gesetzt werden. `PORT` ändert den Server-Port. Die gebaute App benötigt im Betrieb außer Node.js keine Paketinstallation.

### Installation aus dem Quellcode

Wenn du die Quelldateien ohne fertiges `dist` verwendest, führe mit aktivem Node.js ab Version 24 und npm im Projektordner die folgenden Befehle aus. Mit fnm kannst du vorher `fnm use 24` ausführen.

```sh
npm ci
npm run build
npm start
```

### Tests und Paketbau

```sh
npm test
node --test test/*.mjs
```

Mit `node --test test/livePlay.mjs test/king.mjs test/playerStats.mjs test/layouts.mjs` prüfst du die Live-Zählung, beide neuen Spielmodi, die Statistik und die Layouts. Mit `node test/encounterViews.mjs` prüfst du die Begegnungsübersicht, die Tabellen und die Neuberechnung auf einem zweiten Gerät. Mit `node test/tournamentScoring.mjs` und `node test/standingsBoard.mjs` prüfst du die Trennung von Turnierwertung und Gesamt-Elo auf mehreren Geräten und im Dashboard. Mit `node --test test/classic.mjs test/playoffBoard.mjs` prüfst du die Auslosung, Live-Tabellen, Freilose und den Turniersieg auf verschiedenen Bildschirmgrößen. Mit `node --test test/celebrations.mjs test/dashboardPhotos.mjs` prüfst du die Töne, die Vollbild-Effekte und die Fotohinweise im Dashboard. Die Browser-Tests verwenden separate Testdatenbanken, simulierte Kameras und simulierte OpenAI-Bildantworten. Sie prüfen Fotos, Gästebuch und Reaktionen zwischen zwei Sitzungen und die Registrierung des Service Workers mit simuliertem Push-Versand. Ist FFmpeg installiert, prüft ein zusätzlicher Test die Bildumwandlung mit einem synthetischen Testvideo. Die Tests erwarten Chromium unter `/usr/bin/chromium` oder einen Pfad in der Umgebungsvariable `CHROMIUM`. Für den zusätzlichen Test `node test/lan.mjs` brauchst du unter Linux eine aktive private IPv4-Adresse, Chromium und das NSS-Werkzeug `certutil`. Er nutzt einen temporären Zertifikatsspeicher, echtes HTTPS über die IP und einen simulierten Push-Dienst. Mit `node scripts/package.mjs` erstellst du nach dem Build ein neues Paket mit Startskripten und den Bibliotheken für Web Push und lokales HTTPS. Dafür muss das Programm `zip` verfügbar sein. Der Datenordner, lokale Schlüssel und die `.env` bleiben außerhalb des Pakets.

### Lizenz und Projektlinks

Kickerboard steht ab Version 1.1.0 unter der [Kickerboard Community Licence 1.0](LICENSE). Eigene Turniere sind auch mit Startgeld und kommerzieller Bewirtung erlaubt. Der Verkauf der Software und kostenpflichtiges Hosting für andere erfordern eine separate schriftliche Erlaubnis. Bei Weitergabe zum eigenständigen Betrieb musst du unter anderem den Quellcode einschließlich Änderungen unter derselben Lizenz bereitstellen. Die Nutzung im Browser bei deinem Turnier löst diese Pflicht allein nicht aus. Maßgeblich ist der englische Lizenztext.

Die vollständige Lizenz liegt im Hauptordner der ZIP-Datei. Unter **Weitere Optionen → Über Kickerboard** findest du die installierte Version, den Lizenztext und Links zum [Quellcode](https://github.com/dermuedejones/kickerboard), zu [Veröffentlichungen](https://github.com/dermuedejones/kickerboard/releases) und zur [Fehlermeldung](https://github.com/dermuedejones/kickerboard/issues).

Für Drittmaterial gelten die jeweiligen eigenen Bedingungen. Die Beispielporträts stammen von [Random User](https://randomuser.me/photos), die Namen und Partien sind erfunden. Das Tischkicker-Motiv wurde für diese App generiert. Hinweise zu den Bibliotheken und Schriften stehen in `public/THIRD_PARTY_LICENSES.txt`.

### Eine Version veröffentlichen

Der Workflow [Release Kickerboard](https://github.com/dermuedejones/kickerboard/actions/workflows/release.yml) läuft bei einem Push auf `main`, bei Versions-Tags wie `v1.2.3` und auf manuellen Aufruf in GitHub Actions. Er nutzt Node.js 24, baut die App, führt die Tests einschließlich der Turnierwertung, der Projektinformationen und des Update-Dialogs aus und prüft das entpackte Paket auf einem lokalen Testserver. Erst danach erhält der Veröffentlichungsjob Schreibzugriff. Er nutzt das kurzlebige GitHub-Token des Workflows. Es ist kein eigener API-Schlüssel erforderlich.

Für eine neue Version erhöhe die Paketversion im Format `X.Y.Z`, zum Beispiel mit `npm version patch --no-git-tag-version`. Übernimm `package.json` und `package-lock.json` zusammen mit deinen Änderungen in den Commit auf `main`. Der Workflow erstellt den passenden Tag und veröffentlicht **Kickerboard.zip**, **Kickerboard.zip.sha256** und **LICENSE**. Bereits veröffentlichte Versionen bleiben unverändert. Bei einem manuellen Start wähle `main` oder einen Versions-Tag, der zur Paketversion passt.

Lokal kannst du das Paket nach dem Build mit `node scripts/package.mjs` erstellen und mit `node scripts/check-package.mjs` prüfen. Mit `node scripts/check-install.mjs` prüfst du unter Linux anschließend ein echtes Update mit zwei Testpaketen, einer simulierten GitHub-Verbindung, HTTPS, Neustart und Wiederherstellung in einem temporären Verzeichnis. Für Paketbau und diese Tests werden `zip` und `unzip` benötigt. Die automatische Installation selbst braucht nur Node.js ab Version 24. Die Prüfsumme eines direkt heruntergeladenen Pakets kannst du mit `Get-FileHash .\Kickerboard.zip -Algorithm SHA256` in PowerShell mit dem Wert in `Kickerboard.zip.sha256` vergleichen.
