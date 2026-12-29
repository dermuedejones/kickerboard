import { useContext, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CheckCircle2, ChevronRight, Download, RefreshCw } from 'lucide-react'
import { version } from '../package.json'
import type { UpdateState } from './managedUpdate'
import { UpdateNoticeContext } from './useUpdateNotice'
import './updatePanel.css'

type Release = { current:string, latest:string|null, available:boolean, installable?:boolean }
type Task = 'check' | 'download'
type InstallStatus = UpdateState & { current:string }
type Attempt = { target:string, request?:Promise<string | undefined> }
const updateKey = 'kicker-update-target'
const checkServer = 'Prüfe das Startfenster auf dem Server-PC.'

// Keep an in-flight POST alive when settings close. After a reload only the
// target survives, so recovering an update can never trigger a second install.
let pending:Attempt | undefined
function remember(attempt?:Attempt) {
  pending = attempt
  try {
    if (attempt) sessionStorage.setItem(updateKey, attempt.target)
    else sessionStorage.removeItem(updateKey)
  } catch { /* In-memory recovery still works while the page is open. */ }
}

function recover():Attempt | undefined {
  if (pending) return pending
  try {
    const target = sessionStorage.getItem(updateKey)
    if (target) return { target }
  } catch { /* Storage is disabled. */ }
}

async function install(target:string):Promise<string | undefined> {
  try {
    const response = await fetch('/api/updates/install', {
      method:'POST', headers:{ 'Content-Type':'application/json' },
      body:JSON.stringify({ version:target, confirm:true }), signal:AbortSignal.timeout(135_000),
    })
    if (response.status === 202) return
    const problem = await response.json().catch(() => null)
    if (typeof problem?.error === 'string' && problem.error) return problem.error
    if (response.status < 500) return 'Die Installation konnte nicht gestartet werden. ' + checkServer
  } catch {
    // The restart may have interrupted the response. Ask the local server.
  }
}

function description(release:Release) {
  const { current, latest, available } = release
  if (!latest) return 'Auf GitHub wurde noch keine Version veröffentlicht.'
  if (available) return 'Version ' + latest + ' ist verfügbar.'
  if (latest === current) return 'Kickerboard ist auf dem neuesten Stand.'
  return 'Deine Installation ist neuer als die letzte Veröffentlichung (' + latest + ').'
}

