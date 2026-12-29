export type TelegramStatus = {
  configured:boolean
  enabled:boolean
  username?:string
  online?:boolean
  error?:string
  personal?:{name:string,notify:boolean}
  links?:{id:string,kind:'admin'|'player'|'group',name:string,playerId?:string,tournamentId?:string,notify:boolean}[]
}
