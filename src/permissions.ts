import type { Session, Tournament } from './types.ts'

export const permissionKeys = [
  'printOwnCertificate','printCertificates','printResults','printRankings','printSheets',
  'scoreGames','insertGames','resumePlayers',
] as const
export type Permission = typeof permissionKeys[number]
type Assistance = 'scoreGames'|'insertGames'|'resumePlayers'
type Printable = {kind:'certificate',playerId:string}|{kind:'match'|'ranking'|'tournament'}

function granted(session:Session,permission:Permission) {
  return !!session.playerId && !session.pending && !!session.permissions?.includes(permission)
}

export function canPrint(session:Session,job:Printable) {
  if (session.admin) return true
  switch (job.kind) {
    case 'certificate': return granted(session,'printCertificates') ||
      (job.playerId===session.playerId && granted(session,'printOwnCertificate'))
    case 'match': return granted(session,'printResults')
    case 'ranking': return granted(session,'printRankings')
    case 'tournament': return granted(session,'printSheets')
  }
}

export function canAssist(session:Session,t:Tournament,right:Assistance) {
  return session.admin || (!!session.playerId && granted(session,right) && t.players.includes(session.playerId))
}

const printing:Permission[]=['printCertificates','printResults','printRankings','printSheets']
const assisting:Permission[]=['scoreGames','insertGames','resumePlayers']
export const presets: {label:string,rights:Permission[]}[] = [
  {label:'Standard',rights:[]},
  {label:'Eigenes Zertifikat',rights:['printOwnCertificate']},
  {label:'Druckservice',rights:printing},
  {label:'Turnierhilfe',rights:assisting},
  {label:'Alle Zusatzrechte',rights:[...printing,...assisting]},
]

// "Alle Zertifikate" already includes the player's own certificate.
export const effectiveRights = (rights:Permission[])=>permissionKeys.filter(right=>
  rights.includes(right) && !(right==='printOwnCertificate' && rights.includes('printCertificates')))

export function presetName(rights:Permission[]) {
  const keys=effectiveRights(rights)
  return presets.find(p=>p.rights.length===keys.length && p.rights.every(r=>keys.includes(r)))?.label ?? 'Individuell'
}
