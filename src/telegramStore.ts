import type { DatabaseSync } from 'node:sqlite'
import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto'
import type { Session, State } from './types.ts'
import type { TelegramBot } from './telegramApi.ts'
import type { TelegramStatus } from './telegramTypes.ts'

type Pairing={chat:number,group:boolean,name:string,expires:number}
type Kind='admin'|'player'|'group'
type Invitation={
  sid:string, kind:Kind, tournament:string|null, expires:number, token?:string,
  candidate?:Pairing & {digits:string, sender:number}
}
type Link={id:string,kind:Kind,chat:number,name:string,sid:string|null,tournament:string|null,notify:number}
type Config={bot:number,username:string,cursor:number}
export class TelegramRequestError extends Error {
  status:number
  constructor(status:number,message:string) { super(message);this.status=status }
}

export function createTelegramStore(db:DatabaseSync,adminKey:string,lookup:(sid:string)=>Session|undefined) {
  // Telegram IDs and associations stay outside the public state and JSON export.
  db.exec(`
    CREATE TABLE IF NOT EXISTS telegram_bot (
      id INTEGER PRIMARY KEY CHECK(id=1), bot INTEGER NOT NULL, username TEXT NOT NULL,
      cursor INTEGER NOT NULL, authority TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_links (
      id TEXT PRIMARY KEY, chat INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
      sid TEXT REFERENCES auth_sessions(sid) ON DELETE CASCADE,
      tournament TEXT, notify INTEGER NOT NULL, UNIQUE(kind,chat), UNIQUE(kind,sid)
    );
  `)
  const authority=createHmac('sha256',adminKey).update('kickerboard:telegram').digest('hex')
  const codes=new Map<string,Pairing>()
  // The token shown to Telegram cannot approve a link. Only the original
  // web session holds the separate request ID, and must confirm the match.
  const invitations=new Map<string,Invitation>()
  function clear() {
    codes.clear()
    invitations.clear()
    db.exec('DELETE FROM telegram_links; DELETE FROM telegram_bot')
  }
  if(db.prepare('SELECT 1 FROM telegram_bot WHERE authority<>?').get(authority)) clear()
  const configuration=db.prepare('SELECT bot,username,cursor FROM telegram_bot WHERE id=1')
  const config=()=>configuration.get() as Config|undefined
  function enable(bot:TelegramBot) {
    if(config()?.bot!==bot.id) {
      clear()
      db.prepare('INSERT INTO telegram_bot VALUES(1,?,?,0,?)').run(bot.id,bot.username,authority)
    } else db.prepare('UPDATE telegram_bot SET username=?').run(bot.username)
  }
  function advance(next:number) {
    db.prepare('UPDATE telegram_bot SET cursor=?').run(next)
  }
  function expire() {
    const now=Date.now()
    for(const [code,value] of codes) if(value.expires<=now) codes.delete(code)
    for(const [id,value] of invitations) if(value.expires<=now) invitations.delete(id)
    db.prepare('DELETE FROM telegram_links WHERE sid IS NOT NULL AND sid NOT IN (SELECT sid FROM auth_sessions WHERE expires>?)').run(now)
  }
  function prune(state:State) {
    for(const [id,value] of invitations)
      if(value.tournament && !state.tournaments.some(t=>t.id===value.tournament)) invitations.delete(id)
    db.prepare('DELETE FROM telegram_links WHERE kind=\'group\' AND tournament NOT IN (SELECT value FROM json_each(?))')
      .run(JSON.stringify(state.tournaments.map(t=>t.id)))
    expire()
  }
  function forget(chat:number) {
    for(const [code,pair] of codes) if(pair.chat===chat) codes.delete(code)
    for(const [id,value] of invitations) if(value.candidate?.chat===chat) invitations.delete(id)
    db.prepare('DELETE FROM telegram_links WHERE chat=?').run(chat)
  }
  function issue(chat:number,group:boolean,name:string) {
    expire()
    for(const [code,pair] of codes) if(pair.chat===chat) codes.delete(code)
    if(codes.size>=500) codes.delete(codes.keys().next().value!)
    const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    const code=Array.from(randomBytes(10),b=>alphabet[b%32]).join('')
    codes.set(code,{chat,group,name,expires:Date.now()+300000})
    return code
  }
  const byChat=db.prepare('SELECT * FROM telegram_links WHERE chat=? ORDER BY kind')
  const bySid=db.prepare("SELECT * FROM telegram_links WHERE sid=? AND kind='player'")
  function list() {expire();return db.prepare('SELECT * FROM telegram_links ORDER BY kind,name').all() as Link[]}
  function status(sid:string,owner:boolean):Pick<TelegramStatus,'links'|'personal'> {
    if(owner) return {links:list().map(link=>({
      id:link.id,name:link.name,kind:link.kind,notify:!!link.notify,
      playerId:link.sid ? lookup(link.sid)?.playerId ?? undefined : undefined,
      tournamentId:link.tournament ?? undefined,
    }))}
    const me=bySid.get(sid) as Link|undefined
    return me ? {personal:{name:me.name,notify:!!me.notify}} : {}
  }
  function target(body:Record<string,unknown>,owner:boolean,state:State) {
    const kind=body.kind
    if(owner ? kind!=='admin' && kind!=='group' : kind!=='player')
      throw new TelegramRequestError(403,'Diese Verbindung ist für deinen Zugang nicht erlaubt.')
    const tournament=kind==='group' && typeof body.tournamentId==='string' ? body.tournamentId : null
    if(kind==='group' && !state.tournaments.some(t=>t.id===tournament))
      throw new TelegramRequestError(400,'Bitte wähle ein vorhandenes Turnier.')
    return {kind:kind as Kind,tournament}
  }
  function connect(sid:string,kind:Kind,tournament:string|null,pair:Pairing,notify:boolean) {
    if((byChat.all(pair.chat) as Link[]).some(link=>link.kind===kind) ||
      (kind!=='group' && db.prepare('SELECT 1 FROM telegram_links WHERE sid=?').get(sid)))
      throw new TelegramRequestError(409,'Diese Verbindung besteht bereits. Trenne sie vor einem Wechsel.')
    db.prepare('INSERT INTO telegram_links (id,chat,kind,name,sid,tournament,notify) VALUES(?,?,?,?,?,?,?)')
      .run(randomUUID(),pair.chat,kind,pair.name,kind==='group'?null:sid,tournament,Number(kind!=='admin' && notify))
    for(const [id,value] of invitations)
      if(value.sid===sid || value.candidate?.chat===pair.chat) invitations.delete(id)
    for(const [code,pending] of codes) if(pending.chat===pair.chat) codes.delete(code)
  }
  function invite(sid:string,owner:boolean,body:Record<string,unknown>,state:State) {
    expire()
    const {kind,tournament}=target(body,owner,state)
    for(const [id,value] of invitations) if(value.sid===sid) invitations.delete(id)
    if(invitations.size>=500) throw new TelegramRequestError(429,'Zu viele offene Anfragen. Bitte versuche es später erneut.')
    const id=randomUUID()
    const token='kb_'+randomBytes(24).toString('base64url')
    const expires=Date.now()+300000
    invitations.set(id,{sid,kind,tournament,token,expires})
    const url='https://t.me/'+config()!.username+(kind==='group'?'?startgroup=':'?start=')+token
    return {id,url,expiresAt:expires}
  }
  function scan(token:string,chat:number,group:boolean,name:string,sender:number) {
    if(!/^kb_[A-Za-z0-9_-]{32}$/.test(token)) return
    expire()
    const entry=Array.from(invitations.values()).find(value=>value.token===token)
    if(!entry || (entry.kind==='group')!==group || !lookup(entry.sid)) return
    const digits=String(randomInt(100000,1000000))
    entry.token=undefined
    entry.candidate={chat,group,name,digits,sender,expires:entry.expires}
    return {digits,kind:entry.kind}
  }
  function invitation(sid:string,id:unknown) {
    const entry=typeof id==='string' ? invitations.get(id) : undefined
    if(!entry || entry.sid!==sid || entry.expires<=Date.now())
      throw new TelegramRequestError(410,'Der QR-Code ist nicht mehr gültig. Erstelle einen neuen.')
    return entry
  }
  function cancel(sid:string,id:unknown) {
    invitation(sid,id)
    invitations.delete(id as string)
  }
  function approve(sid:string,owner:boolean,id:unknown,notify:boolean,state:State) {
    const entry=invitation(sid,id)
    if(!entry.candidate) throw new TelegramRequestError(409,'Öffne den QR-Code zuerst in Telegram.')
    const {kind,tournament}=target({kind:entry.kind,tournamentId:entry.tournament},owner,state)
    connect(sid,kind,tournament,entry.candidate,notify)
  }
  function edit(body:Record<string,unknown>,sid:string,owner:boolean,state:State) {
    expire()
    if(body.action==='pair') {
      const {kind,tournament}=target(body,owner,state)
      const code=typeof body.code==='string' ? body.code.trim().toUpperCase() : ''
      const pair=codes.get(code)
      if(!pair || pair.group!==(kind==='group'))
        throw new TelegramRequestError(400,'Der Code ist ungültig, abgelaufen oder für einen anderen Chat bestimmt.')
      connect(sid,kind,tournament,pair,body.notify===true)
      return
    }
    const link=(owner ? (typeof body.id==='string' && db.prepare('SELECT * FROM telegram_links WHERE id=?').get(body.id))
      : bySid.get(sid)) as Link|undefined
    if(!link || (!owner && body.id!==undefined && body.id!==link.id)) throw new TelegramRequestError(404,'Verbindung nicht gefunden.')
    if(body.action==='unlink') db.prepare('DELETE FROM telegram_links WHERE id=?').run(link.id)
    else if(body.action==='notify' && typeof body.notify==='boolean' && link.kind!=='admin')
      db.prepare('UPDATE telegram_links SET notify=? WHERE id=?').run(Number(body.notify),link.id)
    else throw new TelegramRequestError(400,'Ungültige Telegram-Aktion.')
  }
  function access(chat:number,group:boolean) {
    const rows=byChat.all(chat) as Link[]
    const links=rows.filter(link=>link.kind==='group' ? group : !group && link.sid && lookup(link.sid))
    if(!links.length) return
    const player=links.find(l=>l.kind==='player')
    const admin=links.some(l=>l.kind==='admin')
    const session:Session=player ? lookup(player.sid!)! : {admin:false,playerId:null,pending:null,requests:[]}
    session.admin=admin
    return {
      session,group,binding:links.map(l=>l.id).join('-'),
      tournamentId:(player??links[0]).tournament ?? undefined,
      select:(id:string)=>{if(!group) db.prepare('UPDATE telegram_links SET tournament=? WHERE chat=?').run(id,chat)},
    }
  }
  function subscribed(link:Link) {
    return !!db.prepare('SELECT 1 FROM telegram_links WHERE id=? AND notify=1').get(link.id) &&
      (link.kind==='group' || !!(link.sid && lookup(link.sid)))
  }
  return {config,enable,clear,advance,prune,issue,edit,access,status,forget,list,subscribed,
    invite,scan,invitation,cancel,approve}
}