export function UpdatePanel() {
  const updates = useContext(UpdateNoticeContext)
  const [release, setRelease] = useState<Release>()
  const [task, setTask] = useState<Task>()
  const [error, setError] = useState('')
  const [downloaded, setDownloaded] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [attempt, setAttempt] = useState(recover)
  const [progress, setProgress] = useState<InstallStatus>()
  const [disconnected, setDisconnected] = useState(false)
  const request = useRef<AbortController | null>(null)
  const guide = useRef<HTMLDetailsElement>(null)
  useEffect(() => () => request.current?.abort(), [])
  const latest = release && (release.available || release.latest === release.current) ? release.latest : null
  const automatic = !!latest && release?.available && release.installable === true

  function begin() {
    if (!latest || !confirm || !automatic || attempt || pending) return
    const next = { target:latest, request:install(latest) }
    remember(next)
    setAttempt(next)
    setConfirm(false)
  }

  useEffect(() => {
    if (!attempt) return
    const { target, request:staging } = attempt
    let active = true
    let timer:number
    let idle = 0
    function fail(message:string) {
      remember()
      setAttempt(undefined)
      setDisconnected(false)
      setError(message)
    }
    async function poll() {
      try {
        const response = await fetch('/api/updates/status', { cache:'no-store', signal:AbortSignal.timeout(6000) })
        if (!active) return
        if ([502,503,504].includes(response.status)) throw new Error()
        if (!response.ok) return fail('Der Update-Status ist nicht verfügbar. ' + checkServer)
        const info:InstallStatus = await response.json()
        if (!active) return
        if (typeof info?.current !== 'string' || typeof info.phase !== 'string') throw new Error()
        setDisconnected(false)
        if (info.current === target && (info.phase === 'updated' || info.phase === 'ready')) {
          setProgress({ ...info, phase:'updated' })
          timer = window.setTimeout(() => {
            remember()
            location.reload()
          }, 3000)
          return
        }
        if (info.phase === 'ready' || info.phase === 'updated' || (info.target && info.target !== target)) {
          // A lost request may have left only a previous attempt's status.
          if (++idle >= 3) return fail('Die Installation von Version ' + target + ' wurde nicht bestätigt. ' + checkServer)
        } else {
          setProgress(info)
          if (info.phase === 'rollback' || info.phase === 'failed') {
            const outcome = info.phase === 'rollback' ? 'Die vorherige Version wurde wiederhergestellt.' : 'Das letzte Update ist fehlgeschlagen.'
            return fail([outcome, info.error, checkServer].filter(Boolean).join(' '))
          }
        }
      } catch {
        if (!active) return
        setDisconnected(true)
      }
      timer = window.setTimeout(poll, 1500)
    }
    async function watch() {
      const problem = await staging
      if (!active) return
      if (problem) fail(problem)
      else await poll()
    }
    void watch()
    return () => { active = false; clearTimeout(timer) }
  }, [attempt])

  async function run(action:Task) {
    if (request.current || (action === 'download' && !latest)) return
    const controller = new AbortController()
    request.current = controller
    setTask(action)
    setError('')
    setDownloaded(false)
    setProgress(undefined)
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
        updates?.record(info)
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

  const updated = progress?.phase === 'updated'
  const status = updated ? 'Version ' + progress.current + ' ist installiert. Die Seite wird neu geladen.'
    : disconnected ? 'Verbindung unterbrochen. Kickerboard verbindet sich automatisch wieder. Falls das länger dauert, prüfe das Startfenster auf dem Server-PC.'
    : attempt && progress?.phase === 'restarting' ? 'Der Server startet neu …'
    : attempt ? 'Version ' + attempt.target + ' wird vorbereitet. Der Download kann bis zu zwei Minuten dauern.'
    : task === 'check' ? 'Suche auf GitHub …' : task === 'download' ? 'ZIP-Datei wird vorbereitet …'
    : downloaded ? 'Download von Version ' + latest + ' gestartet. Die Installation erfolgt manuell.'
    : release && !confirm && !progress ? description(release)
    : !release && !error && updates?.notice?.available ? 'Version ' + updates.notice.latest + ' ist verfügbar.' : ''
  return <section className="updates" aria-labelledby="updates-title">
    <div className="updates-header">
      <div>
        <h3 id="updates-title">Kickerboard-Updates</h3>
        <span>Installiert · Version {progress?.current ?? release?.current ?? version}</span>
      </div>
      <a href="https://github.com/dermuedejones/kickerboard/releases" target="_blank" rel="noopener noreferrer"
        aria-label="Versionen auf GitHub" title="Versionen auf GitHub">GitHub <ArrowUpRight size={16}/></a>
    </div>
    {updates?.notice && <label className="updates-polling">
      <input type="checkbox" checked={updates.saving ? !updates.notice.enabled : updates.notice.enabled} aria-label="Automatisch nach Updates suchen"
        disabled={updates.saving || !!task || !!attempt || confirm}
        onChange={event => updates.setEnabled(event.target.checked)}/>
      <span>Automatisch nach Updates suchen
        <small>Alle 6 Stunden bei aktiver Hauptleitung. Installation nur nach Bestätigung.</small>
      </span>
    </label>}
    {updates?.error && <p className="alert" role="alert">{updates.error}
      {!updates.notice && <button className="btn outline" type="button" onClick={updates.load}>Erneut versuchen</button>}
    </p>}
    <div role="status" className="updates-status">
      {attempt && !updated && <RefreshCw size={16} className="checking"/>}
      {(updated || (!task && !attempt && latest && (downloaded || latest === release?.current))) && <CheckCircle2 size={16}/>}
      {status}
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {progress?.backup && <p className="updates-backup">Sicherung auf dem Server-PC<br/><code>{progress.backup}</code></p>}
    {confirm && <div className="updates-confirm" role="group" aria-label="Update bestätigen">
      <strong>Version {latest} installieren?</strong>
      <p>Kickerboard sichert den Ordner <code>data</code> und, falls vorhanden, die Datei <code>.env</code> unter <code>backups/</code> auf dem Server-PC.</p>
      <p>Der Server startet automatisch neu. In dieser Zeit ist die App kurz für alle Geräte nicht erreichbar. Schlägt der Start fehl, wird die bisherige Version automatisch wiederhergestellt.</p>
      <div className="updates-controls">
        <button type="button" className="btn primary" onClick={begin}>Jetzt installieren</button>
        <button type="button" className="btn outline" onClick={() => setConfirm(false)}>Abbrechen</button>
      </div>
    </div>}
    {!attempt && !confirm && <>
      {automatic && <button type="button" className="btn primary updates-install" disabled={!!task}
        onClick={() => {
          setDownloaded(false)
          setError('')
          setProgress(undefined)
          setConfirm(true)
        }}><RefreshCw size={17}/>Automatisch aktualisieren</button>}
      <div className="updates-controls">
        {latest && <button type="button" className={'btn ' + (release?.available && !automatic ? 'primary' : 'outline')}
          disabled={!!task} onClick={() => run('download')}><Download size={17}/>Kickerboard.zip herunterladen</button>}
        <button type="button" aria-label="Nach Updates suchen" title="Nach Updates suchen"
          className="btn outline" disabled={!!task || updates?.saving} onClick={() => run('check')}>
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
    </>}
  </section>
}
