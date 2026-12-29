import { randomBytes } from 'node:crypto'
import { isOpen } from './policy.ts'
import { queued } from './schedule.ts'
import { canScore } from './scoreAccess.ts'
import { telegramFixture, telegramInfo, telegramName } from './telegramInfo.ts'
import type { TelegramButton } from './telegramApi.ts'
import type { Session, State, Tournament } from './types.ts'

export type TelegramAction =
  | {kind:'join'|'pause'|'resume'|'registrationOpen'|'registrationClose'|'pauseQueue'|'resumeQueue'}
  | {kind:'score',matchId:string,score:[number,number],revision:number}
export type TelegramGame = {
  snapshot:()=>State
  live:(id:string)=>{matchId:string|null,goals:string[],revision:number}
  apply:(session:Session,tournamentId:string,action:TelegramAction)=>string
}
export type Reply = {text:string,buttons?:TelegramButton[][]}
type Access = {
  group:boolean
  session:Session
  tournamentId?:string
  // Unique for the current association. Reconnecting invalidates old buttons.
  binding:string
  select:(id:string)=>void
}
type Choice = {
  binding:string, expires:number, command:string, args:string,
  tournamentId?:string, matchId?:string, revision?:number,
}
const info = ['live','plan','tabelle','ergebnisse','ich'] as const
const summary = '/live · Aktuelles Spiel\n/plan · Nächste drei Spiele\n/tabelle · Rangliste\n/ergebnisse · Letzte Ergebnisse'
const stale = 'Diese Auswahl ist abgelaufen. Öffne das Menü erneut mit /start.'

