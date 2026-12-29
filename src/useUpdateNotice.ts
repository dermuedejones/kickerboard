import { createContext, useEffect, useRef, useState } from 'react'

type Notice = { enabled:boolean, available:boolean, latest:string|null }
const url = '/api/updates/polling'
const interval = 6 * 60 * 60 * 1000

async function polling(query:string, init?:RequestInit):Promise<Notice> {
  const res = await fetch(url + query, { cache:'no-store', signal:AbortSignal.timeout(20_000), ...init })
  if (!res.ok) throw new Error()
  const data = await res.json()
  if (typeof data?.enabled !== 'boolean' || typeof data.available !== 'boolean'
    || (typeof data.latest !== 'string' && data.latest !== null)) throw new Error()
  return data
}

export function useUpdateNotice(owner:boolean) {
  const [notice,setNotice] = useState<Notice>()
  const [saving,setSaving] = useState(false)
  const [error,setError] = useState('')
  const revision = useRef(0)

  function load() {
    const request = ++revision.current
    setError('')
    polling('').then(data => {
      if (request === revision.current) setNotice(data)
    }).catch(() => {
      if (request === revision.current) setError('Die Einstellung für die Update-Suche konnte nicht geladen werden.')
    })
  }
  useEffect(() => {
    if (owner) load()
    return () => {
      revision.current++
      setSaving(false)
      setNotice(undefined)
      setError('')
    }
  }, [owner])

  useEffect(() => {
    if (!owner || !notice?.enabled) return
    let next = 0
    let timer:number
    const controller = new AbortController()
    function check() {
      if (document.hidden || Date.now() < next) return
      next = Infinity
      const request = revision.current
      const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(20_000)])
      polling('?check=1', { signal }).then(data => {
        if (!signal.aborted && request === revision.current) setNotice(data)
      }).catch(() => { /* Keep the last known state if the server is offline. */ })
        .finally(() => {
          if (controller.signal.aborted) return
          next = Date.now() + interval
          clearTimeout(timer)
          timer = window.setTimeout(check, interval)
        })
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [owner,notice?.enabled])

  async function setEnabled(enabled:boolean) {
    const request = ++revision.current
    setSaving(true)
    setError('')
    try {
      const data = await polling('', {
        method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ enabled }),
      })
      if (request === revision.current) setNotice(data)
    } catch {
      if (request === revision.current) setError('Die Einstellung für die Update-Suche konnte nicht gespeichert werden.')
    } finally {
      if (request === revision.current) setSaving(false)
    }
  }
  function record({ available, latest }:Omit<Notice,'enabled'>) {
    if (!notice || saving) return
    revision.current++
    setNotice({ enabled:notice.enabled, available, latest })
  }
  return { notice, saving, error, load, setEnabled, record }
}

export const UpdateNoticeContext = createContext<ReturnType<typeof useUpdateNotice> | null>(null)
