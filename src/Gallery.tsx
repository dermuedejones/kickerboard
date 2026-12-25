import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ChangeEvent, type Ref } from 'react'
import { BookOpen, Camera, ChevronLeft, ChevronRight, ImagePlus, Images, Send, Trash2, Upload, X } from 'lucide-react'
import { useGallery } from './useGallery'
import { Access } from './account'
import { Reaction } from './ReactionsPanel'
import { Avatar, Confirm, Dialog, useApp } from './ui'
import type { GalleryItem } from './gallery'
import type { Tournament } from './types'
import './gallery.css'

type Preview = {image:string,text:string}
const maxPhotos = 10

async function photo(file:File) {
  if (file.size>32*1024*1024) throw new Error('Das Original darf höchstens 32 MB groß sein.')
  const bitmap = await createImageBitmap(file).catch(()=>null)
  if (!bitmap) throw new Error('Dieses Bild lässt sich nicht öffnen. Wähle ein JPEG, PNG oder WebP.')
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    // Re-encode without EXIF location data. Keep the original aspect ratio.
    for (const limit of [1920,1440,1080,800]) {
      const scale = Math.min(1,limit/Math.max(bitmap.width,bitmap.height))
      canvas.width = Math.max(1,Math.round(bitmap.width*scale))
      canvas.height = Math.max(1,Math.round(bitmap.height*scale))
      ctx.fillStyle = 'white'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
      const image = canvas.toDataURL('image/jpeg',.84)
      if (image.startsWith('data:image/jpeg;base64,') && image.length<=1500000) return image
    }
    throw new Error('Dieses Foto konnte nicht ausreichend verkleinert werden.')
  } finally { bitmap.close() }
}

function timestamp(item:GalleryItem) {
  return new Date(item.createdAt).toLocaleString('de-DE',{dateStyle:'medium',timeStyle:'short'})
}

type UpdatePhotos = (photos:GalleryItem[])=>void

function Viewer({photos:initial,index,path,remove,ref}: {
  photos:GalleryItem[],index:number,path:string,remove:(item:GalleryItem)=>void,ref:Ref<UpdatePhotos>
}) {
  const {close} = useApp()
  const [{photos,offset,step},setView] = useState({photos:initial,offset:index,step:0})
  const start = useRef<{clientX:number,clientY:number}|null>(null)
  const item = photos[offset]
  // The dialog lives outside Gallery. Reuse its polling and keep the same photo
  // selected when uploads or deletions change the order around it.
  useImperativeHandle(ref,()=>next=>{
    const index = next.findIndex(photo=>photo.id===item.id)
    if (index<0) close()
    else setView({photos:next,offset:index,step:0})
  },[close,item.id])
  const move = useCallback((step:number)=>{
    setView(view=>view.photos.length===1 ? view : {
      ...view,offset:(view.offset+step+view.photos.length)%view.photos.length,step,
    })
  },[])
  useEffect(()=>{
    function navigate(e:KeyboardEvent) {
      if (e.key==='ArrowLeft') move(-1)
      if (e.key==='ArrowRight') move(1)
    }
    document.addEventListener('keydown',navigate)
    return ()=>document.removeEventListener('keydown',navigate)
  },[move])
  return <Dialog title={'Foto '+(offset+1)+' von '+photos.length} wide>
    <div className="photo-view">
      <img key={item.id} src={path+'/'+item.id} alt={item.text || 'Foto von '+item.author} data-step={step}
        onTouchStart={e=>{ start.current = e.touches.length===1 ? e.touches[0] : null }}
        onTouchCancel={()=>{ start.current = null }}
        onTouchEnd={e=>{
          const from = start.current
          start.current = null
          if (!from || e.touches.length) return
          const dx = e.changedTouches[0].clientX - from.clientX
          const dy = e.changedTouches[0].clientY - from.clientY
          if (Math.abs(dx)>=40 && Math.abs(dx)>Math.abs(dy)*1.5) move(dx<0 ? 1 : -1)
        }}/>
      {photos.length>1 && <>
        <button aria-label="Vorheriges Foto" onClick={()=>move(-1)}><ChevronLeft/></button>
        <button aria-label="Nächstes Foto" onClick={()=>move(1)}><ChevronRight/></button>
      </>}
    </div>
    <div className="photo-details">
      <div>{item.text && <p>{item.text}</p>}<small>{item.author} · {timestamp(item)}</small></div>
      <Reaction key={item.id} kind="photo" id={item.id} label={'Foto '+(offset+1)}/>
      {item.canDelete && <button className="icon-btn delete" aria-label="Foto löschen" onClick={()=>remove(item)}><Trash2 size={18}/></button>}
    </div>
  </Dialog>
}

