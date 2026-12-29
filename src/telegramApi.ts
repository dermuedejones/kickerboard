export type TelegramBot = { id: number, username: string }
export type TelegramButton = { text: string, callback_data: string }
export type TelegramUser = { id: number, is_bot?: boolean, first_name?: string, username?: string }
export type TelegramChat = { id: number, type: string, title?: string }
export type TelegramMessage = {
  message_id: number, date: number, chat: TelegramChat,
  from?: TelegramUser, sender_chat?: unknown, text?: string,
}
export type TelegramUpdate = {
  update_id: number
  message?: TelegramMessage
  callback_query?: { id: string, from: TelegramUser, data?: string, message?: TelegramMessage }
  my_chat_member?: {
    date: number, chat: TelegramChat, from: TelegramUser,
    new_chat_member: { status: string }, old_chat_member?: { status: string },
  }
}

type Method = 'getMe' | 'getWebhookInfo' | 'getChatMember' | 'sendMessage' | 'answerCallbackQuery' | 'getUpdates'
const longPollSeconds = 25
const invalidReply = 'Telegram hat eine ungültige Antwort gesendet.'

// Neither fetch errors nor Telegram descriptions are safe for logs or the UI.
// In particular, the Bot API includes the credential in the request path.
export class TelegramApiError extends Error {
  code: number
  retryAfter: number
  constructor(message: string, code = 0, retryAfter = 0) {
    super(message)
    this.code = code
    this.retryAfter = retryAfter
  }
}

function failure(code: number, retryAfter: unknown) {
  switch (code) {
    case 401: case 404:
      return new TelegramApiError('Telegram hat den Bot-Schlüssel abgelehnt. Bitte prüfe die Serverkonfiguration.', code, 60)
    case 403:
      return new TelegramApiError('Der Bot hat keinen Zugriff auf diesen Chat.', code)
    case 409:
      return new TelegramApiError('Der Bot wird bereits von einer anderen Anwendung oder einem Webhook verwendet.', code, 30)
    case 429: {
      const delay = typeof retryAfter === 'number' && Number.isSafeInteger(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter, 86400) : 10
      return new TelegramApiError('Zu viele Anfragen an Telegram. Kickerboard wartet auf die Freigabe.', code, delay)
    }
    default:
      return new TelegramApiError('Telegram konnte die Anfrage nicht verarbeiten.', code)
  }
}

function pause(ms: number, signal: AbortSignal) {
  if (signal.aborted || ms <= 0) return
  return new Promise<void>(resolve => {
    const timer = setTimeout(finish, ms)
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    signal.addEventListener('abort', finish, { once: true })
  })
}

