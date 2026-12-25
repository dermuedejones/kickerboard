import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { queued } from './schedule'
import type { Match, Tournament } from './types'

export type Side = 'a'|'b'
type Counter = {matchId:string|null, lineup:[string[],string[]]|null, goals:Side[], revision:number}
type Board = Counter & {score:[number,number]}

function useCounter(id?:string) {
  const request = useRef(0)
  const [snapshot,setSnapshot] = useState<{id:string,board:Board}>()
  const [offline,setOffline] = useState(false)
  const [writing,setWriting] = useState(false)
  const [error,setError] = useState('')
  const posting = useRef(false)
  const path = '/api/live/'+id
  const receive = useCallback((data:Counter)=>{
    if (!id) return
    const a=data.goals.filter(side=>side==='a').length
    setOffline(false)
    setSnapshot(old=>old?.id===id && old.board.revision===data.revision ? old :
      {id,board:{...data,score:[a,data.goals.length-a]}})
  },[id])
  const refresh = useCallback(async()=>{
    if (!id || document.hidden || posting.current) return
    const seq=++request.current
    try {
      const response=await fetch(path,{signal:AbortSignal.timeout(6000)})
      if (!response.ok) throw Error()
      const data:Counter=await response.json()
      if (request.current===seq) receive(data)
    } catch { if(request.current===seq) setOffline(true) }
  },[id,path,receive])
  useEffect(()=>{
    if (!id) return
    let disposed=false
    let timer:number
    async function poll() {
      await refresh()
      if (!disposed) timer=window.setTimeout(poll,950)
    }
    void poll()
    document.addEventListener('visibilitychange',refresh)
    return ()=>{disposed=true; request.current++; clearTimeout(timer);document.removeEventListener('visibilitychange',refresh)}
  },[id,refresh])
  const board = snapshot && snapshot.id===id ? snapshot.board : undefined
  async function send(action:Side|'undo') {
    if (!id || !board || posting.current || offline) return
    posting.current=true
    const seq=++request.current
    setError('')
    setWriting(true)
    let retry=false
    try {
      const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({matchId:board.matchId,revision:board.revision,action}),signal:AbortSignal.timeout(6500)})
      const data=await response.json()
      if (!response.ok) {
        setError(data.error || 'Spielstand prüfen und erneut versuchen.')
        retry=true
      } else if (seq===request.current) receive(data)
    } catch {
      setError('Keine Bestätigung erhalten. Prüfe den Spielstand vor der nächsten Eingabe.')
      setOffline(true)
      retry=true
    } finally {
      posting.current=false
      if (retry) await refresh()
      setWriting(false)
    }
  }
  return {id,board,offline,writing,error,send}
}

const Feed=createContext<ReturnType<typeof useCounter>|null>(null)

// One feed per tournament view, independent of Elo and the state version.
export function GoalFeed({t,children}:{t?:Tournament,children:ReactNode}) {
  const current=useMemo(()=>t && !t.finished ? queued(t)[0] : undefined,[t])
  const feed=useCounter(current?t?.id:undefined)
  return <Feed.Provider value={feed}>{children}</Feed.Provider>
}

function matches(board:Board,match:Match) {
  return board.matchId===match.id && JSON.stringify(board.lineup)===JSON.stringify([match.a,match.b])
}

export function useMatchBoard(match?:Match) {
  const feed=useContext(Feed)
  return match && feed && !feed.offline && feed.board && matches(feed.board,match) ? feed.board : undefined
}

export function useLiveMatch(match?:Match) {
  const board=useMatchBoard(match)
  return board?.goals.length ? board : undefined
}

export function useGoalControl(t:Tournament,match:Match) {
  const shared=useContext(Feed)
  const first=useMemo(()=>!t.finished && queued(t)[0]?.id===match.id,[t,match])
  // A turn notification can open the editor from a different tournament or page.
  const local=useCounter(first && shared?.id!==t.id ? t.id : undefined)
  const feed=shared?.id===t.id ? shared : local
  const stale=!!feed.board && !matches(feed.board,match)
  return {...feed,board:first && !stale ? feed.board : undefined,first,stale:first && stale}
}