export function createCommands(game:TelegramGame) {
  // Telegram limits callback_data to 64 bytes. Never put a browser session,
  // player ID or a mutable list position into a button.
  const choices = new Map<string,Choice>()
  function clear(){ choices.clear() }

  function run(access:Access,command:string,args:string,callback?:string):Reply {
    const {session,binding,group} = access
    const state=game.snapshot()
    const now=Date.now()
    const choice=callback ? choices.get(callback) : undefined
    if(callback) {
      if(!choice || choice.binding!==binding || choice.expires<=now) return {text:stale}
      command=choice.command
      args=choice.args
    }
    function key(text:string,command:string,args='',scope:Partial<Pick<Choice,'tournamentId'|'matchId'|'revision'>>={}):TelegramButton {
      while(choices.size>=4096) choices.delete(choices.keys().next().value!)
      const token=randomBytes(12).toString('base64url')
      choices.set(token,{command,args,binding,expires:now+10*60_000,...scope})
      return {text,callback_data:token}
    }
    const display = (t:Tournament)=>telegramName(t.name)
    const playerId=session.playerId
    const own=(t:Tournament)=>!!playerId && t.players.includes(playerId)
    const active=state.tournaments.filter(t=>!t.finished)
    const list=[...active,...state.tournaments.filter(t=>t.finished)]
    const select = (page=0):Reply=>{
      if(!list.length) return {text:'Es gibt noch keine Turniere.'}
      const start=Math.max(0,Math.min(page,Math.floor((list.length-1)/8)))*8
      const buttons=list.slice(start,start+8).map(t=>[key(
        (own(t)?'✓ ':'')+display(t).slice(0,42)+' · '+(t.finished?'beendet':isOpen(t)?'offen':t.date),'choose',t.id)])
      const nav:TelegramButton[]=[]
      if(start>0) nav.push(key('‹ Zurück','turniere',String(page-1)))
      if(start+8<list.length) nav.push(key('Weiter ›','turniere',String(page+1)))
      if(nav.length) buttons.push(nav)
      return {text:'Welches Turnier möchtest du öffnen?\n✓ Du spielst mit.',buttons}
    }
    if (!group && command==='turniere') return select(choice ? Number(args) : 0)
    if (!group && choice && command==='choose') {
      if(!list.some(t=>t.id===args)) return {text:stale}
      access.select(args)
      access.tournamentId=args
      command='start'
    }
    if (!group && !access.tournamentId) {
      const mine=active.filter(own)
      const fallback=mine.length===1 ? mine[0] : active.length===1 ? active[0] : list.length===1 ? list[0] : undefined
      if (fallback) {
        access.select(fallback.id)
        access.tournamentId=fallback.id
      }
    }
    const selected=list.find(t=>t.id===access.tournamentId)
    if (!selected) return group ? {text:'Diese Gruppe ist keinem Turnier zugeordnet.'} : select()
    const t=selected
    if (choice?.tournamentId && choice.tournamentId!==t.id) return {text:stale}
    const title=display(t)
    const current=t.finished ? undefined : queued(t)[0]
    const live=game.live(t.id)
    const local=(label:string,cmd:string,arg='')=>key(label,cmd,arg,{tournamentId:t.id})
    function menu():TelegramButton[][] {
      const rows=[[local('⚽ Live','live'),local('Spielplan','plan')],[local('Tabelle','tabelle'),local('Ergebnisse','ergebnisse')]]
      if(group) return rows
      if(playerId && own(t)) {
        const personal=[local('Meine Statistik','ich')]
        if(!t.finished) personal.push(t.paused?.includes(playerId) ? local('Wieder mitspielen','weiter') : local('Pause','pause'))
        rows.push(personal)
      } else if(playerId && isOpen(t)) rows.push([local('Mitspielen','beitreten')])
      if(current && canScore(t,current,session)) rows.push([key('Ergebnis eintragen','ergebnis','',{tournamentId:t.id,matchId:current.id})])
      if(session.admin && !t.finished) {
        if(!t.classic?.groups) rows.push([isOpen(t) ? local('Anmeldung schließen','anmeldung','zu') : local('Anmeldung öffnen','anmeldung','auf')])
        if(t.queue?.mode==='rolling' && (t.queue.running || t.queue.pausedAt!==undefined))
          rows.push([t.queue.running ? local('Planung pausieren','planung','pause') : local('Planung fortsetzen','planung','weiter')])
      }
      rows.push([key('Turnier wechseln','turniere','0')])
      return rows
    }
    if(command==='start'||command==='hilfe'||command==='help') {
      const lines=['⚽ '+title,summary]
      if (!group) {
        lines.push('/turniere · Turnier wechseln')
        if (playerId) lines.push('/ich · Meine Statistik\n/beitreten · Mitspielen\n/pause und /weiter · Teilnahme')
        lines.push('/ergebnis 5:3 · Endstand bestätigen')
        if (session.admin) lines.push('Turnierleitung\n/anmeldung auf oder zu\n/planung pause oder weiter')
      }
      lines.push('/trennen · Verbindung lösen')
      return {text:lines.join('\n\n'),buttons:menu()}
    }
    if (group && !['plan','live','tabelle','ergebnisse'].includes(command))
      return {text:'Diese Funktion gibt es nur im privaten Chat. Mit /hilfe siehst du die Gruppenbefehle.'}
    if (info.some(name=>name===command)) {
      return {text:telegramInfo(command as typeof info[number],state,t,playerId,live),buttons:menu()}
    }
    if (callback) choices.delete(callback)
    if (t.finished) return {text:'Dieses Turnier ist beendet. Wähle mit /turniere ein anderes Turnier.'}
    function apply(action:TelegramAction):Reply {
      return {text:title+'\n'+game.apply(session,t.id,action),buttons:[[key('Menü','start')]]}
    }
    if (command==='anmeldung' || command==='planung') {
      if(!session.admin) return {text:'Nur die Turnierleitung kann diese Einstellung ändern.'}
      if(command==='anmeldung') {
        if(!args) {
          if(t.classic?.groups) return {text:'Die Gruppen wurden bereits ausgelost.'}
          return {text:title+'\nDie Anmeldung ist '+(isOpen(t)?'offen.':'geschlossen.'),
            buttons:[[isOpen(t)?local('Anmeldung schließen','anmeldung','zu'):local('Anmeldung öffnen','anmeldung','auf')]]}
        }
        if(!['auf','zu'].includes(args)) return {text:'Verwende /anmeldung auf oder /anmeldung zu.'}
        return apply({kind:args==='auf'?'registrationOpen':'registrationClose'})
      }
      if(!args) {
        if(t.queue?.mode!=='rolling' || (!t.queue.running && t.queue.pausedAt===undefined))
          return {text:title+'\nIn diesem Turnier ist gerade keine automatische Spielplanung aktiv.'}
        return {text:title+'\nDie Spielplanung '+(t.queue.running?'läuft.':'pausiert.'),
          buttons:[[t.queue.running?local('Planung pausieren','planung','pause'):local('Planung fortsetzen','planung','weiter')]]}
      }
      if(!['pause','weiter'].includes(args)) return {text:'Verwende /planung pause oder /planung weiter.'}
      return apply({kind:args==='pause'?'pauseQueue':'resumeQueue'})
    }
    if(command==='beitreten'||command==='pause'||command==='weiter') {
      if(!playerId) return {text:'Verbinde dafür auch dein Spielerprofil über /verbinden.'}
      if (command!=='beitreten' && !own(t)) return {text:'Du nimmst an diesem Turnier nicht teil.'}
      return apply({kind:command==='beitreten'?'join':command==='pause'?'pause':'resume'})
    }
    if(command==='abbrechen' && choice) {
      choices.delete(args)
      return {text:'Kein Ergebnis gespeichert.',buttons:menu()}
    }
    if(command==='ergebnis'||(choice && command==='bestaetigen')) {
      if(!current || (choice?.matchId && choice.matchId!==current.id) ||
        (choice?.revision!==undefined && choice.revision!==live.revision))
        return {text:'Die Partie hat sich geändert oder ist nicht mehr offen. Prüfe /live.'}
      if(!canScore(t,current,session)) return {text:'Du darfst für die aktuelle Partie kein Ergebnis eintragen.'}
      const fixture=telegramFixture(state,current)
      const scope={tournamentId:t.id,matchId:current.id,revision:live.revision}
      const score=live.goals.length ? ['a','b'].map(s=>live.goals.filter(g=>g===s).length).join(':') : ''
      if(score && !score.includes('5')) return {text:'Die Live-Zählung läuft noch. Bitte zuerst am Tisch zu Ende zählen.'}
      if(!args && score) args=score
      if(!args) {
        const buttons=['a','b'].map(side=>[0,1,2,3,4].map(n=>{
          const value=side==='a'?'5:'+n:n+':5'
          return key(value,'ergebnis',value,scope)
        }))
        return {text:title+'\n'+fixture+'\nBitte den Endstand in dieser Reihenfolge auswählen.',buttons}
      }
      if(!/^(5:[0-4]|[0-4]:5)$/.test(args)) return {text:'Ein Team braucht genau fünf Tore. Beispiel /ergebnis 5:3'}
      if(score && score!==args) return {text:'Der Endstand stimmt nicht mit der Live-Zählung überein.'}
      if(command==='bestaetigen') return apply({kind:'score',matchId:current.id,score:args.split(':').map(Number) as [number,number],revision:live.revision})
      const confirm=key('Speichern','bestaetigen',args,scope)
      const cancel=key('Abbrechen','abbrechen',confirm.callback_data,scope)
      return {text:title+'\n'+fixture+'\nEndstand '+args+' wirklich speichern?',buttons:[[confirm,cancel]]}
    }
    return {text:'Unbekannter Befehl. Mit /hilfe öffnest du das Menü.'}
  }
  return {run,clear}
}
