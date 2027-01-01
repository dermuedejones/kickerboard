#!/usr/bin/env node
// Local administration for an unpacked Kickerboard release. No npm dependencies.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { isIP } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { checkServerIdentity } from 'node:tls'
import { parseArgs, parseEnv } from 'node:util'

const usage = `kb [command] [--port N]
node kickerboard.mjs [command] [--dir PATH] [--port N]
  status                Web server, database, systemd and mDNS services
  health [--json]       Test the local server and SQLite, exit 1 if unavailable
  urls                  Public addresses, preferred one first
  admin-url             Private recovery link (also works offline)
  admin-url --network   Prefer the shared DNS name, then the LAN address
  admin-url --network shared|https|lan|vpn|ip
                        Require shared HTTP or HTTPS, LAN, VPN DNS or VPN IP
  --port N              Local Kickerboard backend port, not the Nginx port
  --help                Show this help
Run on the host. Keep admin links private.`

function installation(dir) {
  const here = import.meta.dirname
  const candidates = dir ? [dir] : [process.cwd(), here, ...(basename(here)==='scripts' ? [dirname(here)] : [])]
  for (const candidate of candidates) {
    if (!existsSync(join(candidate,'server.ts'))) continue
    let path = realpathSync(candidate)
    if (basename(dirname(path)) === 'versions' && basename(dirname(dirname(path))) === '.kickerboard')
      path = resolve(path,'../../..')
    if (existsSync(join(path,'server.ts'))) return path
  }
  throw Error('Run in the Kickerboard folder or use --dir PATH.')
}

function unitPort(root) {
  const path = '/etc/systemd/system/kickerboard.service'
  if (process.platform !== 'linux' || !existsSync(path)) return
  const lines = readFileSync(path,'utf8').split('\n')
  if (lines[0] !== '# Managed by Kickerboard install-systemd.sh'
      || !lines.includes('WorkingDirectory='+root.replaceAll('%','%%'))) return
  // Pi2help moves the listener without editing the original unit. Query the
  // backend directly because Nginx deliberately cannot forward /api/health.
  const dropIn = path+'.d/90-pi2help-port.conf'
  if (existsSync(dropIn) && readFileSync(dropIn,'utf8').trim() ===
      '# Managed by Pi2help move-kickerboard.sh\n[Service]\nEnvironment=PORT=3001') return '3001'
  return lines.find(line=>line.startsWith('Environment=PORT='))?.slice('Environment=PORT='.length)
}

function service(name,action='is-active') {
  try {
    return execFileSync('systemctl',[action,name],{encoding:'utf8',timeout:3000,stdio:['ignore','pipe','ignore']}).trim()
  } catch (e) {
    return e.stdout?.toString().trim() || 'unavailable'
  }
}

// A standalone CLI can also be downloaded without the app's TypeScript files.
// Only accept canonical origins from the local game's checked link response.
function destinations(links,origins,tls) {
  const first = origins[0]
  if (!links) return {auto:first,lan:first}
  const name = value => typeof value === 'string' &&
    /^http:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.home\.arpa$/.test(value) ? value : undefined
  const vpn = name(links.dns)
  const shared = !vpn || links.shared === vpn ? name(links.shared) : undefined
  const https = shared && links.https === shared.replace(/^http:/,'https:') ? links.https : undefined
  const ip = links.ip === 'http://10.77.0.1:18080' ? links.ip : undefined
  let lan = first
  if (!tls && typeof links.lan === 'string' && URL.canParse(links.lan)) {
    const url = new URL(links.lan)
    if (url.origin === links.lan && /^https?:$/.test(url.protocol) && url.port !== '0' &&
        !/^(?:localhost|127\.|0\.|10\.77\.0\.1$)/.test(url.hostname) &&
        (url.hostname === 'kickerboard.local' || origins.some(value=>new URL(value).hostname === url.hostname))) lan = url.origin
  }
  return {auto:tls ? first : shared || lan,shared,https,lan,vpn,ip}
}

