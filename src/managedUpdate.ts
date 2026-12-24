import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { extractRelease } from './releaseArchive.ts'
import { current, getUpdate, isNewer, UpdateError } from './updates.ts'

export type UpdateState = {
  active?: string
  phase: 'ready' | 'preparing' | 'restarting' | 'updated' | 'rollback' | 'failed'
  target?: string
  backup?: string
  error?: string
}
export type Staged = { id:string, version:string }
export type ManagedUpdate = ReturnType<typeof managedUpdate>

// Only the packaged server launched by the supervisor receives this capability.
// Keep downloads online. The supervisor makes the backup after SQLite has closed.
export function managedUpdate(root:string, restart:(release:Staged)=>void) {
  let active = false
  let status:UpdateState = {phase:'ready'}
  return {
    activate(state:UpdateState) { status = state; active = true },
    available() { return active },
    status() {
      const {phase,target,backup,error} = status
      return {current,phase,target,backup,error}
    },
    async prepare(version:string, request:typeof fetch) {
      if (!active || status.phase === 'preparing' || status.phase === 'restarting') {
        throw new UpdateError('Es läuft bereits ein Update.',409)
      }
      if (!isNewer(version)) throw new UpdateError('Bitte eine neuere Version auswählen.',409)
      status = {phase:'preparing',target:version}
      const id = randomUUID()
      const path = join(root,'.kickerboard','versions',id)
      let created = false
      try {
        // getUpdate pins the repository, exact latest stable version and asset digest.
        const archive = await getUpdate(version,request)
        if (!Buffer.isBuffer(archive)) throw new UpdateError('Das Update ist nicht verfügbar.',409)
        mkdirSync(path,{mode:0o700})
        created = true
        extractRelease(archive,path,version)
        status = {phase:'restarting',target:version}
        return () => {
          active = false
          restart({id,version})
        }
      } catch (e) {
        if (created) {
          try { rmSync(path,{recursive:true,force:true}) } catch { console.warn('Temporäre Update-Dateien blieben in .kickerboard/versions.') }
        }
        const problem = e instanceof UpdateError ? e : new UpdateError('Update konnte nicht geprüft oder entpackt werden. Speicherplatz und Schreibrechte prüfen.',500)
        status = {phase:'failed',target:version,error:problem.message}
        throw problem
      }
    },
  }
}
