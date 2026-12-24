import { useRef, type PointerEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import './dismissible.css'

type Props = {
  className: string
  label: string
  children: ReactNode
  onDismiss: () => void
  role?: 'status'
}

export function Dismissible({className,label,children,onDismiss,role}:Props) {
  const drag = useRef<{id:number,x:number,y:number,axis?:'x'|'y'} | null>(null)
  const suppressClick = useRef(false)

  function start(e:PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return
    suppressClick.current = false
    drag.current = {id:e.pointerId,x:e.clientX,y:e.clientY}
    // Keep normal taps targeted at the original button, even on its icon.
    const target = (e.target as Element).closest('button') ?? e.currentTarget
    target.setPointerCapture(e.pointerId)
  }

  function move(e:PointerEvent<HTMLDivElement>) {
    const point = drag.current
    if (point?.id !== e.pointerId) return
    const dx = e.clientX-point.x, dy = e.clientY-point.y
    if (Math.max(Math.abs(dx),Math.abs(dy)) < 8 && !point.axis) return
    suppressClick.current = true
    point.axis ??= Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (point.axis === 'x') {
      e.currentTarget.dataset.dragging = ''
      e.currentTarget.style.translate = Math.max(-120,Math.min(dx,120))+'px'
    }
  }

  function end(e:PointerEvent<HTMLDivElement>) {
    const point = drag.current
    if (point?.id !== e.pointerId) return
    drag.current = null
    delete e.currentTarget.dataset.dragging
    e.currentTarget.style.translate = ''
    const dx = Math.abs(e.clientX-point.x)
    const threshold = Math.min(72,Math.max(34,e.currentTarget.clientWidth*.18))
    if (e.type==='pointerup' && point.axis!=='y' && dx>=threshold && dx>Math.abs(e.clientY-point.y)*1.25) {
      suppressClick.current = true
      onDismiss()
    }
  }

  return <div className={'dismissible '+className} role={role}
    onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onClickCapture={e=>{
      // A short drag can still produce a click. Never open the score editor from it.
      if (suppressClick.current && e.detail!==0) {e.preventDefault(); e.stopPropagation()}
    }}>
    {children}
    <button className="dismiss-button" type="button" aria-label={label} title={label} onClick={onDismiss}>
      <X aria-hidden size={18}/>
    </button>
  </div>
}
