// Only errors created here can be returned to a browser. Raw provider messages
// can contain parts of a key, a project identifier or a user's prompt.
export class ArtError extends Error {}

type ArtKind = 'tournament' | 'icon'

async function providerError(response: Response, kind: ArtKind) {
  const { status } = response
  const body = await response.json().catch(() => null)
  const error = body?.error
  const code = error?.code || error?.type
  const detail = typeof error?.message === 'string' ? error.message : ''
  if (status === 401 || code === 'invalid_api_key') return 'Der OpenAI-Schlüssel wurde abgelehnt. Prüfe den API-Schlüssel und das Projekt.'
  if (['billing_hard_limit_reached','insufficient_quota','billing_not_active'].includes(code) || /billing hard limit|exceeded your current quota/i.test(detail)) {
    return 'Das OpenAI-API-Guthaben fehlt oder das Ausgabenlimit ist erreicht. Prüfe die API-Abrechnung und das Projektbudget.'
  }
  if (/verif(?:y|ied|ication).{0,60}organi[sz]ation|organi[sz]ation.{0,60}verif/i.test(detail)) {
    return 'OpenAI verlangt eine verifizierte Organisation. Prüfe die Verifizierung in den Organisationseinstellungen der API.'
  }
  if (['content_policy_violation','moderation_blocked'].includes(code)) return 'OpenAI hat die Bildbeschreibung abgelehnt. Bitte formuliere sie um.'
  if (status === 404 || code === 'model_not_found' || error?.param === 'model') {
    return 'Das Bildmodell ist für die Bilderzeugung nicht verfügbar. Prüfe den Modellzugriff im OpenAI-Projekt und den Wert von OPENAI_IMAGE_MODEL. Standard ist gpt-image-2.'
  }
  if (status === 403) return 'OpenAI verweigert den Zugriff. Prüfe die Schreibberechtigung für Bilder und den Modellzugriff des API-Schlüssels.'
  if (status === 429) return 'OpenAI-Limit für Anfragen erreicht. Bitte warte vor dem nächsten Versuch.'
  if (status === 400) {
    const format = kind === 'icon' ? 'quadratische PNG-Bilder' : 'JPEG im Querformat'
    return `OpenAI hat die Anfrage abgelehnt. Prüfe die Bildbeschreibung und ob das Modell ${format} unterstützt.`
  }
  if (status >= 500) return 'Der OpenAI-Bilddienst ist vorübergehend nicht verfügbar. Bitte versuche es später erneut.'
  return 'OpenAI konnte dieses Bild nicht erzeugen. Prüfe die API-Einstellungen.'
}

// The key is used only for this request. Images are resized in the browser before storage.
export async function generateArt(prompt: string, key: string, request: typeof fetch = fetch, kind: ArtKind = 'tournament') {
  const format = kind === 'icon' ? 'png' : 'jpeg'
  try {
    const response = await request('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.OPENAI_IMAGE_MODEL?.trim() || 'gpt-image-2',
        prompt, n: 1, size: kind === 'icon' ? '1024x1024' : '1536x1024', quality: 'medium', output_format: format
      }),
      signal: AbortSignal.timeout(180000),
      redirect: 'error'
    })
    if (!response.ok) throw new ArtError(await providerError(response, kind))
    const b64 = (await response.json())?.data?.[0]?.b64_json
    if (typeof b64 !== 'string' || !/^[a-zA-Z0-9+/]+=*$/.test(b64)) throw new ArtError('Keine gültigen Bilddaten empfangen.')
    return `data:image/${format};base64,${b64}`
  } catch (e) {
    if (e instanceof ArtError) throw e
    if (e instanceof SyntaxError) throw new ArtError('Die Antwort des Bilddienstes enthält keine gültigen Bilddaten.')
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
      throw new ArtError('Die Bildanfrage hat das Zeitlimit erreicht. Prüfe vor einem neuen Versuch den API-Verbrauch.')
    }
    throw new ArtError('Der Server erreicht api.openai.com nicht. Prüfe Internetverbindung, HTTPS-Proxy und Zertifikate auf dem Server-PC.')
  }
}
