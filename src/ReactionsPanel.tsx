import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SmilePlus } from 'lucide-react'
import { emojis, emojiNames as names, type Emoji, type ReactionItem, type ReactionKind } from './emoji'
import { useApp } from './ui'
import './reactions.css'

type Vote = {kind:ReactionKind,id:string,emoji:Emoji|null}
type Feed = {
  items:Map<string,ReactionItem>
  change:(vote:Vote)=>Promise<void>
  busy:boolean
}
const FeedContext = createContext<Feed|null>(null)
const endpoint = '/api/reactions'
const keyOf = ({kind,id}:Pick<Vote,'kind'|'id'>) => kind+'/'+id

// One conditional request covers the whole tournament, including an open photo viewer.
// The list route only loads tournament totals, regardless of the number of matches.
export function ReactionProvider({scope,children}:{scope:string|null,children:ReactNode}) {
  const {session} = useApp()
  const path = scope === null ? '' : scope ? endpoint+'/'+scope : endpoint
  const channel = useMemo(()=>({etag:'',sequence:0,writing:false}),[path,session.playerId,session.admin,session.pending])
  const [snapshot,setSnapshot] = useState<{channel:typeof channel,items:Feed['items']}>()
  const [busy,setBusy] = useState(false)
  const items = snapshot?.channel === channel ? snapshot.items : new Map<string,ReactionItem>()

  const refresh = useCallback(async () => {
    if (!path || channel.writing || document.hidden) return
    const seq = ++channel.sequence
    try {
      const response = await fetch(path,{headers:channel.etag?{'If-None-Match':channel.etag}:{},signal:AbortSignal.timeout(8000)})
      if (!response.ok || response.status===304) return
      const {items}:{items:ReactionItem[]} = await response.json()
      if (seq!==channel.sequence) return
      channel.etag = response.headers.get('etag') || ''
      setSnapshot({channel,items:new Map(items.map(item=>[keyOf(item),item]))})
    } catch { /* Retry without interrupting gameplay. Writes report their own errors. */ }
  },[channel,path])

  useEffect(()=>{
    if (!path) return
    let disposed = false
    let timer:number
    async function poll() {
      await refresh()
      if (!disposed) timer = window.setTimeout(poll,2300)
    }
    void poll()
    document.addEventListener('visibilitychange',refresh)
    return ()=>{
      disposed = true
      channel.sequence++
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[refresh,channel,path])

  async function change(vote:Vote) {
    if (channel.writing) return
    setBusy(true)
    channel.writing = true
    const seq = ++channel.sequence
    try {
      const response = await fetch(scope ? path : endpoint+'/'+vote.id,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(vote),signal:AbortSignal.timeout(10000),
      })
      const data:{items:ReactionItem[],error?:string} = await response.json()
      if (!response.ok) throw new Error(data.error || 'Die Reaktion konnte nicht gespeichert werden.')
      if (channel.sequence!==seq) return
      const updated = scope ? new Map<string,ReactionItem>() : new Map(items)
      if (!scope) updated.delete(keyOf(vote))
      for (const item of data.items) if (scope || item.kind==='tournament') updated.set(keyOf(item),item)
      channel.etag = scope ? response.headers.get('etag') || '' : ''
      setSnapshot({channel,items:updated})
    } finally {channel.writing=false; setBusy(false)}
  }
  return <FeedContext.Provider value={{items,busy,change}}>{children}</FeedContext.Provider>
}

const labels = {tournament:'Turnier',match:'Spiel',photo:'Foto',entry:'Gästebucheintrag'}
const pickerColumns = 6
const arrowSteps:Record<string,number> = { ArrowRight:1, ArrowLeft:-1, ArrowDown:pickerColumns, ArrowUp:-pickerColumns }

export function Reaction({kind,id,label}:{kind:ReactionKind,id:string,label?:string}) {
  const feed = useContext(FeedContext)!
  const item = feed.items.get(keyOf({kind,id}))
  const mine = item?.mine
  const counts = item?.counts || {}
  const total = Object.values(counts).reduce((sum,n)=>sum+n,0)
  // Keep the same order as the picker when votes change on another device.
  const active = emojis.filter(emoji=>counts[emoji])
  const summary = active.map(emoji=>names[emoji]+' '+counts[emoji]).join(', ')
  const [open,setOpen] = useState(false)
  const [error,setError] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const picker = useRef<HTMLDivElement>(null)
  const title = 'Reaktionen · '+(label || labels[kind])

  useLayoutEffect(()=>{
    if (!open) return
    const anchor = trigger.current!, box = picker.current!
    function place() {
      const rect = anchor.getBoundingClientRect()
      if (!rect.width || rect.bottom<0 || rect.top>innerHeight) return setOpen(false)
      const x = Math.max(8,Math.min(innerWidth-box.offsetWidth-8,rect.left+(rect.width-box.offsetWidth)/2))
      const y = rect.top>=box.offsetHeight+12 ? rect.top-box.offsetHeight-7 : rect.bottom+7
      box.style.left = x+'px'
      box.style.top = Math.min(innerHeight-box.offsetHeight-8,y)+'px'
    }
    function dismiss(event:Event) {
      if (!box.contains(event.target as Node) && !anchor.contains(event.target as Node)) setOpen(false)
    }
    place()
    const first = box.querySelector<HTMLButtonElement>('[aria-pressed=true]') || box.querySelector('button')
    first?.focus({preventScroll:true})
    document.addEventListener('pointerdown',dismiss,true)
    document.addEventListener('focusin',dismiss,true)
    window.addEventListener('resize',place)
    window.addEventListener('scroll',place,true)
    return ()=>{
      document.removeEventListener('pointerdown',dismiss,true)
      document.removeEventListener('focusin',dismiss,true)
      window.removeEventListener('resize',place)
      window.removeEventListener('scroll',place,true)
    }
  },[open,error])

  function close() {
    setOpen(false)
    trigger.current?.focus({preventScroll:true})
  }
  async function pick(emoji:Emoji) {
    if (feed.busy) return
    setError('')
    try {
      await feed.change({kind,id,emoji:emoji===mine?null:emoji})
      close()
    } catch (e) {
      setError(e instanceof Error && e.name==='Error'?e.message:'Keine Verbindung. Bitte erneut versuchen.')
    }
  }
  return <>
    <button type="button" className="reaction" title={summary ? title+' · '+summary : title} aria-label={title} aria-expanded={open}
      aria-description={summary ? summary+(mine?', deine Reaktion '+names[mine]:'') : 'Noch keine Reaktionen'}
      data-react={kind} data-target={id} data-total={total} data-mine={mine || ''} ref={trigger}
      onClick={()=>{setOpen(!open);setError('')}}>
      {total ? active.map(emoji=>
        <span key={emoji} className={'reaction-count'+(emoji===mine?' is-mine':'')} data-emoji={emoji}>
          <span className="emoji">{emoji}</span><b>{counts[emoji]}</b>
        </span>
      ) : <SmilePlus size={17}/>}
    </button>
    {open && createPortal(<div className="emoji-picker" role="group" aria-label={title} ref={picker}
      style={{gridTemplateColumns:`repeat(${pickerColumns}, minmax(0, 1fr))`}}
      onKeyDown={e=>{
        if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); close() }
        const step = arrowSteps[e.key]
        if (step) {
          e.preventDefault()
          e.stopPropagation()
          const buttons=Array.from(e.currentTarget.querySelectorAll('button'))
          const pos=buttons.indexOf(document.activeElement as HTMLButtonElement)
          buttons[(pos+step+buttons.length)%buttons.length].focus({preventScroll:true})
        }
      }}>
      {emojis.map(emoji=><button type="button" key={emoji} aria-label={emoji} title={names[emoji]+(mine===emoji?' entfernen':'')}
        aria-pressed={mine===emoji} aria-description={names[emoji]+', '+(counts[emoji]||0)}
        aria-disabled={feed.busy} onClick={()=>pick(emoji)}>
        <span className="emoji">{emoji}</span>{!!counts[emoji] && <b>{counts[emoji]}</b>}
      </button>)}
      {error && <small role="alert">{error}</small>}
    </div>,trigger.current?.closest('dialog') || document.body)}
  </>
}
