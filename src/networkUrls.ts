// Shared by the settings preview and the server. These names are used for
// links containing login credentials, so accept only a bare host.
export function httpHost(input?: string): string | undefined {
  if (input === undefined || input === '') return
  const host = input.trim().toLowerCase()
  if (!host && /^ *$/.test(input)) return
  const invalid = () => { throw new Error('Gib nur den Hostnamen ein, z. B. kickerboard.local, ohne Protokoll, Port oder Pfad.') }
  if (/[\p{Cc}\p{Cf}]/u.test(input) || host.length > 253 ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) invalid()
  // Exclude ambiguous numeric domains and alternate spellings of loopback.
  if (!URL.canParse('http://' + host) || new URL('http://' + host).hostname !== host) invalid()
  if (host === 'localhost' || host.endsWith('.localhost') || /^(?:127|0)\.\d+\.\d+\.\d+$/.test(host))
    throw new Error('Wähle einen im Netzwerk erreichbaren Hostnamen statt einer lokalen Adresse.')
  return host
}

export function webOrigin(protocol:'http'|'https', host:string, port:number) {
  return new URL(protocol + '://' + host + ':' + port).origin
}
