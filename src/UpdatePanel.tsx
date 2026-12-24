import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CheckCircle2, ChevronRight, Download, RefreshCw } from 'lucide-react'
import { version } from '../package.json'
import './updatePanel.css'

type Release = { current:string, latest:string|null, available:boolean }
type Task = 'check' | 'download'

function description(release:Release) {
  const { current, latest, available } = release
  if (!latest) return 'Auf GitHub wurde noch keine Version veröffentlicht.'
  if (available) return 'Version ' + latest + ' ist verfügbar.'
  if (latest === current) return 'Kickerboard ist auf dem neuesten Stand.'
  return 'Deine Installation ist neuer als die letzte Veröffentlichung (' + latest + ').'
}

export function UpdatePanel() {
  const [release, setRelease] = useState<Release>()
  const [task, setTask] = useState<Task>()
  const [error, setError] = useState('')
  const [downloaded, setDownloaded] = useState(false)
  const request = useRef<AbortController | null>(null)
  const guide = useRef<HTMLDetailsElement>(null)
  useEffect(() => () => request.current?.abort(), [])
  const latest = release && (release.available || release.latest === release.current) ? release.latest : null

  async function run(action:Task) {
    if (request.current || (action === 'download' && !latest)) return
    const controller = new AbortController()
    request.current = controller
    setTask(action)
    setError('')
    setDownloaded(false)
    if (action === 'check') setRelease(undefined)
    const fallback = (action === 'check' ? 'Update-Suche' : 'Download') +
      ' fehlgeschlagen. Prüfe die Verbindung zum Server und versuche es erneut.'
    try {
      const path = action === 'check' ? '/api/updates' : '/api/updates/download?version=' + encodeURIComponent(latest!)
      const response = await fetch(path, { cache:'no-store', signal:controller.signal })
      if (!response.ok) {
        const problem = await response.json()
        setError(typeof problem?.error === 'string' && problem.error ? problem.error : fallback)
        return
      }
      if (action === 'check') {
        const info = await response.json()
        if (typeof info?.current !== 'string' || typeof info.available !== 'boolean'
          || (info.latest !== null && typeof info.latest !== 'string')) throw new Error()
        setRelease(info)
        return
      }
      const file = await response.blob()
      if (controller.signal.aborted) return
      if (!file.size || !/^application\/(zip|octet-stream|x-zip-compressed)\b/i.test(file.type)) {
        setError('Der Server hat keine ZIP-Datei geliefert. Suche erneut nach Updates.')
        return
      }
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = 'Kickerboard.zip'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
      setDownloaded(true)
      if (guide.current) guide.current.open = true
    } catch {
      if (!controller.signal.aborted) setError(fallback)
    } finally {
      request.current = null
      setTask(undefined)
    }
  }

  const status = task === 'check' ? 'Suche auf GitHub …' : task === 'download' ? 'ZIP-Datei wird vorbereitet …'
    : downloaded ? 'Download von Version ' + latest + ' gestartet. Die Installation erfolgt manuell.'
    : release ? description(release) : ''
  return <section className="updates" aria-labelledby="updates-title">
    <div className="updates-header">
      <div>
        <h3 id="updates-title">Kickerboard-Updates</h3>
        <span>Installiert · Version {release?.current ?? version}</span>
      </div>
      <a href="https://github.com/dermuedejones/kickerboard/releases" target="_blank" rel="noopener noreferrer"
        aria-label="Versionen auf GitHub" title="Versionen auf GitHub">GitHub <ArrowUpRight size={16}/></a>
    </div>
    <div role="status" className="updates-status">
      {!task && latest && (downloaded || latest === release?.current) && <CheckCircle2 size={16}/>}
      {status}
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    <div className="updates-controls">
      {latest && <button type="button" className={'btn ' + (release?.available ? 'primary' : 'outline')}
        disabled={!!task} onClick={() => run('download')}><Download size={17}/>Kickerboard.zip herunterladen</button>}
      <button type="button" aria-label="Nach Updates suchen" title="Nach Updates suchen"
        className="btn outline" disabled={!!task} onClick={() => run('check')}>
        <RefreshCw size={16} className={task === 'check' ? 'checking' : ''}/>{!latest && 'Nach Updates suchen'}
      </button>
    </div>
    {latest && <details ref={guide}>
      <summary><ChevronRight size={16}/>Anleitung zum Aktualisieren</summary>
      <ol>
        <li>Auf dem Server-PC Kickerboard stoppen. Den Ordner <code>data</code> und die vorhandene <code>.env</code> sichern.</li>
        <li>Die ZIP-Datei in einen neuen Ordner entpacken. <code>data</code> und ggf. <code>.env</code> neben die neue <code>server.ts</code> kopieren.</li>
        <li>Die neue Version starten und Kickerboard auf allen Geräten neu laden.</li>
      </ol>
    </details>}
  </section>
}
