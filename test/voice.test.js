import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { WebSocket } from 'ws'
import hooks from 'twilio/lib/webhooks/webhooks.js'
import handler from '../worker.js'

const env = {
  OSLO_LIVE: '0',
  PUBLIC_ORIGIN: 'https://127.0.0.1',
  TWILIO_AUTH_TOKEN: randomBytes(24).toString('hex'),
  TWILIO_NUMBER: '+12025550123',
  TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32),
}
const fields = {
  To: env.TWILIO_NUMBER,
  AccountSid: env.TWILIO_ACCOUNT_SID,
  CallSid: 'CA' + '1'.repeat(32),
  Direction: 'inbound',
}
function sign(path, body = {}) {
  return hooks.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, env.PUBLIC_ORIGIN + path, body)
}
function phoneRequest(origin = env.PUBLIC_ORIGIN, body = fields, sig = sign('/voice', body)) {
  return new Request(origin + '/voice', {
    method: 'POST',
    body: new URLSearchParams(body),
    headers: { 'x-twilio-signature': sig },
  })
}
test('No phone credentials returns 503', async () =>
  assert.equal((await handler.fetch(phoneRequest(), {})).status, 503))
test('The phone line both stops speaking and receives speech or keypad interruptions', async () => {
  for (const OSLO_LIVE of ['0', '1']) {
    const res = await handler.fetch(phoneRequest(), { ...env, OSLO_LIVE })
    assert.equal(res.status, 200)
    const tag = (await res.text()).match(/<ConversationRelay\b[^>]*>/)?.[0]
    assert.match(tag, /\binterruptible="any"/)
    assert.match(tag, /\breportInputDuringAgentSpeech="any"/)
    assert.match(tag, /\bdtmfDetection="true"/)
  }
})
test('Reject wrong number, modified body, wrong host, missing and invalid signatures', async () => {
  for (const req of [
    phoneRequest(undefined, { ...fields, To: '+12025550100' }),
    phoneRequest(undefined, { ...fields, Other: 'x' }, sign('/voice', fields)),
    phoneRequest('https://wrong.example'),
    phoneRequest(undefined, fields, ''),
    phoneRequest(undefined, fields, 'invalid'),
  ]) {
    assert.equal((await handler.fetch(req, env)).status, 403)
  }
})
test(
  'Authenticated local worker session over HTTP and WebSocket',
  { timeout: 30000 },
  async (t) => {
    const { unstable_dev } = await import('wrangler')
    const app = await unstable_dev('worker.js', {
      config: 'wrangler.jsonc',
      port: 0,
      ip: '127.0.0.1',
      inspectorPort: 0,
      local: true,
      vars: env,
      persist: false,
      logLevel: 'error',
      experimental: { disableExperimentalWarning: true },
    })
    t.after(() => app.stop())
    const base = 'http://127.0.0.1:' + app.port
    const response = await fetch(phoneRequest(base))
    assert.equal(response.status, 200)
    const xml = await response.text()
    const path = '/relay/' + fields.CallSid + '/'
    assert.ok(xml.includes('wss://127.0.0.1' + path))
    assert.match(xml, /ConversationRelay.*dtmfDetection="true".*AI demo/)
    const fake = new WebSocket('ws://127.0.0.1:' + app.port + path)
    fake.on('error', () => {})
    const [, denial] = await once(fake, 'unexpected-response')
    assert.equal(denial.statusCode, 403)
    fake.terminate()
    const socket = new WebSocket('ws://127.0.0.1:' + app.port + path, {
      headers: { 'x-twilio-signature': sign(path) },
    })
    t.after(() => socket.terminate())
    await once(socket, 'open')
    const say = (data) => socket.send(JSON.stringify(data))
    const ask = async (data, re) => {
      const answer = once(socket, 'message')
      say(data)
      const reply = JSON.parse((await answer)[0].toString())
      assert.equal(reply.type, 'text')
      assert.equal(reply.last, true)
      assert.equal(reply.interruptible, true)
      assert.match(reply.token, re)
    }
    say({
      type: 'setup',
      accountSid: fields.AccountSid,
      to: fields.To,
      callSid: fields.CallSid,
      direction: 'inbound',
    })
    say({ type: 'prompt', voicePrompt: 'my gate', last: false })
    await ask(
      { type: 'prompt', voicePrompt: 'Has my departure time changed?', last: true },
      /35 minutes later/,
    )
    say({ type: 'interrupt' })
    await ask({ type: 'dtmf', digit: '2' }, /B 1 7/)
    say({ type: 'interrupt' })
    await ask({ type: 'prompt', voicePrompt: 'Read my ticket', last: true }, /B 1 2/)
    await ask({ type: 'prompt', voicePrompt: 'next report', last: true }, /10 minutes later/)
    await ask({ type: 'dtmf', digit: '2' }, /C 4/)
    await ask({ type: 'dtmf', digit: '3' }, /B 1 2/)
    const closed = once(socket, 'close')
    socket.close()
    await closed
  },
)

test('Trial rehearsal is opt-in, signed and limited to eight sample turns', async () => {
  const path = '/rehearsal/0/change/0'
  const send = (route, input, vars = { ...env, TRIAL_REHEARSAL: '1' }) => {
    const form = { ...fields, ...input }
    const req = new Request(env.PUBLIC_ORIGIN + route, {
      method: 'POST',
      headers: { 'x-twilio-signature': sign(route, form) },
      body: new URLSearchParams(form),
    })
    return handler.fetch(req, vars)
  }
  assert.equal((await send(path, {}, env)).status, 404)
  const first = await (await send(path, { SpeechResult: 'What gate?' })).text()
  assert.match(first, /Gather.*rehearsal\/0\/gate\/1.*B 1 7/)
  assert.doesNotMatch(first, /ConversationRelay|<Dial/)
  const second = await (await send('/rehearsal/0/gate/1', { Digits: '6' })).text()
  assert.match(second, /rehearsal\/1\/change\/2.*10 minutes later/)
  const final = await (await send('/rehearsal/1/change/7', { Digits: '9' })).text()
  assert.doesNotMatch(final, /Gather/)
  assert.match(final, /10 minutes later.*Hangup/)
})
