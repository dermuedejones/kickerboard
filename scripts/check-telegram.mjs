// This manual check must not consume updates, change webhook settings or post messages.
import http from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createTelegramApi, TelegramApiError } from '../src/telegramApi.ts'

try {
  if (typeof http.setGlobalProxyFromEnv === 'function') http.setGlobalProxyFromEnv()
  const key=process.env.BOT_KEY ?? (existsSync('.env') ? parseEnv(readFileSync('.env','utf8')).BOT_KEY : '')
  const identity=await createTelegramApi(key || '').probe()
  console.log('Telegram bestätigt @'+identity.username+'. Kein aktiver Webhook.')
} catch(error) {
  console.error(error instanceof TelegramApiError ? error.message : 'Die Telegram-Verbindung konnte nicht geprüft werden.')
  process.exitCode=1
}
