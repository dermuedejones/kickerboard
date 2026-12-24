import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from './ui'

// Gallery and statistics change independently of the tournament state version.
export function useLiveJson<T>(path:string|null) {
  const {session} = useApp()
  const [result,setResult] = useState<{path:string,data:T}>()
  const [offline,setOffline] = useState(false)
  const request = useRef(0)
  const etag = useRef<string|null>(null)
  const refresh = useCallback(async()=>{
    if (!path) return
    const n = ++request.current
    try {
      const response = await fetch(path,{signal:AbortSignal.timeout(8000),
        headers:etag.current?{'If-None-Match':etag.current}:{}})
      if (response.status===304) {
        if (request.current===n) setOffline(false)
        return
      }
      if (!response.ok) throw new Error()
      const data:T = await response.json()
      if (request.current===n) {
        etag.current = response.headers.get('etag')
        setResult({path,data})
        setOffline(false)
      }
    } catch { if (request.current===n) setOffline(true) }
  },[path])
  useEffect(()=>{
    etag.current = null
    setOffline(false)
    if (!path) return
    let active = true
    let timer:number
    async function poll() {
      if (!document.hidden) await refresh()
      if (active) timer = window.setTimeout(poll,2300)
    }
    const resume = () => { if (!document.hidden) void refresh() }
    document.addEventListener('visibilitychange',resume)
    void poll()
    return ()=>{
      active = false
      request.current++
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',resume)
    }
  },[path,refresh,session.playerId,session.admin])
  return {data:result?.path===path ? result.data : null,offline,refresh}
}