function health(root,port,tls,host,external,links) {
  // Always connect directly to loopback, even for an external certificate.
  // Never send the admin key, follow redirects or use a web proxy here.
  const options = {hostname:'127.0.0.1',headers:{Host:'localhost'},port,agent:false,path:'/api/health'}
  if (links) options.headers['X-Kickerboard-Links'] = '1'
  if (tls) {
    options.servername = isIP(host) ? '' : host
    options.checkServerIdentity = (_,cert)=>checkServerIdentity(host,cert)
    options.ca = readFileSync(resolve(root,external || 'data/https/Kickerboard-CA.crt'))
    options.allowPartialTrustChain = true
  }
  return new Promise((accept,reject)=>{
    const req = (tls ? https : http)({...options,signal:AbortSignal.timeout(6000)},res=>{
      let text = ''
      res.setEncoding('utf8')
      res.on('data',chunk=>{
        text += chunk
        if (text.length > 65536) req.destroy(Error('Unexpected health response.'))
      })
      res.on('error',reject)
      res.on('end',()=>{
        let data
        try {data=JSON.parse(text)} catch {}
        if (res.statusCode !== 200 || data?.app !== 'kickerboard' || data.status !== 'ok' || data.database !== 'ok' ||
            !/^\d+\.\d+\.\d+$/.test(data.version) || !Number.isSafeInteger(data.uptimeSeconds) || !Array.isArray(data.origins))
          return reject(Error('Unexpected response. Check port '+port+' and Kickerboard version (v1.9.5+).'))
        const origins = data.origins.filter(value=>{
          if (typeof value !== 'string' || !URL.canParse(value)) return false
          const url = new URL(value)
          return url.origin === value && url.protocol === (tls ? 'https:' : 'http:') &&
            Number(url.port || (tls ? 443 : 80)) === port
        })
        accept({status:'ok',version:data.version,database:'ok',uptimeSeconds:data.uptimeSeconds,origins,
          ...(links && {destinations:destinations(data.links,origins,tls)})})
      })
    })
    req.on('error',reject)
    req.end()
  })
}

async function main() {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{
    dir:{type:'string'},port:{type:'string'},network:{type:'boolean'},json:{type:'boolean'},help:{type:'boolean',short:'h'}
  }})
  if (values.help || positionals[0]==='help') return console.log(usage)
  const command = positionals[0] ?? 'status'
  const destination = positionals[1] ?? 'auto'
  if (!['status','health','urls','admin-url'].includes(command) || positionals.length>(values.network ? 2 : 1) ||
      !['auto','shared','https','lan','vpn','ip'].includes(destination) ||
      (values.network && command!=='admin-url') || (values.json && command!=='health')) throw Error(usage)
  const root = installation(values.dir)
  const file = join(root,'.env')
  const env = existsSync(file) ? parseEnv(readFileSync(file,'utf8')) : {}
  const value = values.port ?? unitPort(root) ?? process.env.PORT ?? (env.PORT || '3000')
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value)>65535) throw Error('Invalid port.')
  const port = Number(value)
  const tls = env.HTTPS==='1' || !!env.HTTPS_HOST
  const host = env.HTTPS_CERT ? env.HTTPS_HOST?.toLowerCase() : 'localhost'
  if (!host || !host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
    throw Error('Check HTTPS_HOST.')
  const local = new URL((tls?'https://':'http://')+host+':'+port).origin
  if (command==='status') {
    console.log('Local URL: '+local)
    if (process.platform==='linux' && existsSync('/run/systemd/system')) {
      for (const name of ['kickerboard.service','kickerboard-mdns.service','avahi-daemon.service'])
        console.log(name+': '+service(name)+' ('+service(name,'is-enabled')+')')
    }
  }
  let info
  if (command!=='admin-url' || values.network) {
    try { info = await health(root,port,tls,host,env.HTTPS_CERT,command!=='health') }
    catch (e) {
      if (!values.json) throw Error('Health check failed on port '+port+' ('+(e.code || e.message)+').')
      console.log(JSON.stringify({status:'unavailable',port}))
      process.exitCode = 1
      return
    }
    if (values.json) return console.log(JSON.stringify(info))
    if (command==='status' || command==='health')
      console.log('Kickerboard v'+info.version+' OK · SQLite OK · uptime '+info.uptimeSeconds+'s')
    if (command==='health') return
    if (command!=='admin-url') {
      const urls = new Set([...Object.values(info.destinations),...info.origins].filter(Boolean))
      for (const url of urls) console.log(url)
      if (!urls.size) console.log('No network address available. Local only: '+local)
      return
    }
  }
  const origin = values.network ? info.destinations[destination] : local
  if (!origin && destination === 'shared') throw Error('Shared DNS unavailable. Check Pi2help 1.12+, LAN DNS and the Kickerboard route on Nginx port 80. Run kb urls.')
  if (!origin && destination === 'https') throw Error('Shared HTTPS unavailable. Check the Pi2help DNS name and its certificate. Run kb urls.')
  if (!origin && ['vpn','ip'].includes(destination)) throw Error('VPN address unavailable. Check WireGuard and VPN DNS in Pi2help.')
  if (!origin) throw Error('No network address. Set the main hostname or use admin-url without --network.')
  const key = readFileSync(join(root,'data','admin.key'),'utf8').trim()
  if (!/^[\w-]{32,100}$/.test(key)) throw Error('Invalid admin key.')
  console.log(origin+'/#admin/'+key)
}
main().catch(error=>{console.error('Kickerboard: '+error.message);process.exitCode=1})
