import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

type MenuProps = {
  label:string
  button:ReactNode
  children:ReactNode
  profile?:{enrolled:boolean,paused:boolean}
}

// Both header menus dismiss on outside taps or focus changes. Restore focus
// to the original button before opening a dialog, and on Escape.
export function HeaderMenu({label,button,children,profile}:MenuProps) {
  const panelId = useId()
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
    <button ref={trigger} type="button" className={profile ? 'btn profile-btn' : 'icon-btn'}
      title={label} aria-label={label} aria-expanded={open} aria-controls={panelId}
      data-enrolled={profile?.enrolled} data-paused={profile?.paused}
      aria-description={profile?.paused ? 'Du pausierst in diesem Turnier' : undefined}
      onClick={() => setOpen(!open)}>
      {button}
    </button>
    <div id={panelId} className="options" role="group" aria-label={label} hidden={!open}
      onClick={event => { if ((event.target as Element).closest('button,a')) close() }}>
      {children}
    </div>
  </div>
}
