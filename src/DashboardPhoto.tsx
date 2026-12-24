import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Images } from 'lucide-react'
import { Dismissible } from './Dismissible'
import type { GalleryItem } from './gallery'
import { useGallery } from './useGallery'
import './dashboardPhoto.css'

const displayMs = 7000

function PhotoCard({item,path,dismiss,onVisible}:{item:GalleryItem,path:string,dismiss:(id:string)=>void,onVisible:(shown:boolean)=>void}) {
  const [loaded,setLoaded] = useState(false)
  const src = path+'/'+item.id
  useLayoutEffect(()=>{
    if (!loaded) return
    onVisible(true)
    return ()=>onVisible(false)
  },[loaded,onVisible])
  useEffect(()=>{
    // Start the full viewing time only after the actual image is available.
    // Skip a failed or stalled load so it can't hold up the next notification.
    const timer = setTimeout(()=>dismiss(item.id),loaded ? displayMs : 10000)
    return ()=>clearTimeout(timer)
  },[item.id,loaded,dismiss])
  return <div hidden={!loaded} className={loaded?'tv-photo':undefined} style={{animationDuration:displayMs+'ms'}}>
    <Dismissible className="tv-photo-content" label="Foto schließen" onDismiss={()=>dismiss(item.id)}>
      <div className="tv-photo-frame">
        <img src={src} draggable={false} alt={item.text || 'Foto von '+item.author} onLoad={()=>setLoaded(true)} onError={()=>dismiss(item.id)}/>
      </div>
      <div className="tv-photo-info">
        <div className="tv-photo-tag"><Images aria-hidden/>Neues Foto</div>
        <strong title={item.author}>{item.author}</strong>
        {item.text && <p>{item.text}</p>}
      </div>
    </Dismissible>
  </div>
}

export function DashboardPhoto({tournamentId,onVisible}:{tournamentId:string,onVisible:(shown:boolean)=>void}) {
  const path = '/api/gallery/'+tournamentId
  const {album} = useGallery(path)
  const previous = useRef<Set<string>|null>(null)
  const [queue,setQueue] = useState<GalleryItem[]>([])
  useEffect(()=>{
    if (!album) return
    const known = previous.current
    const current = new Set(album.photos.map(photo=>photo.id))
    previous.current = current
    if (!known) return // Snapshot on opening the board, never replay the album.
    const added = album.photos.filter(photo=>!known.has(photo.id)).reverse()
    setQueue(pending=>{
      // Preserve the photo already being viewed. Limit bursts to two more
      // previews and withdraw deleted photos even during their display.
      const next = [...pending.filter(photo=>current.has(photo.id)),...added]
      return next.length > 3 ? [next[0],...next.slice(-2)] : next
    })
  },[album])
  const dismiss = useCallback((id:string)=>setQueue(items=>items.filter(item=>item.id!==id)),[])
  const item = queue[0]
  return <div className="tv-photo-slot" aria-live="polite" aria-atomic="true">
    {item && <PhotoCard item={item} path={path} dismiss={dismiss} key={item.id} onVisible={onVisible}/>}
  </div>
}
