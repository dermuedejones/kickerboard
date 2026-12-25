import { useEffect, useRef, useState } from 'react'
import { Bell, ChevronRight, Ellipsis, Info } from 'lucide-react'
import { AboutDialog } from './AboutDialog'
import { AppearanceButton, ModeButton } from './appearance'
import { LayoutButton } from './LayoutPicker'
import { PushPreference } from './notifications'
import { Dialog, useApp } from './ui'

export function HeaderOptions() {
  const { session, show } = useApp()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    function dismissOutside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    document.addEventListener('focusin', dismissOutside, true)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true)
      document.removeEventListener('focusin', dismissOutside, true)
    }
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  return <div className="header-options" ref={root} onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }}>
    <button ref={trigger} type="button" className="icon-btn" title="Weitere Optionen"
      aria-label="Weitere Optionen" aria-expanded={open} aria-controls="header-preferences"
      onClick={() => setOpen(!open)}>
      <Ellipsis size={22}/><span className="option-name">Weitere Optionen</span>
    </button>
    <div id="header-preferences" className="options" role="group" aria-label="Weitere Optionen" hidden={!open}
      onClick={event => { if ((event.target as Element).closest('button')) close() }}>
      <AppearanceButton/>
      <LayoutButton/>
      <ModeButton/>
      {session.playerId && <button type="button" aria-haspopup="dialog"
        onClick={() => show(<Dialog title="Benachrichtigungen"><PushPreference/></Dialog>)}>
        <Bell/>Benachrichtigungen<ChevronRight/>
      </button>}
      <button type="button" className="about-option" aria-haspopup="dialog" onClick={() => show(<AboutDialog/>)}>
        <Info/>Über Kickerboard<ChevronRight/>
      </button>
    </div>
  </div>
}
