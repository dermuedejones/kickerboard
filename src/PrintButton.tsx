import { lazy, Suspense } from 'react'
import { Printer } from 'lucide-react'
import type { StatsFilter } from './playerStats'
import type { Match, RankingRow, ScoringMode, Tournament } from './types'
import { displayName } from './policy'
import { canPrint } from './permissions'
import { Dialog, useApp } from './ui'

export type PrintJob =
  | {kind:'certificate',playerId:string,tournamentId?:string,filter?:StatsFilter}
  | {kind:'match',t:Tournament,match:Match}
  | {kind:'ranking',rows:RankingRow[],method:ScoringMode,filter:StatsFilter,tournamentId?:string}
  | {kind:'tournament',t:Tournament}

const PrintPreview = lazy(()=>import('./PrintPreview'))

export function PrintButton({job,compact,label,className=''}:{
  job:PrintJob,compact?:boolean,label?:string,className?:string
}) {
  const {session,players,show,busy} = useApp()
  if (!canPrint(session,job) || (job.kind==='match' && !job.match.score)) return null
  const side = (ids:string[])=>ids.map(id=>displayName(players.get(id)!)).join(' & ')
  const caption = job.kind==='certificate' ? 'Spielerzertifikat für '+side([job.playerId])
    : job.kind==='match' ? 'Spielergebnis drucken · '+side(job.match.a)+' gegen '+side(job.match.b)
    : job.kind==='ranking' ? 'Rangliste drucken' : 'Turnierbogen drucken'
  return <button type="button" className={'print-trigger '+(compact?'icon-btn':'btn outline')+' '+className}
    title={caption} aria-label={caption} aria-haspopup="dialog" disabled={busy}
    onClick={e=>{
      e.stopPropagation()
      show(<Suspense fallback={<Dialog title="Druckvorschau"><p className="hint">Vorschau wird vorbereitet …</p></Dialog>}>
        <PrintPreview job={job}/>
      </Suspense>)
    }}>
    <Printer size={16}/>{!compact && (label ?? (job.kind==='certificate'?'Spielerzertifikat':caption))}
  </button>
}
