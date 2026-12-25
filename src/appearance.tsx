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

type Mode = 'light'|'dark'
type Appearance = { mode: Mode, dashboardMode: Mode, palette: typeof palettes[number]['id'] }
const defaults: Appearance = {mode:'light', dashboardMode:'dark', palette:'classic'}
const keys = {mode:'kicker-theme', dashboardMode:'kicker-dashboard-theme', palette:'kicker-palette'}
const Preferences = createContext<{
  current: Appearance
  select: <K extends keyof Appearance>(key:K, value:Appearance[K]) => void
  setDashboard: (visible:boolean) => void
} | null>(null)

function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(keys.palette)
    return {
      mode: localStorage.getItem(keys.mode) === 'dark' ? 'dark' : 'light',
      dashboardMode: localStorage.getItem(keys.dashboardMode) === 'light' ? 'light' : 'dark',
      palette: palettes.find(p => p.id === saved)?.id ?? defaults.palette,
    }
  } catch { return defaults }
}

// The palette is shared across tabs. The dashboard keeps its own brightness,
// including any dialogs opened over the fullscreen display.
export function AppearanceProvider({children}: {children: ReactNode}) {
  const [current, setCurrent] = useState(readAppearance)
  const [dashboard, setDashboard] = useState(false)
  function select<K extends keyof Appearance>(key:K, value:Appearance[K]) {
    setCurrent(previous => ({...previous, [key]:value}))
    try { localStorage.setItem(keys[key], value) } catch { /* Still active in this tab. */ }
  }
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = dashboard ? current.dashboardMode : current.mode
    root.dataset.dashboardTheme = current.dashboardMode
    root.dataset.palette = current.palette
    const color = dashboard && current.dashboardMode === 'light' ? '--floor' : '--browser-color'
    const chrome = getComputedStyle(root).getPropertyValue(color).trim()
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', chrome)
  }, [current,dashboard])
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || Object.values(keys).includes(e.key)) setCurrent(readAppearance())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  return <Preferences.Provider value={{current,select,setDashboard}}>{children}</Preferences.Provider>
}

export function ModeButton() {
  const { current, select } = useContext(Preferences)!
  const dark = current.mode === 'dark'
  const label = dark ? 'Hellmodus' : 'Dunkelmodus'
  return <button type="button"
    onClick={() => select('mode',dark?'light':'dark')}>
    {dark ? <Sun/> : <Moon/>}{label}
  </button>
}

export function AppearanceButton({dashboard=false}: {dashboard?:boolean}) {
  const { show } = useApp()
  const { current,setDashboard } = useContext(Preferences)!
  useLayoutEffect(() => {
    if (!dashboard) return
    setDashboard(true)
    return () => setDashboard(false)
  }, [dashboard,setDashboard])
  return <button type="button" className="appearance-switch" title="Darstellung" aria-label="Darstellung"
    aria-haspopup="dialog" onClick={()=>show(<AppearanceDialog dashboard={dashboard}/>)}>
    <Palette size={21}/>
    {!dashboard && <>Darstellung<i aria-hidden="true" data-swatch={current.palette}/><ChevronRight/></>}
  </button>
}

function AppearanceDialog({dashboard}: {dashboard:boolean}) {
  const { close } = useApp()
  const { current, select } = useContext(Preferences)!
  const key = dashboard ? 'dashboardMode' : 'mode'
  return <Dialog title="Darstellung">
    <div role="group" aria-label={dashboard ? 'Dashboard-Modus' : 'Anzeigemodus'} className="segmented appearance-modes">
      <button aria-pressed={current[key]==='light'} onClick={()=>select(key,'light')}><Sun size={17}/>Hell</button>
      <button aria-pressed={current[key]==='dark'} onClick={()=>select(key,'dark')}><Moon size={17}/>Dunkel</button>
    </div>
    <h3 id="palette-heading">Farbschema</h3>
    <div role="group" aria-labelledby="palette-heading" className="palettes">
      {palettes.map(({id,name})=>
        <button key={id} type="button" className="palette-card" data-swatch={id} aria-pressed={current.palette===id}
          onClick={()=>select('palette',id)}>
          <img alt="" src={'/themes/'+id+'.svg'}/>
          <span>{name}<i aria-hidden="true"/></span>
          {current.palette===id && <b aria-hidden="true"><Check size={15}/></b>}
        </button>
      )}
    </div>
    <div className="actions appearance-actions">
      <small>{dashboard ? 'Hell und Dunkel gelten nur fürs Dashboard.' : 'Gilt für diesen Browser.'}</small>
      <button className="btn primary" type="button" onClick={close}>Fertig</button>
    </div>
  </Dialog>
}
