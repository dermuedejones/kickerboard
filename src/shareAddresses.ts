import { get, type IncomingMessage } from 'node:http'
import { unavailable, validatedAddresses, type ShareAddresses } from './shareUrls.ts'

function fromHub(data:unknown):ShareAddresses {
  if (!data || typeof data !== 'object' || !('enabled' in data) || typeof data.enabled !== 'boolean' ||
      !('kickerboard' in data) || !data.kickerboard || typeof data.kickerboard !== 'object') return unavailable
  return validatedAddresses(data.kickerboard,data.enabled)
}

async function discover(port:number):Promise<ShareAddresses> {
  try {
    // A direct, one-shot loopback request. No environment proxy, redirect
    // handling, incoming headers, browser cookies or game credentials.
    const response = await new Promise<IncomingMessage>((resolve,reject) => {
      get({host:'127.0.0.1',port,path:'/api/vpn-links',agent:false,signal:AbortSignal.timeout(900)},resolve)
        .on('error',reject)
    })
    if (response.statusCode !== 200 || !/^application\/json(?:;|$)/i.test(response.headers['content-type'] || '')) {
      response.destroy()
      return unavailable
    }
    const chunks:Buffer[] = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > 8192) return unavailable
      chunks.push(chunk)
    }
    return fromHub(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } catch { return unavailable }
}

export function createShareAddresses(port = process.env.PI2HELP_PORT ?? '8088') {
  if (!/^[1-9]\d{3,4}$/.test(port) || +port < 1024 || +port > 65535) return async () => unavailable
  // Concurrent dialogs share one bounded request. Reopening checks live state.
  let pending:Promise<ShareAddresses>|undefined
  return () => pending ??= discover(+port).finally(() => { pending = undefined })
}
