import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { Check, ChevronRight, Moon, Palette, Sun } from 'lucide-react'
import { Dialog, useApp } from './ui'

const palettes = [
  { id: 'classic', name: 'Klassisch' },
  { id: 'christmas', name: 'Weihnachten' },
  { id: 'birthday', name: 'Geburtstag' },
  { id: 'party', name: 'Party' },
  { id: 'arcade', name: 'Neon Arcade' },
  { id: 'stadium', name: 'Flutlicht' },
  { id: 'retro', name: 'Retro' },
  { id: 'oktoberfest', name: 'Oktoberfest' },
] as const

type Appearance = { mode: 'light'|'dark', palette: typeof palettes[number]['id'] }
const defaults: Appearance = {mode:'light', palette:'classic'}
const Preferences = createContext<{current: Appearance, select: (next: Appearance) => void} | null>(null)

function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem('kicker-palette')
    return {
      mode: localStorage.getItem('kicker-theme') === 'dark' ? 'dark' : 'light',
      palette: palettes.find(p => p.id === saved)?.id ?? defaults.palette,
    }
  } catch { return defaults }
}

// Appearance belongs to the browser. A second dashboard tab follows changes
// without writing preferences into shared player or tournament data.
export function AppearanceProvider({children}: {children: ReactNode}) {
  const [current, select] = useState(readAppearance)
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = current.mode
    root.dataset.palette = current.palette
    const chrome = getComputedStyle(root).getPropertyValue('--browser-color').trim()
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', chrome)
    try {
      localStorage.setItem('kicker-theme', current.mode)
      localStorage.setItem('kicker-palette', current.palette)
    } catch { /* The current tab still works when storage is disabled. */ }
  }, [current])
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === 'kicker-theme' || e.key === 'kicker-palette') select(readAppearance())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  return <Preferences.Provider value={{current,select}}>{children}</Preferences.Provider>
}

export function ModeButton() {
  const { current, select } = useContext(Preferences)!
  const dark = current.mode === 'dark'
  const label = dark ? 'Hellmodus' : 'Dunkelmodus'
  return <button type="button"
    onClick={() => select({...current,mode:dark?'light':'dark'})}>
    {dark ? <Sun/> : <Moon/>}{label}
  </button>
}

export function AppearanceButton({dashboard=false}: {dashboard?:boolean}) {
  const { show } = useApp()
  const { current } = useContext(Preferences)!
  return <button type="button" className="appearance-switch" title="Darstellung" aria-label="Darstellung"
    aria-haspopup="dialog" onClick={()=>show(<AppearanceDialog dashboard={dashboard}/>)}>
    <Palette size={21}/>
    {!dashboard && <>Darstellung<i aria-hidden="true" data-swatch={current.palette}/><ChevronRight/></>}
  </button>
}

function AppearanceDialog({dashboard}: {dashboard:boolean}) {
  const { close } = useApp()
  const { current, select } = useContext(Preferences)!
  return <Dialog title="Darstellung">
    {!dashboard && <div role="group" aria-label="Anzeigemodus" className="segmented appearance-modes">
      <button aria-pressed={current.mode==='light'} onClick={()=>select({...current, mode:'light'})}><Sun size={17}/>Hell</button>
      <button aria-pressed={current.mode==='dark'} onClick={()=>select({...current, mode:'dark'})}><Moon size={17}/>Dunkel</button>
    </div>}
    <h3 id="palette-heading">Farbschema</h3>
    <div role="group" aria-labelledby="palette-heading" className="palettes">
      {palettes.map(({id,name})=>
        <button key={id} type="button" className="palette-card" data-swatch={id} aria-pressed={current.palette===id}
          onClick={()=>select({...current,palette:id})}>
          <img alt="" src={'/themes/'+id+'.svg'}/>
          <span>{name}<i aria-hidden="true"/></span>
          {current.palette===id && <b aria-hidden="true"><Check size={15}/></b>}
        </button>
      )}
    </div>
    <div className="actions appearance-actions">
      <small>Gilt für diesen Browser.</small>
      <button className="btn primary" type="button" onClick={close}>Fertig</button>
    </div>
  </Dialog>
}