export function Gallery({t,active}: {t:Tournament,active:boolean}) {
  const {session,players,show,close} = useApp()
  const path = '/api/gallery/'+t.id
  const canUpload = session.admin || !!session.playerId
  const {album,offline,refresh} = useGallery(active ? path : null)
  const viewer = useRef<UpdatePhotos>(null)
  useEffect(()=>{ if (album) viewer.current?.(album.photos) },[album])
  const [drafts,setDrafts] = useState<Preview[]>([])
  const [name,setName] = useState('')
  const [text,setText] = useState('')
  const [progress,setProgress] = useState('')
  const [error,setError] = useState('')
  const [writeError,setWriteError] = useState('')
  const [sending,setSending] = useState(false)
  const library = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  if (!active) return null
  async function send(data:object, id?:string) {
    const response = await fetch(path+(id?'/'+id:''),{method:id?'DELETE':'POST',
      headers:{'Content-Type':'application/json'},body:id?undefined:JSON.stringify(data)})
      .catch(()=>{throw new Error('Keine Verbindung. Prüfe, ob dein Beitrag gespeichert wurde.')})
    if (!response.ok) throw new Error((await response.json()).error || 'Speichern fehlgeschlagen.')
  }
  function remove(item:GalleryItem,isPhoto:boolean) {
    show(<Confirm title={isPhoto?'Foto löschen?':'Eintrag löschen?'} text="Der Beitrag wird für alle dauerhaft entfernt." danger label="Löschen" action={async()=>{
      try { await send({},item.id); await refresh() }
      catch (e) { (isPhoto?setError:setWriteError)((e as Error).message) }
      close()
    }}/>)
  }
  async function prepare(event:ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    if (!files.length) return
    setError('')
    if (files.length+drafts.length>maxPhotos) return setError('Du kannst bis zu zehn Fotos auf einmal hochladen.')
    for (const [i,file] of files.entries()) {
      setProgress('Vorbereitung '+(i+1)+' / '+files.length)
      try {
        const image = await photo(file)
        setDrafts(list=>[...list,{image,text:''}])
      } catch (e) { setError(file.name+' · '+(e as Error).message) }
    }
    setProgress('')
  }
  async function upload() {
    setError('')
    try {
      for (const [i,draft] of drafts.entries()) {
        setProgress('Hochladen '+(i+1)+' / '+drafts.length)
        await send({kind:'photo',...draft})
        setDrafts(list=>list.slice(1))
      }
    } catch (e) { setError((e as Error).message) }
    finally { setProgress(''); void refresh() }
  }
  async function post() {
    setWriteError('')
    setSending(true)
    try { await send({kind:'entry',name,text}); setText(''); await refresh() }
    catch (e) { setWriteError((e as Error).message) }
    finally { setSending(false) }
  }
  const photos = album?.photos || []
  const entries = album?.entries || []
  const addingDisabled = !!progress || drafts.length >= maxPhotos
  return <div className="album">
    <section aria-label="Fotogalerie">
      <div className="album-head">
        <h2><Images/>Fotogalerie</h2>
        {canUpload ? <div className="album-actions">
          <input type="file" ref={camera} hidden capture="environment" accept="image/*" aria-label="Handykamera" onChange={prepare}/>
          <input type="file" ref={library} hidden multiple accept="image/*" aria-label="Fotos auswählen" onChange={prepare}/>
          <button type="button" className="btn outline take-photo" disabled={addingDisabled} onClick={()=>camera.current?.click()}><Camera size={18}/>Foto aufnehmen</button>
          <button type="button" className="btn primary" disabled={addingDisabled} onClick={()=>library.current?.click()}><ImagePlus size={17}/>Fotos hinzufügen</button>
        </div> : <button className="btn outline" onClick={()=>show(<Access t={t}/>)}><ImagePlus size={17}/>Mit Profil hochladen</button>}
      </div>
      {offline && <div role="alert" className="alert">Die Galerie ist gerade nicht erreichbar. Neuer Versuch läuft …</div>}
      {error && <div role="alert" className="alert">{error}</div>}
      {canUpload && (!!drafts.length || progress) && <div className="panel photo-upload">
        {drafts.map((draft,i)=><div className={drafts.length===1?'photo-draft single-preview':'photo-draft'} key={i}>
          <img src={draft.image} alt={'Vorschau '+(i+1)}/>
          <input aria-label={'Bildunterschrift '+(i+1)} disabled={!!progress} placeholder="Bildunterschrift (optional)" maxLength={160} value={draft.text}
            onChange={e=>setDrafts(drafts.map((d,n)=>i===n?{...d,text:e.target.value}:d))}/>
          <button className="icon-btn" disabled={!!progress} aria-label={'Foto '+(i+1)+' entfernen'} onClick={()=>setDrafts(drafts.filter((_,n)=>n!==i))}><X size={18}/></button>
        </div>)}
        <div className="album-submit">
          <small>Alle mit Turnierzugriff können die Fotos sehen.</small>
          <button className="btn primary" disabled={!!progress || !drafts.length} onClick={upload}><Upload size={16}/>{progress || 'Hochladen'}</button>
        </div>
      </div>}
      {photos.length>0 ? <div className="gallery-grid">
        {photos.map((item,index)=><div key={item.id} className="photo-cell">
          <button className="photo-tile" title={timestamp(item)} onClick={()=>show(<Viewer ref={viewer} photos={photos} index={index} path={path} remove={photo=>remove(photo,true)}/>)}>
            <img src={path+'/'+item.id} loading="lazy" decoding="async" alt={item.text || 'Turnierfoto '+(index+1)}/>
            <span>{item.text && <b>{item.text}</b>}{item.author}</span>
          </button>
          <Reaction kind="photo" id={item.id} label={'Foto '+(index+1)}/>
        </div>)}
      </div> : album && !drafts.length && <div className="album-empty">
        <div className="photo-stack" aria-hidden="true"><i/><i/><i><Images/></i></div>
        <div><h3>Noch keine Fotos</h3><p>{canUpload?'Teile die ersten Bilder vom Turnier.':'Über dein Spielerprofil kannst du Turnierfotos teilen.'}</p></div>
      </div>}
    </section>
    <section className="guestbook">
      <div className="album-head"><h2><BookOpen/>Gästebuch</h2></div>
      <div className="book-layout">
        <form className="panel book-form" onSubmit={e=>{e.preventDefault(); if (!sending && text.trim()) void post()}}>
          {!canUpload && <input aria-label="Dein Name (optional)" placeholder="Dein Name (optional)" maxLength={48} value={name} disabled={sending} onChange={e=>setName(e.target.value)}/>}
          <textarea aria-label="Gästebucheintrag" placeholder="Hinterlasse einen Gruß zum Turnier …" rows={3} required maxLength={600} disabled={sending} value={text} onChange={e=>setText(e.target.value)}/>
          <div className="album-submit"><small>{text.length} / 600</small>
            <button type="submit" className="btn primary" disabled={sending || !text.trim()}><Send size={16}/>Eintrag senden</button>
          </div>
          {writeError && <p role="alert" className="alert">{writeError}</p>}
        </form>
        <div className="book-list">
          {album && !entries.length && <p className="book-empty">Noch keine Einträge</p>}
          {entries.map(item=>{
            const player = item.playerId && players.get(item.playerId)
            return <article className="panel" key={item.id}>
              <div className="book-author">
                {player ? <Avatar player={player} size={36}/> : <span className="author-mark">{item.author.slice(0,1).toUpperCase()}</span>}
                <div><strong>{item.author}</strong><small>{item.guest?'Gast · ':!item.playerId?'Turnierleitung · ':''}{timestamp(item)}</small></div>
                <Reaction kind="entry" id={item.id} label={'Gästebucheintrag von '+item.author}/>
                {item.canDelete && <button className="icon-btn delete" aria-label="Eintrag löschen" title="Eintrag löschen" onClick={()=>remove(item,false)}><Trash2 size={17}/></button>}
              </div>
              <p>{item.text}</p>
            </article>
          })}
        </div>
      </div>
    </section>
  </div>
}
