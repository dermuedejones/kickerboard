import { useEffect, useRef, useState } from 'react'
import { ImagePlus, RotateCcw, Sparkles } from 'lucide-react'
import { Actions, Dialog, useApp } from './ui'
import './brandingEditor.css'

const defaultTitle = 'Kickerboard'
const fileTypes = ['image/png', 'image/jpeg', 'image/webp']
const invalidFile = 'Bitte wähle eine PNG-, JPEG- oder WebP-Datei.'
const generationError = 'Keine gültige Bildantwort erhalten. Prüfe vor einem neuen Versuch den API-Verbrauch.'
type Icons = { small:string, large:string }

async function resizeIcon(file:Blob):Promise<Icons> {
  if (file.size > 10 * 1024 * 1024) throw new Error('Das Bild darf höchstens 10 MB groß sein.')
  // The chooser's accept list alone does not exclude renamed SVG files.
  const header = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  const raster = header.startsWith('\x89PNG\r\n\x1a\n') || header.startsWith('\xff\xd8\xff') ||
    (header.startsWith('RIFF') && header.slice(8) === 'WEBP')
  if (!raster || (file.type && !fileTypes.includes(file.type))) throw new Error(invalidFile)

  const bitmap = await createImageBitmap(file)
  try {
    const side = Math.min(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    function render(size:number) {
      canvas.width = canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Das Symbol konnte nicht verarbeitet werden.')
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size)
      return canvas.toDataURL('image/png')
    }
    return { small:render(192), large:render(512) }
  } finally { bitmap.close() }
}

async function generateIcon(prompt:string) {
  const response = await fetch('/api/art', {
    method:'POST', headers:{ 'Content-Type':'application/json' },
    body:JSON.stringify({ prompt, kind:'icon' }),
  }).catch(() => { throw new Error(generationError) })
  const result = await response.json().catch(() => null)
  if (!response.ok || typeof result?.image !== 'string' || !result.image.startsWith('data:image/png;base64,')) {
    throw new Error(result?.error || generationError)
  }
  return (await fetch(result.image)).blob()
}

