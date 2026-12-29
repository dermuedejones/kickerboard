import { useState } from 'react'
import { ArrowLeft, Check, ChevronRight, ClipboardList, Printer, Search, ShieldCheck, UserRoundCog } from 'lucide-react'
import { displayName, normalized } from './policy'
import { effectiveRights, presetName, presets, type Permission } from './permissions'
import { Actions, Avatar, Dialog, Select, useApp } from './ui'
import type { Player, Session } from './types'
import './permissions.css'

const descriptions:Record<Permission,string>={
  printOwnCertificate:'Eigenes Zertifikat',
  printCertificates:'Alle Spielerzertifikate',
  printResults:'Spielergebnisse',
  printRankings:'Ranglisten',
  printSheets:'Turnierbögen',
  scoreGames:'Ergebnisse eintragen',
  insertGames:'Spiele einschieben',
  resumePlayers:'Pausen beenden',
}
const additional:Partial<Record<Permission,string>>={
  scoreGames:'Auch fremde Partien live zählen und das erste Ergebnis speichern.',
  insertGames:'Auch ohne allgemeine Freigabe im Turnier.',
  resumePlayers:'Pausierende Teilnehmer wieder aktivieren.',
}

function rightsFor(s:Session,id:string) {
  return s.permissionGrants?.find(g=>g.playerId===id)?.permissions ?? []
}

export function ProfilePermissions({player,disabled}:{player:Player,disabled:boolean}) {
  const {session,show}=useApp()
  if (!session.admin || player.id===session.playerId) return null
  return <>
    <button type="button" className="rights-link" disabled={disabled}
      onClick={()=>show(<PermissionManager playerId={player.id}/>)} aria-haspopup="dialog">
      <UserRoundCog size={19}/><span>Rechte verwalten<small>{presetName(rightsFor(session,player.id))}</small></span><ChevronRight size={17}/>
    </button>
    {disabled && <p className="hint small">Speichere zuerst die Änderungen am Profil.</p>}
  </>
}

export function MyPermissions() {
  const {session}=useApp()
  const keys=effectiveRights(session.permissions??[])
  if (!keys.length) return null
  return <details className="my-permissions">
    <summary>Meine Zusatzrechte · {presetName(keys)}</summary>
    {(['print','play'] as const).map(group=>{
      const list=keys.filter(r=>r.startsWith('print')===(group==='print'))
      return !!list.length && <div key={group}>
        <strong>{group==='print'?'Drucken und PDF':'In Turnieren, an denen du teilnimmst'}</strong>
        <p>{list.map(key=>descriptions[key]).join(' · ')}</p>
      </div>
    })}
  </details>
}

