import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { backupData, restoreData } from './updateBackup.ts'
import type { Staged, UpdateState } from './managedUpdate.ts'

const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const versionPattern = /^(?:0|[1-9]\d{0,14})(?:\.(?:0|[1-9]\d{0,14})){2}$/

function directory(path:string) {
  if (!existsSync(path)) mkdirSync(path,{mode:0o700})
  if (!lstatSync(path).isDirectory()) throw new Error('Ungültiger Update-Ordner.')
}

function releaseVersion(path:string) {
  const marker = JSON.parse(readFileSync(join(path,'release.json'),'utf8'))
  const pkg = JSON.parse(readFileSync(join(path,'package.json'),'utf8'))
  if (marker.name !== 'kickerboard' || marker.format !== 1 || pkg.name !== marker.name ||
      typeof marker.version !== 'string' || !versionPattern.test(marker.version) || pkg.version !== marker.version) {
    throw new Error('Ungültiges Kickerboard-Paket.')
  }
  return marker.version as string
}

// A stable launcher keeps its original working directory, terminal, Node executable,
// flags and environment. The active application is selected by one atomic state file.
// No Windows launch script, loaded dependency or user file is overwritten in place.
export async function supervise(root:string, args:string[]) {
  const home = join(root,'.kickerboard')
  const versions = join(home,'versions')
  const stateFile = join(home,'state.json')
  directory(home)
  directory(versions)
  const lock = new DatabaseSync(join(home,'launcher.sqlite'))
  try {
    lock.exec('BEGIN IMMEDIATE')
  } catch {
    lock.close()
    throw new Error('In diesem Ordner läuft bereits ein Kickerboard-Server.')
  }
  const location = (id?:string) => {
    if (id === undefined) return root
    if (!idPattern.test(id) || !lstatSync(join(versions,id)).isDirectory()) throw new Error('Ungültiger Versionsordner.')
    return join(versions,id)
  }
  function persist(state:UpdateState) {
    const next = join(home,randomUUID()+'.tmp')
    writeFileSync(next,JSON.stringify(state)+'\n',{mode:0o600,flag:'wx',flush:true})
    renameSync(next,stateFile)
    if (process.platform !== 'win32') {
      const fd = openSync(home,'r')
      try { fsyncSync(fd) } finally { closeSync(fd) }
    }
    return state
  }
  function rollback(state:UpdateState) {
    if (!state.backup || !/^backups\/[\w.-]+$/.test(state.backup) || state.backup.includes('..')) {
      throw new Error('Sicherung für die Wiederherstellung fehlt.')
    }
    console.warn('Update nicht abgeschlossen. Die vorherige Version und die Sicherung werden wiederhergestellt.')
    restoreData(root,join(root,state.backup))
    return persist({...state,phase:'rollback',error:'Der Start der neuen Version ist fehlgeschlagen. Vorherige Version und Daten wurden wiederhergestellt.'})
  }

  let child:ChildProcess | undefined
  let stopping = false
  const stop = () => {
    stopping = true
    if (child?.connected) child.send({type:'stop'},()=>{})
    if (child) setTimeout(()=>child?.kill('SIGKILL'),5000).unref()
  }
  process.on('SIGINT',stop)
  process.on('SIGTERM',stop)

  // During a trial the new server binds the real port but accepts no application
  // requests. Only release the gate after its identity and active version are durable.
  function run(path:string, expected:string, activate:()=>UpdateState) {
    return new Promise<{started:boolean, next?:Staged, code:number}>(resolve=>{
      let started = false
      let next:Staged | undefined
      let rejected = false
      const worker = fork(join(path,'server.ts'),args,{
        cwd:root,env:{...process.env,KICKERBOARD_WORKER:'1'},stdio:['inherit','inherit','inherit','ipc'],
      })
      child = worker
      const timeout = setTimeout(()=>{
        rejected = true
        console.warn('Zeitüberschreitung beim Start von Kickerboard.')
        worker.kill('SIGKILL')
      },60_000)
      worker.on('error',e=>console.error('Kickerboard-Serverfehler:',e.message))
      worker.on('message',message=>{
        if (!message || typeof message !== 'object' || stopping || rejected) return
        const msg = message as {type?:string,version?:string,id?:string}
        if (msg.type === 'ready' && !started) {
          clearTimeout(timeout)
          try {
            if (msg.version !== expected) throw new Error('Versionsprüfung fehlgeschlagen.')
            const state = activate()
            started = true
            worker.send({type:'activate',state})
          } catch (e) {
            rejected = true
            console.error(e)
            worker.kill('SIGKILL')
          }
        } else if (msg.type === 'install' && started && !next && msg.id && idPattern.test(msg.id)
            && msg.version && versionPattern.test(msg.version)) {
          next = {id:msg.id,version:msg.version}
        }
      })
      worker.once('close',code=>{
        clearTimeout(timeout)
        child = undefined
        resolve({started, next:code===0 ? next : undefined, code:code ?? 1})
      })
    })
  }
  try {
    let state:UpdateState = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile,'utf8')) : {phase:'ready'}
    // If interrupted during a trial, the previous version is still selected.
    if (state.phase === 'restarting') state = rollback(state)
    let trial:Staged | undefined
    while (!stopping) {
      let result:Awaited<ReturnType<typeof run>>
      let version:string
      try {
        const path = location(trial?.id ?? state.active)
        version = releaseVersion(path)
        if (trial && trial.version !== version) throw new Error('Das vorbereitete Paket wurde verändert.')
        console.log('Kickerboard '+version+' wird gestartet.')
        result = await run(path,version,()=>{
          if (trial) {
            state = persist({...state,active:trial.id,phase:'updated'})
            console.log('Update auf '+version+' abgeschlossen. Sicherung: '+state.backup)
          }
          return state
        })
      } catch (e) {
        if (!trial) throw e
        console.error('Die neue Version konnte nicht gestartet werden.',e)
        state = rollback(state)
        trial = undefined
        continue
      }
      if (stopping) break
      if (trial && !result.started) {
        state = rollback(state)
        trial = undefined
        continue
      }
      if (!result.next) {
        process.exitCode = result.started ? result.code : 1
        break
      }
      const {id,version:target} = result.next
      trial = undefined
      try {
        if (releaseVersion(location(id)) !== target) throw new Error('Das vorbereitete Paket stimmt nicht mit dem Update überein.')
        const backup = 'backups/'+new Date().toISOString().replace(/[:.]/g,'-')+'-v'+version+'-'+id.slice(0,8)
        console.log('Server angehalten. Sichere Daten nach '+backup)
        backupData(root,join(root,backup))
        state = persist({active:state.active,phase:'restarting',target,backup})
        trial = {id,version:target}
      } catch (e) {
        console.error('Update abgebrochen:',e)
        state = {active:state.active,phase:'failed',target,error:'Sicherung oder Update-Vorbereitung fehlgeschlagen. Die bisherige Version läuft weiter. Bitte Serverprotokoll prüfen.'}
        // Even a full disk must not prevent starting the unchanged server again.
        try { persist(state) } catch { console.warn('Update-Status konnte nicht gespeichert werden.') }
      }
    }
  } finally {
    process.off('SIGINT',stop)
    process.off('SIGTERM',stop)
    lock.close()
  }
}
