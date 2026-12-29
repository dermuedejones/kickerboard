import type { DatabaseSync } from 'node:sqlite'
import { queued } from './schedule.ts'
import { createTelegramApi, TelegramApiError, type TelegramBot, type TelegramUpdate } from './telegramApi.ts'
import { createTelegramStore, TelegramRequestError } from './telegramStore.ts'
import { createCommands, type TelegramGame, type Reply } from './telegramCommands.ts'
import { telegramName, telegramResult, telegramTurn } from './telegramInfo.ts'
import type { TelegramStatus } from './telegramTypes.ts'
import type { ScoreChange, Session, State } from './types.ts'

const failure=(error:unknown)=>error instanceof TelegramApiError ? error.message : 'Telegram ist zurzeit nicht erreichbar.'
const intro='Öffne in Kickerboard „Mein Profil → Telegram“ oder als Hauptleitung „Einstellungen → Telegram-Bot“. Sende hier /verbinden für deinen persönlichen Code.'
const groupIntro='Ein Gruppenadmin kann mit /verbinden einen Code anfordern. Die Hauptleitung verbindet die Gruppe dann in Kickerboard mit einem Turnier.'

export function createTelegram(db:DatabaseSync,adminKey:string,key:string,request:typeof fetch,
  lookup:(sid:string)=>Session|undefined, game:TelegramGame) {
  const configured=!!key.trim()
  const api=createTelegramApi(key,request)
  const store=createTelegramStore(db,adminKey,lookup)
  const commands=createCommands(game)
  const closed=new AbortController()
  let running:AbortController|undefined
  let retry:NodeJS.Timeout|undefined
  let bot:TelegramBot|undefined
  let online=false
  let problem=''
  let revision=0

  function stop() {
    clearTimeout(retry)
    retry=undefined
    running?.abort()
    running=undefined
    online=false
    problem=''
    commands.clear()
    revision++
  }
  function disable() {
    stop()
    store.clear()
  }
  function close() {
    stop()
    closed.abort()
  }

  async function handle(update:TelegramUpdate,identity:TelegramBot,signal:AbortSignal,since:number) {
    if(signal.aborted) return
    const membership=update.my_chat_member
    if(membership) {
      if(['left','kicked','restricted'].includes(membership.new_chat_member?.status))
        store.forget(membership.chat.id)
      return
    }
    const query=update.callback_query
    const msg=query?.message ?? update.message
    const from=query?.from ?? msg?.from
    if(!msg || !from || !Number.isSafeInteger(from.id) || from.id<=0 || from.is_bot ||
      !Number.isSafeInteger(msg.chat?.id) || msg.sender_chat) return
    const chat=msg.chat.id
    const group=msg.chat.type==='group' || msg.chat.type==='supergroup'
    if(group ? chat>=0 : msg.chat.type!=='private'||chat!==from.id) return
    let cmd='',args=''
    if(query) {
      if(!query.data || (msg.from && msg.from.id!==identity.id)) return
      void api.answer(query.id,signal).catch(()=>{})
    } else {
      // Ignore chat history after activation, messages sent during downtime,
      // and commands explicitly addressed to another bot.
      if(!Number.isSafeInteger(msg.date) || msg.date<since || msg.date<Date.now()/1000-120) return
      const match=/^\/([a-z]+)(?:@([a-z0-9_]+))?(?:\s+([^\n]*))?$/i.exec(msg.text?.trim() || '')
      if(!match || (match[2] && match[2].toLowerCase()!==identity.username.toLowerCase())) return
      cmd=match[1].toLowerCase()
      args=match[3]?.trim() || ''
      if(cmd!=='start') args=args.toLowerCase()
      if(group && !match[2] && !['start','verbinden','trennen','hilfe','help','live','plan','tabelle','ergebnisse','ich','pause','weiter','beitreten','ergebnis','anmeldung','planung'].includes(cmd)) return
    }
    const reply=async ({text,buttons}:Reply)=>{
      if(signal.aborted) return
      try {await api.send(chat,text,buttons,signal)}
      catch(e) {
        if(signal.aborted) return
        if(e instanceof TelegramApiError && e.code===403) store.forget(chat)
        else throw e
      }
    }
    const qr=cmd==='start' && args.startsWith('kb_')
    if(qr || cmd==='verbinden' || cmd==='trennen') {
      if(group) {
        const verified=await api.isGroupAdmin(chat,from.id,signal).catch(()=>false)
        if(signal.aborted) return
        if(!verified) return reply({text:'Nur bestätigte Gruppenadmins dürfen die Gruppe verbinden oder trennen. Prüfe, ob der Bot die Mitgliedschaft prüfen darf.'})
      }
      if(cmd==='trennen') {
        store.forget(chat)
        return reply({text:'Die Verbindung zu Kickerboard wurde getrennt.'})
      }
      const name=telegramName(group ? msg.chat.title || 'Gruppe' : from.username || from.first_name || 'Telegram-Konto')
      if(qr) {
        const request=store.scan(args,chat,group,name,from.id)
        if(!request) return reply({text:'Dieser QR-Code ist ungültig, abgelaufen oder für einen anderen Chat bestimmt. Erstelle in Kickerboard einen neuen.'})
        const role=group ? 'Gruppe' : request.kind==='admin' ? 'Hauptleitung' : 'Spielerprofil'
        return reply({text:'Kickerboard · '+role+'\n'+name+'\n\nPrüfnummer '+request.digits+
          '\n\nVergleiche die Nummer in Kickerboard. Bestätige nur, wenn du den QR-Code selbst angefordert hast. Öffne danach das Menü mit /start.'})
      }
      const code=store.issue(chat,group,name)
      return reply({text:'Verbindungscode für '+(group?'diese Gruppe':'deinen privaten Chat')+'\n\n'+code+
        '\n\nEinmalig fünf Minuten gültig. '+(group?'Die Hauptleitung gibt ihn unter Einstellungen → Telegram-Bot → Gruppe ein.':
          'Gib ihn selbst in Kickerboard unter Mein Profil → Telegram oder als Hauptleitung unter Einstellungen → Telegram-Bot → Admin ein. Teile ihn nicht.')})
    }

    const access=store.access(chat,group)
    if(!access) return reply({text:group?groupIntro:intro})
    let result:Reply
    try {
      result=commands.run(access,cmd,args,query?.data)
    } catch (e) {
      result={text:e instanceof TelegramRequestError ? e.message : 'Die Aktion ist fehlgeschlagen. Prüfe den Spielplan in der App.'}
    }
    return reply(result)
  }

  function run(identity:TelegramBot) {
    stop()
    bot=identity
    store.enable(identity)
    const controller=new AbortController()
    running=controller
    const {signal}=controller
    const since=Math.floor(Date.now()/1000)
    online=true
    void api.poll(store.config()!.cursor, update=>handle(update,identity,signal,since),store.advance,
      error=>{if(!signal.aborted){online=!error;problem=error}},signal)
      .catch(()=>{if(!signal.aborted){online=false;problem='Telegram-Abruf beendet. Bitte prüfe die Verbindung.'}})
  }

  // Restarts may resume a previously enabled bot only after revalidating its
  // identity. Never transfer existing links to a different bot or webhook.
  async function start() {
    const saved=store.config()
    if(!saved || !configured || closed.signal.aborted || running) return
    const current=revision
    try {
      const identity=await api.probe(closed.signal)
      if(closed.signal.aborted || current!==revision) return
      if(identity.id!==saved.bot) {
        disable()
        problem='Der Bot hat sich geändert. Bitte aktiviere ihn erneut und verbinde die Chats neu.'
      } else run(identity)
    } catch(e) {
      if(closed.signal.aborted || current!==revision) return
      problem=failure(e)
      clearTimeout(retry)
      retry=setTimeout(()=>{if(current===revision) void start()},60_000)
      retry.unref()
    }
  }

  async function settings(sid:string,body?:Record<string,unknown>):Promise<TelegramStatus> {
    const user=lookup(sid)
    const owner=!!user?.admin && !user.playerId
    if(!user || (!owner && !user.playerId)) throw new TelegramRequestError(403,'Bitte melde dich zuerst an.')
    if(body!==undefined) {
      if(!body || typeof body!=='object' || Array.isArray(body)) throw new TelegramRequestError(400,'Ungültige Eingabe.')
      const action=body.action
      if(action==='test'||action==='enable'||action==='disable') {
        if(!owner) throw new TelegramRequestError(403,'Nur die Hauptleitung darf den Bot verwalten.')
        if(action==='disable') disable()
        else {
          const previous=revision
          const identity=await api.probe(closed.signal).catch(e=>{throw new TelegramRequestError(502,failure(e))})
          if(previous!==revision || closed.signal.aborted || !lookup(sid)?.admin)
            throw new TelegramRequestError(409,'Der Zugang oder die Konfiguration hat sich geändert.')
          if(action==='enable') run(identity)
          else {
            const saved=store.config()
            if(saved && saved.bot!==identity.id)
              throw new TelegramRequestError(409,'Der Bot hat sich geändert. Trenne zuerst die bisherigen Verbindungen.')
            bot=identity
          }
        }
      } else {
        if(!store.config()) throw new TelegramRequestError(409,'Der Bot ist noch nicht aktiv.')
        store.edit(body,sid,owner,game.snapshot())
      }
    }
    const cfg=store.config()
    const status:TelegramStatus={configured,enabled:configured && !!cfg,username:cfg?.username ?? bot?.username}
    if(owner) {
      status.online=online
      if(problem) status.error=problem
    }
    return {...status,...store.status(sid,owner)}
  }

  async function qr(sid:string,body:Record<string,unknown>) {
    const user=lookup(sid)
    if(!user || (!user.admin && !user.playerId)) throw new TelegramRequestError(403,'Bitte melde dich zuerst an.')
    if(!body || typeof body!=='object' || Array.isArray(body)) throw new TelegramRequestError(400,'Ungültige Eingabe.')
    const {action,id}=body
    const owner=user.admin && !user.playerId
    if(action==='create') {
      if(!running || !store.config()) throw new TelegramRequestError(409,'Der Bot ist noch nicht aktiv.')
      return store.invite(sid,owner,body,game.snapshot())
    }
    if(action==='cancel') {
      store.cancel(sid,id)
      return settings(sid)
    }
    const {candidate,expires}=store.invitation(sid,id)
    if(action==='check') return {expiresAt:expires,name:candidate?.name,digits:candidate?.digits}
    if(action!=='confirm') throw new TelegramRequestError(400,'Ungültige QR-Aktion.')
    if(candidate?.group) {
      const verified=await api.isGroupAdmin(candidate.chat,candidate.sender,running?.signal).catch(()=>false)
      if(!verified || !lookup(sid)?.admin) throw new TelegramRequestError(403,'Die Gruppenrechte konnten nicht bestätigt werden.')
    }
    if(!running) throw new TelegramRequestError(410,'Dieser QR-Code ist abgelaufen.')
    store.approve(sid,owner,id,body.notify===true,game.snapshot())
    return settings(sid)
  }

  function changed(before:State,after:State,scored?:ScoreChange) {
    if(!running) return
    const {signal}=running
    const links=store.list().filter(l=>l.notify)
    if(!links.length) return
    for(const t of after.tournaments) {
      const old=before.tournaments.find(other=>other.id===t.id)
      const head=t.finished ? undefined : queued(t)[0]
      const last=old && !old.finished ? queued(old)[0] : undefined
      const turn=head && (head.id!==last?.id || JSON.stringify([head.a,head.b])!==JSON.stringify([last.a,last.b])) ? head : undefined
      const result=scored?.tournamentId===t.id && scored.score ? {...scored.match,score:scored.score} : undefined
      if(!result && !turn) continue
      for(const link of links) {
        const messages:string[]=[]
        if(link.kind==='group' && link.tournament===t.id) {
          if(result) messages.push(telegramResult(after,t,result))
          if(turn) messages.push(telegramTurn(after,t,turn))
        } else if(link.kind==='player' && turn && link.sid) {
          const id=lookup(link.sid)?.playerId
          if(id && [...turn.a,...turn.b].includes(id)) messages.push(telegramTurn(after,t,turn))
        }
        if(!messages.length) continue
        queueMicrotask(()=>{
          if(signal.aborted || !store.subscribed(link)) return
          void api.send(link.chat,messages.join('\n\n'),undefined,signal).catch(e=>{
            if(signal.aborted) return
            if(e instanceof TelegramApiError && e.code===403) store.forget(link.chat)
            else problem=failure(e)
          })
        })
      }
    }
  }
  return {start,close,settings,qr,changed,prune:store.prune}
}