export function BrandingEditor() {
  const { branding:current, busy, action } = useApp()
  // Keep the revision this draft started from even if another device saves.
  const [branding] = useState(current)
  const [title, setTitle] = useState(branding.title)
  // An absent change keeps the saved image, while null restores the project mark.
  const [icons, setIcons] = useState<Icons | null>()
  const [ai, setAi] = useState(false)
  const [key, setKey] = useState<'checking'|'ready'|'missing'|'error'>('checking')
  const [customPrompt, setCustomPrompt] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const name = title.trim()
  const icon = icons === undefined ? branding.icon : icons?.large
  const changed = name !== branding.title || icons !== undefined
  const disabled = busy || loading
  const prompt = customPrompt ?? 'Quadratisches App-Symbol für „' + (name || defaultTitle) +
    '“. Eine Tischkickerfigur mit Ball, klare Konturen und starke Kontraste. Mittig, ohne Schrift, auch klein gut erkennbar.'

  useEffect(() => {
    if (!ai) return
    const controller = new AbortController()
    fetch('/api/art', { cache:'no-store', signal:controller.signal })
      .then(async response => {
        const info = await response.json()
        if (!response.ok || typeof info?.configured !== 'boolean') throw new Error()
        if (!controller.signal.aborted) setKey(info.configured ? 'ready' : 'missing')
      })
      .catch(() => { if (!controller.signal.aborted) setKey('error') })
    return () => controller.abort()
  }, [ai])

  async function load(file?:File) {
    if (disabled || (!file && (!ai || key !== 'ready' || !prompt.trim()))) return
    setError('')
    setLoading(true)
    try {
      const source = file ?? await generateIcon(prompt.trim())
      setIcons(await resizeIcon(source))
      setAi(false)
      preview.current?.scrollIntoView({ block:'nearest' })
    } catch (e) {
      setError(e instanceof Error && e.name === 'Error' ? e.message :
        file ? 'Das Bild konnte nicht gelesen werden. Bitte wähle eine andere Datei.' : generationError)
    } finally { setLoading(false) }
  }

  function resetIcon() {
    setIcons(branding.icon ? null : undefined)
    setError('')
  }

  return <Dialog title="Seitentitel & Symbol">
    <form className="branding-editor" onSubmit={async event => {
      event.preventDefault()
      if (disabled || !name || !changed) return
      const iconChange = icons === undefined ? {} : { icons }
      await action('branding', { title:name, revision:branding.revision, ...iconChange }, 'Seitentitel und Symbol gespeichert')
    }}>
      <div className="branding-preview" ref={preview} role="group" aria-label="Vorschau der Kopfzeile">
        <img src={icon || '/mark.svg'} alt="Symbolvorschau" width={44} height={44}
          className={icon ? undefined : 'branding-mark'}/>
        <strong title={name || defaultTitle}>{name || defaultTitle}</strong>
      </div>
      <p className="hint small">Nach dem Speichern gelten die Änderungen für alle Geräte.</p>

      <div className="branding-label">
        <label htmlFor="branding-title">Seitentitel</label>
        <span>{title.length} / 60</span>
      </div>
      <div className="branding-input">
        <input id="branding-title" value={title} required maxLength={60} disabled={disabled}
          placeholder={defaultTitle} onChange={event => setTitle(event.target.value)}/>
        {title !== defaultTitle && <button type="button" className="icon-btn" title="Titel zurücksetzen"
          aria-label="Titel zurücksetzen" disabled={disabled} onClick={() => setTitle(defaultTitle)}>
          <RotateCcw size={16}/>
        </button>}
      </div>
      <div className="branding-label">
        <span>Symbol</span>
        {icon && <button type="button" className="text-button" disabled={disabled} onClick={resetIcon}>
          <RotateCcw size={14}/>Symbol zurücksetzen
        </button>}
      </div>
      <div className="branding-choices">
        <button type="button" className="btn outline" aria-label="Symbol hochladen"
          disabled={disabled} onClick={() => input.current?.click()}><ImagePlus size={17}/>Hochladen</button>
        <input hidden ref={input} type="file" aria-label="Symboldatei" accept={fileTypes.join(',')}
          disabled={disabled} onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void load(file)
          }}/>
        <button type="button" className="btn outline" aria-label="Symbol generieren" aria-expanded={ai}
          disabled={disabled} onClick={() => {
            setKey('checking')
            setError('')
            setAi(!ai)
          }}><Sparkles size={17}/>Generieren</button>
      </div>
      <p className="hint small">PNG, JPEG oder WebP bis 10 MB. Kickerboard schneidet das Bild mittig auf ein Quadrat zu.</p>
      {ai && <div className="branding-ai">
        <label className="field">Bildbeschreibung
          <textarea aria-label="Bildbeschreibung" maxLength={3000} rows={4} value={prompt} disabled={disabled}
            onChange={event => setCustomPrompt(event.target.value)}/>
        </label>
        {customPrompt !== undefined && <button className="text-button" type="button" disabled={disabled}
          onClick={() => setCustomPrompt(undefined)}>Vorschlag aus dem Titel übernehmen</button>}
        {key === 'checking' && <p className="hint small" role="status">Servereinstellungen werden geprüft …</p>}
        {key === 'missing' && <p className="hint small" role="status">Auf dem Server fehlt der OpenAI-API-Schlüssel.
          Hinterlege <code>OPENAI_API_KEY</code> in der Datei <code>.env</code> und starte Kickerboard neu.</p>}
        {key === 'error' && <p className="alert" role="alert">Die Servereinstellungen konnten nicht geprüft werden.
          Öffne „Generieren“ erneut.</p>}
        <p id="branding-cost" className="hint small">OpenAI erhält die Bildbeschreibung. Jede Generierung kann Kosten
          über den auf dem Server hinterlegten API-Schlüssel verursachen.</p>
        <button className="btn primary" type="button" aria-describedby="branding-cost"
          disabled={disabled || key !== 'ready' || !prompt.trim()} onClick={() => void load()}>
          <Sparkles size={16}/>Mit OpenAI generieren
        </button>
      </div>}
      {loading && <p className="hint small" role="status">Symbol wird vorbereitet …</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="text-button branding-reset" type="button" disabled={disabled || (title === defaultTitle && !icon)}
        onClick={() => { setTitle(defaultTitle); resetIcon() }}><RotateCcw size={14}/>Alles zurücksetzen</button>
      <Actions>
        <button type="submit" className="btn primary" disabled={disabled || !name || !changed}>Speichern</button>
      </Actions>
    </form>
  </Dialog>
}