function RightsEditor({player,back}:{player:Player,back?:()=>void}) {
  const {action,session,busy,show}=useApp()
  const current=rightsFor(session,player.id)
  const [previous]=useState(current)
  const [rights,setRights]=useState(()=>effectiveRights(current))
  const stale=current.join()!==previous.join()
  const changed=rights.join()!==effectiveRights(previous).join()
  const preset=presetName(rights)
  const name=displayName(player)
  const certificate=rights.includes('printCertificates')?'all':rights.includes('printOwnCertificate')?'own':'none'
  const toggle=(key:Permission)=>{
    const on=rights.includes(key)
    const hint=key==='printSheets' && on && !rights.includes('printRankings') ? 'Für Tabellen zusätzlich Ranglisten freigeben.' : additional[key]
    return <button type="button" role="switch" aria-checked={on} className="rights-switch" aria-label={descriptions[key]}
      onClick={()=>setRights(effectiveRights(on?rights.filter(r=>r!==key):[...rights,key]))}>
      <span>{descriptions[key]}{hint && <small>{hint}</small>}</span><i aria-hidden="true"/>
    </button>
  }
  return <div className="rights-editor">
    <div className="rights-person">
      {back && <button className="icon-btn" type="button" aria-label="Zur Rechteübersicht" onClick={back}><ArrowLeft size={18}/></button>}
      <Avatar player={player} size={44}/>
      <div><strong>{name}</strong>{player.nickname && <small>{player.name}</small>}</div>
      <label>Vorlage<Select label="Rechtevorlage" value={preset} disabled={busy||stale}
        onChange={label=>setRights(presets.find(p=>p.label===label)!.rights)}>
        {presets.map(p=><option key={p.label}>{p.label}</option>)}
        {preset==='Individuell' && <option disabled>Individuell</option>}
      </Select></label>
    </div>
    {session.adminAccess?.some(g=>g.playerId===player.id && g.active) && <p className="rights-admin">Dieses Profil hat zusätzlich einen Admin-Zugang. Die Auswahl hier gilt auch bei ausgeschaltetem Admin-Modus.</p>}
    {stale && <div className="alert" role="alert">Die Rechte wurden inzwischen geändert.
      <button className="text-button" onClick={()=>show(<PermissionManager key={current.join()} playerId={player.id}/>)}>Neu laden</button>
    </div>}
    <fieldset disabled={busy||stale}>
      <section>
        <div className="rights-heading"><h3><Printer size={17}/>Drucken &amp; PDF</h3><small>In der gesamten App</small></div>
        <div className="rights-certs">Spielerzertifikate
          <div className="segmented" role="group" aria-label="Spielerzertifikate">
            {([['none','Keine'],['own','Eigenes'],['all','Alle']] as const).map(([v,label])=>
              <button type="button" key={v} aria-pressed={certificate===v}
                onClick={()=>{
                  const next:Permission[]=rights.filter(r=>r!=='printCertificates' && r!=='printOwnCertificate')
                  if (v!=='none') next.push(v==='all'?'printCertificates':'printOwnCertificate')
                  setRights(effectiveRights(next))
                }}>{label}</button>)}
          </div>
        </div>
        {toggle('printResults')}{toggle('printRankings')}{toggle('printSheets')}
      </section>
      <section>
        <div className="rights-heading"><h3><ClipboardList size={17}/>Turnierhilfe</h3><small>Nur bei eigener Teilnahme</small></div>
        {toggle('scoreGames')}{toggle('insertGames')}{toggle('resumePlayers')}
      </section>
    </fieldset>
    <div className="rights-help">
      <ShieldCheck size={17}/><span>{!rights.length && previous.length
        ? 'Beim Speichern werden alle Zusatzrechte entfernt. Die normalen Spielerrechte bleiben erhalten.'
        : 'Die Rechte gelten für das Profil und gewähren keinen Admin-Zugang.'}</span>
    </div>
    <Actions back={back}>
      <button className="btn primary" type="button" disabled={!changed || busy || stale}
        onClick={()=>action('auth/permissions',{playerId:player.id,permissions:rights,previous},'Rechte für '+name+' gespeichert')}>
        <Check size={17}/>Rechte speichern
      </button>
    </Actions>
  </div>
}

export function PermissionManager({playerId}:{playerId?:string}) {
  const {session,data,players}=useApp()
  const [query,setQuery]=useState('')
  const [grantedOnly,setGrantedOnly]=useState(false)
  const [id,select]=useState(playerId)
  const player=id?players.get(id):undefined
  if (!session.admin) return null
  const grants=new Map(session.permissionGrants?.map(g=>[g.playerId,g.permissions]))
  if (id) return <Dialog key={id} title="Spielerrechte" wide>
    {player && player.id!==session.playerId
      ? <RightsEditor player={player} back={playerId?undefined:()=>select(undefined)}/>
      : <p className="hint">Dieses Profil kann nicht bearbeitet werden.</p>}
  </Dialog>
  const list=data.players.filter(p=>(!grantedOnly || grants.has(p.id)) &&
    normalized(p.name+' '+displayName(p)).includes(normalized(query)))
    .sort((a,b)=>displayName(a).localeCompare(displayName(b),'de'))
  return <Dialog title="Rechteverwaltung">
    <div className="rights-list">
      <div className="search"><Search size={18}/><input aria-label="Profil suchen" placeholder="Name oder Spitzname" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <div className="segmented">
        <button aria-pressed={!grantedOnly} onClick={()=>setGrantedOnly(false)}>Alle ({data.players.length})</button>
        <button aria-pressed={grantedOnly} onClick={()=>setGrantedOnly(true)}>Mit Zusatzrechten ({grants.size})</button>
      </div>
      {list.map(p=>{
        const rights=grants.get(p.id)??[]
        const own=p.id===session.playerId
        return <button key={p.id} className="rights-row" disabled={own} onClick={()=>select(p.id)}
          aria-label={'Rechte für '+displayName(p)} aria-haspopup="dialog">
          <Avatar player={p} size={37}/>
          <span>{displayName(p)}{own && ' (du)'}{p.nickname && <small>{p.name}</small>}</span>
          <small className={rights.length?'granted':''}>{presetName(rights)}</small>
          {!own && <ChevronRight size={16}/>}
        </button>
      })}
      {!list.length && <p className="hint">{query?'Keine passenden Profile.':grantedOnly?'Noch keine Zusatzrechte vergeben.':'Noch keine Spieler vorhanden.'}</p>}
    </div>
  </Dialog>
}
