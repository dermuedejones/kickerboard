import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { Check, ChevronRight, LayoutTemplate } from 'lucide-react'
import { Dialog, useApp } from './ui'

const options = [
  {id:'standard', title:'Standard', note:'Die gewohnte Ansicht mit einer Karte pro Spiel.'},
  {id:'focus', title:'Fokus', note:'Die aktuelle Partie im Mittelpunkt. Danach siehst du, wer als Nächstes spielt.'},
  {id:'compact', title:'Kompakt', note:'Mehr Spiele auf einen Blick. Auf breiten Bildschirmen wandert die Navigation nach links.'},
] as const
type Layout = typeof options[number]['id']
const LayoutContext = createContext<{layout:Layout, choose:(next:Layout)=>void} | null>(null)
export const useLayout = () => useContext(LayoutContext)!.layout

// Only presentation changes. The tournament, queue and server configuration are shared.
export function LayoutProvider({children}:{children:ReactNode}) {
  const [layout,choose] = useState<Layout>(() => {
    try {
      const saved = localStorage.getItem('kicker-layout')
      return options.find(o=>o.id===saved)?.id ?? 'standard'
    } catch {return 'standard'}
  })
  useLayoutEffect(()=>{
    document.documentElement.dataset.layout = layout
    try { localStorage.setItem('kicker-layout',layout) } catch { /* Private tabs may disable storage. */ }
  },[layout])
  return <LayoutContext.Provider value={{layout,choose}}>{children}</LayoutContext.Provider>
}

export function LayoutButton() {
  const {show} = useApp()
  return <button type="button" aria-haspopup="dialog" onClick={()=>show(<LayoutPicker/>)}>
    <LayoutTemplate/>Layout<ChevronRight/>
  </button>
}

function LayoutPicker() {
  const {layout,choose} = useContext(LayoutContext)!
  const {close} = useApp()
  return <Dialog title="Layout" hint="Wähle die Ansicht für diesen Browser. Die Spielreihenfolge und die Wertung bleiben gleich.">
    <div className="layout-choices">
      {options.map(o=><button type="button" key={o.id} aria-pressed={layout===o.id} aria-label={o.title}
        onClick={()=>{choose(o.id);close();window.scrollTo(0,0)}}>
        <span className={'layout-sample sample-'+o.id} aria-hidden="true"><i/><i/><i/></span>
        <span><strong>{o.title}</strong><small>{o.note}</small></span>
        {o.id===layout && <Check size={18}/>}
      </button>)}
    </div>
  </Dialog>
}
