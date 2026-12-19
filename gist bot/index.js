// WhatsApp connection. Reads one group and replies only to the owner in private chat.
import fs from 'node:fs'
import path from 'node:path'
import pino from 'pino'
import { GoogleGenAI } from '@google/genai'
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  extractMessageContent,
  jidNormalizedUser,
  useMultiFileAuthState
} from 'baileys'
import * as store from './brief.js'

const { BOT_NUMBER, OWNER_NUMBER, GROUP_NAME, GEMINI_API_KEY } = process.env
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash'
for (const [k, v] of Object.entries({ BOT_NUMBER, OWNER_NUMBER, GROUP_NAME, GEMINI_API_KEY }))
  if (!v) { console.error(`Missing ${k} in .env`); process.exit(1) }

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY })
const owner = OWNER_NUMBER.replace(/\D/g, '') + '@s.whatsapp.net'
const logger = pino({ level: 'warn' })
const started = Date.now()

store.init()

// Remember when the bot was last connected, so it can admit to gaps.
const BEAT = path.join(store.DATA, 'heartbeat')
let online = false
let firstOpen = true
let lastSeen = fs.existsSync(BEAT) ? Number(fs.readFileSync(BEAT, 'utf8')) : 0
const beat = () => { lastSeen = Date.now(); fs.writeFileSync(BEAT, String(lastSeen)) }
setInterval(() => { if (online) beat() }, 60_000)
setInterval(() => store.prune(), 6 * 3_600_000)

const simplify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
let groupId = null

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth')
  const sock = makeWASocket({
    auth: state,
    logger,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false
  })
  sock.ev.on('creds.update', saveCreds)

  let asked = false
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && !state.creds.registered && !asked) {
      asked = true
      try {
        const code = await sock.requestPairingCode(BOT_NUMBER.replace(/\D/g, ''))
        console.log(`\nPAIRING CODE: ${code}\nOn the bot's WhatsApp: Linked devices > Link a device > Link with phone number instead.\n`)
      } catch (e) {
        console.error('Could not get a pairing code. Wait a few hours before retrying.', e.message)
      }
    }
    if (connection === 'open') {
      online = true
      if (lastSeen && Date.now() - lastSeen > 5 * 60_000) store.addGap(lastSeen, Date.now(), firstOpen ? 'restart' : 'reconnect')
      firstOpen = false
      beat()
      const groups = Object.values(await sock.groupFetchAllParticipating())
      const match = groups.filter(g => simplify(g.subject).includes(simplify(GROUP_NAME)))
      groupId = match.length === 1 ? match[0].id : null
      console.log(groupId
        ? `Connected. Watching: ${match[0].subject}`
        : `Connected, but GROUP_NAME matched ${match.length} groups. Groups I am in: ${groups.map(g => g.subject).join(' | ')}`)
    }
    if (connection === 'close') {
      online = false
      const code = lastDisconnect?.error?.output?.statusCode
      if (code === DisconnectReason.loggedOut || code === DisconnectReason.connectionReplaced) {
        console.error('Logged out or replaced. Delete the auth folder and pair again.')
        process.exit(1)
      }
      setTimeout(() => start().catch(fatal), 5000)
    }
  })

  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const m of messages) {
      try { await handle(sock, m) } catch (e) { console.error('Message failed:', e.message) }
    }
  })
}

async function handle(sock, m) {
  const jid = m.key.remoteJid
  if (!jid || m.key.fromMe || !m.message) return
  const content = extractMessageContent(m.message)
  if (!content) return
  const text = content.conversation || content.extendedTextMessage?.text ||
    content.imageMessage?.caption || content.videoMessage?.caption || content.documentMessage?.caption || ''
  const time = Number(m.messageTimestamp) * 1000

  if (jid === groupId) return capture(sock, m, content, text, time)

  const from = [jid, m.key.remoteJidAlt].filter(Boolean).map(jidNormalizedUser)
  if (from.includes(owner) && text && time > started - 60_000) await reply(sock, jid, text.trim())
}

async function capture(sock, m, content, text, time) {
  const id = m.key.id
  if (store.has(id)) return
  const doc = content.documentMessage
  const kind = content.imageMessage ? 'image'
    : content.videoMessage ? 'video'
    : content.audioMessage ? 'voice note'
    : doc ? `document: ${doc.fileName || 'unnamed'}` : ''
  if (!text && !kind) return

  let file
  const mime = content.imageMessage?.mimetype || (doc?.mimetype === 'application/pdf' ? doc.mimetype : null)
  const size = Number((content.imageMessage || doc)?.fileLength || 0)
  if (mime && size < 5 * 1024 * 1024) {
    try {
      const buffer = await downloadMediaMessage(m, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage })
      file = { mime, buffer }
    } catch (e) {
      console.error('Download failed:', e.message)
    }
  }
  const number = (m.key.participantAlt || m.key.participant || '').split('@')[0].split(':')[0]
  const sender = m.pushName ? `${m.pushName} (${number})` : number
  store.save({ id, time, sender, text, kind }, file)
}

async function reply(sock, jid, text) {
  const cmd = text.toLowerCase()
  const send = body => sock.sendMessage(jid, { text: body })
  if (cmd === 'help') return send('Send *brief* for the last 24 hours, *week* for 7 days, *status* to check me, *stats* for what I captured, or just ask a question.')
  if (cmd === 'stats') return send(store.stats())
  if (cmd === 'status') return send(groupId ? `Running. Watching ${GROUP_NAME}.` : `Running, but I cannot find the group "${GROUP_NAME}".`)

  const [question, days] =
    cmd === 'brief' ? ['Give me the morning brief.', 1]
    : cmd === 'week' ? ['Give me the important items from this week.', 7]
    : [text, 7]
  await send('Reading…')
  try {
    await send(await store.answer(ai, MODEL, question, { days }))
  } catch (e) {
    console.error('AI request failed:', e.message)
    await send(`I could not reach the AI: ${String(e.message).slice(0, 200)}`)
  }
}

const fatal = e => { console.error(e); process.exit(1) }
start().catch(fatal)
