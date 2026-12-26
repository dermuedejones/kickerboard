import { eloOnly } from './Scoring'
import { useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { Actions, Dialog, useApp } from './ui'
import { today } from './seed'
import type { State } from './types'

type Backup = Omit<State,'version'>

export function BackupEditor() {
  const {data,save,busy} = useApp()
  const file = useRef<HTMLInputElement>(null)
  const [backup,setBackup] = useState<Backup | null>(null)
  const [name,setName] = useState('')
  const [problem,setProblem] = useState('')
  const [confirmed,setConfirmed] = useState(false)
  const [reading,setReading] = useState(false)
  function download() {
    const {players,tournaments,settings} = data
    const json = JSON.stringify({format:'kickerboard-1',players,tournaments,settings})
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([json], {type:'application/json'}))
    link.download = 'Kickerboard-' + today() + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 5000)
  }
  async function load(input: File) {
    setProblem('')
    setConfirmed(false)
    setBackup(null)
    setReading(true)
    try {
      if (input.size > 32*1024*1024) throw new Error()
      const contents = JSON.parse(await input.text())
      if (contents?.format !== 'kickerboard-1' || !Array.isArray(contents.players) ||
          !Array.isArray(contents.tournaments) || !contents.settings) throw new Error()
      const { players,tournaments,settings }: Backup = contents
      // Old backups used their own global settings for every tournament.
      // Restore those even when a tournament already exists on this server.
      const restored = tournaments.map(t => t.scoring === undefined
        ? { ...t, scoring: { mode: 'elo' as const, elo: eloOnly(settings) } } : t)
      setName(input.name)
      setBackup({players,tournaments:restored,settings})
    } catch {
      setProblem('Bitte wähle eine gültige Kickerboard-Sicherung bis 32 MB aus.')
    } finally { setReading(false) }
  }
  return <Dialog title="Datensicherung">
    <p className="hint">Die JSON-Datei sichert Spieler, Profil- und Turnierbilder, Turniere, Ergebnisse, Turnierwertungen und die Einstellungen der Gesamtwertung. Für eine vollständige Sicherung mit Galerie, Gästebuch, Reaktionen und lokalen Schlüsseln stoppe den Server und kopiere den ganzen Ordner „data“. Bewahre ihn vertraulich auf.</p>
    <button className="btn primary" onClick={download}><Download size={17}/>Sicherung herunterladen</button>
    <h3>Sicherung einlesen</h3>
    <p className="hint">Damit kannst du deine Daten auf einen anderen Rechner übertragen oder einen früheren Stand wiederherstellen.</p>
    <input type="file" accept=".json,application/json" hidden ref={file} aria-label="Sicherungsdatei" onChange={e => {
      const input = e.target.files?.[0]
      if (input) load(input)
      e.target.value = ''
    }}/>
    <button className="btn outline" disabled={busy || reading} onClick={() => file.current?.click()}><Upload size={17}/>Datei auswählen</button>
    {problem && <p className="alert" role="alert">{problem}</p>}
    {backup && <>
      <p className="hint">{name} · {backup.players.length} Spieler · {backup.tournaments.length} Turniere</p>
      <label className="alert"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>Die Sicherung ersetzt die bisherigen Spieler- und Turnierdaten für alle Geräte. Bei Turnieren, die in der Sicherung fehlen, werden auch Galerie, Gästebuch und Reaktionen gelöscht.</label>
    </>}
    <Actions label={backup ? 'Abbrechen' : 'Schließen'}>
      {backup && <button className="btn danger" disabled={!confirmed || busy} onClick={() => save(backup,'Sicherung eingelesen','#turniere')}>Daten ersetzen</button>}
    </Actions>
  </Dialog>
}