export function createTelegramApi(token: string, request: typeof fetch = fetch) {
  // Keep the square brackets of managed secret placeholders intact so the
  // proxy can replace them for api.telegram.org. Never accept path delimiters.
  const key = token.trim()
  let limitedUntil = 0

  async function call(method: Method, body: object, signal?: AbortSignal) {
    if (!key) throw new TelegramApiError('Der Bot-Schlüssel fehlt in der Serverkonfiguration.')
    if (!/^[\w:.\[\]-]+$/.test(key)) throw new TelegramApiError('Ungültiges Format des Bot-Schlüssels.')
    if (signal?.aborted) throw new TelegramApiError('Telegram-Anfrage abgebrochen.')
    if (limitedUntil > Date.now()) throw failure(429, Math.ceil((limitedUntil - Date.now()) / 1000))
    const timeout = AbortSignal.timeout(method === 'getUpdates' ? (longPollSeconds + 10) * 1000 : 10000)
    let response: Response
    let data
    try {
      response = await request('https://api.telegram.org/bot' + key + '/' + method, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), redirect: 'error', credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      data = await response.json().catch(() => null)
    } catch {
      if (signal?.aborted) throw new TelegramApiError('Telegram-Anfrage abgebrochen.')
      throw new TelegramApiError(timeout.aborted
        ? 'Telegram hat nicht rechtzeitig geantwortet.' : 'Der Server erreicht Telegram nicht.')
    }
    if (!response.ok || data?.ok === false) {
      const code = response.ok && Number.isInteger(data?.error_code) ? data.error_code : response.status
      const seconds = data?.parameters?.retry_after ?? Number(response.headers.get('retry-after'))
      const error = failure(code, seconds)
      if (code === 429) limitedUntil = Math.max(limitedUntil, Date.now() + error.retryAfter * 1000)
      throw error
    }
    if (data?.ok !== true || data.result == null) throw new TelegramApiError(invalidReply)
    return data.result
  }

  async function probe(signal?: AbortSignal): Promise<TelegramBot> {
    const bot = await call('getMe', {}, signal)
    if (!Number.isSafeInteger(bot.id) || bot.id <= 0 || bot.is_bot === false ||
        typeof bot.username !== 'string' || !/^[a-zA-Z0-9_]{1,64}$/.test(bot.username)) {
      throw new TelegramApiError(invalidReply)
    }
    const hook = await call('getWebhookInfo', {}, signal)
    if (typeof hook.url !== 'string') throw new TelegramApiError(invalidReply)
    if (hook.url) throw new TelegramApiError('Für diesen Bot ist bereits ein Webhook aktiv. Verwende einen eigenen Bot für Kickerboard.', 409)
    return { id: bot.id, username: bot.username }
  }

  async function send(chat: number, text: string, buttons?: TelegramButton[][], signal?: AbortSignal) {
    await call('sendMessage', {
      chat_id: chat, text: text.length <= 4096 ? text : text.slice(0, 4095).replace(/[\uD800-\uDBFF]$/, '') + '…',
      link_preview_options: { is_disabled: true },
      ...(buttons?.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
    }, signal)
  }

  async function answer(id: string, signal?: AbortSignal) {
    await call('answerCallbackQuery', { callback_query_id: id }, signal)
  }

  async function isGroupAdmin(chat: number, user: number, signal?: AbortSignal): Promise<boolean> {
    const member = await call('getChatMember', { chat_id: chat, user_id: user }, signal)
    return member.user?.id === user
      && (member.status === 'creator' || member.status === 'administrator')
  }

  async function poll(startOffset: number, handle: (update: TelegramUpdate) => Promise<void>,
    saveOffset: (next: number) => void, status: (error: string) => void, signal: AbortSignal) {
    let offset = startOffset
    let backoff = 1000
    while (!signal.aborted) {
      try {
        const started = Date.now()
        const previous = offset
        const updates = await call('getUpdates', {
          offset, timeout: longPollSeconds, limit: 25,
          allowed_updates: ['message', 'callback_query', 'my_chat_member'],
        }, signal)
        if (signal.aborted) return
        if (!Array.isArray(updates)) throw new TelegramApiError(invalidReply)
        status('')
        for (const update of updates) {
          if (signal.aborted) return
          const id = update?.update_id
          if (!Number.isSafeInteger(id) || id < 0 || id >= Number.MAX_SAFE_INTEGER) throw new TelegramApiError(invalidReply)
          if (id < offset) continue
          // A command may have changed a match before the Telegram reply fails.
          // Save the cursor first so a restart never replays that mutation.
          saveOffset(id + 1)
          offset = id + 1
          await handle(update)
        }
        backoff = 1000
        if (offset === previous) await pause(500 - (Date.now() - started), signal)
      } catch (error) {
        if (signal.aborted) return
        const issue = error instanceof TelegramApiError ? error : new TelegramApiError('Telegram-Nachricht konnte nicht verarbeitet werden.')
        status(issue.message)
        await pause(Math.max(backoff, issue.retryAfter * 1000), signal)
        backoff = Math.min(60000, backoff * 2)
      }
    }
  }

  return { probe, send, answer, isGroupAdmin, poll }
}
