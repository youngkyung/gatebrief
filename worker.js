import webhook from 'twilio/lib/webhooks/webhooks.js'
import { configuration } from './lib/feed.js'
import { gather, rehearsalPath } from './lib/rehearsal.js'
import { relay } from './lib/relay.js'

const callPattern = /^CA[0-9a-fA-F]{32}$/
function response(status, text = '', type = 'text/plain') {
  return new Response(text, {
    status,
    headers: { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store' },
  })
}
function signed(req, env, path, fields, upgrade = false) {
  const sig = req.headers.get('x-twilio-signature')
  if (!sig || sig.length > 120 || req.headers.has('x-twilio-webhooks-signature-settings'))
    return false
  const url = env.PUBLIC_ORIGIN + path
  const urls = upgrade ? [url, url.replace('https:', 'wss:')] : [url]
  return urls.some((candidate) =>
    webhook.validateRequest(env.TWILIO_AUTH_TOKEN, sig, candidate, fields),
  )
}
const escapeXml = (s) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export default {
  async fetch(req, env) {
    const url = new URL(req.url),
      path = url.pathname
    if (path === '/health') return response(200, 'GateBrief web service available')
    const match = path.match(/^\/relay\/(CA[0-9a-fA-F]{32})\/$/)
    const rehearsal = env.TRIAL_REHEARSAL === '1' && path.match(rehearsalPath)
    if (path !== '/voice' && !match && !rehearsal) return response(404)
    if (
      !env.TWILIO_AUTH_TOKEN ||
      !env.TWILIO_ACCOUNT_SID ||
      !env.TWILIO_NUMBER ||
      !/^https:\/\/[a-z0-9.-]+$/.test(env.PUBLIC_ORIGIN)
    )
      return response(503, 'Voice channel not configured')
    if (url.search || url.hostname !== new URL(env.PUBLIC_ORIGIN).hostname) return response(403)
    let config
    try {
      config = configuration(env)
    } catch {
      return response(503, 'Board settings unavailable')
    }
    const account = env.TWILIO_ACCOUNT_SID,
      phone = env.TWILIO_NUMBER
    if (!match) {
      if (req.method !== 'POST') return response(405)
      if (!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
        return response(415)
      if (Number(req.headers.get('content-length')) > 16384) return response(413)
      const body = await req.text()
      if (body.length > 16384) return response(413)
      const params = new URLSearchParams(body)
      const fields = Object.fromEntries(params)
      if (
        Object.keys(fields).length !== params.size ||
        !signed(req, env, path, fields) ||
        fields.AccountSid !== account ||
        fields.To !== phone ||
        !callPattern.test(fields.CallSid) ||
        fields.Direction !== 'inbound'
      )
        return response(403)
      if (rehearsal) {
        const xml = await gather(env.PUBLIC_ORIGIN, rehearsal, fields, escapeXml)
        return response(200, xml, 'text/xml')
      }
      const socket =
        env.PUBLIC_ORIGIN.replace('https:', 'wss:') + '/relay/' + fields.CallSid + '/'
      const xml =
        '<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay url="' +
        socket +
        '" language="en-US" dtmfDetection="true" interruptible="any"' +
        ' reportInputDuringAgentSpeech="any" welcomeGreeting="' +
        escapeXml(config.greeting) +
        '"/></Connect><Hangup/></Response>'
      return response(200, xml, 'text/xml')
    }
    if (req.method !== 'GET' || req.headers.get('upgrade')?.toLowerCase() !== 'websocket')
      return response(426)
    if (!signed(req, env, path, {}, true)) return response(403)
    const [client, server] = Object.values(new WebSocketPair())
    server.accept()
    let timer
    const reset = (ms) => {
      clearTimeout(timer)
      timer = setTimeout(() => bridge.finish(), ms)
    }
    const bridge = relay(
      (data) => server.send(data),
      () => {
        clearTimeout(timer)
        if (server.readyState === 1) server.close(1000, 'Session ended')
      },
      { session: config.session(), account, phone, call: match[1] },
    )
    reset(15000)
    server.addEventListener('message', (event) => {
      reset(90000)
      bridge.onMessage(event.data).catch(bridge.finish)
    })
    server.addEventListener('error', bridge.finish)
    server.addEventListener('close', bridge.finish)
    return new Response(null, { status: 101, webSocket: client })
  },
}
