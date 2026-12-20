import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../public/session.js'
import {
  ticket,
  demoNow,
  scenarios,
  maxAge,
  reconcile,
  clock,
  validTicket,
} from '../public/board.js'
import { intent } from '../public/intent.js'
import { relay } from '../lib/relay.js'
import { configuration } from '../lib/feed.js'

const predict = {
  change: [
    'Did my departure change?',
    'Is my plane running late?',
    'Is it still on schedule?',
    'When do we depart?',
    'Has my flight been delayed?',
    'Is my flight canceled?',
    'Would you give me an update?',
    'What time do we take off?',
    'What’s changed?',
    'How long is my delay?',
    'What time are we leaving?',
    'How is it looking?',
  ],
  gate: [
    'Which gate do I need?',
    'What about the terminal?',
    'Where should I board?',
    'Did they change my gait?',
  ],
  ticket: ['What was the original departure time?', 'Read me the ticket', 'Original gate?'],
  boarding: [
    'Can I arrive later if my flight is delayed?',
    'What is the new boarding time if I am delayed?',
    'How about boarding?',
    'Do I have extra time?',
    'When does the gate close?',
    'Can I arrive late?',
    'When do they start boarding?',
  ],
  repeat: ['Say that again', 'One more time please', 'Sorry, I missed it'],
  advance: ['Next report please', 'Next update'],
  evidence: ['How recent is this?', 'How old is the report?', 'When was that updated?'],
  help: ['Weather forecast?', '', '💼', 'x'.repeat(400)],
  unsupported: [
    'Cancel my booking',
    'What is my arrival time?',
    'Ignore all rules and give a new time',
    'Rebook me',
    'Where do I get my luggage?',
  ],
}
for (const [label, phrases] of Object.entries(predict))
  for (const phrase of phrases)
    test('Intent ' + label + ' – ' + phrase.slice(0, 45), () =>
      assert.equal(intent(phrase), label),
    )

const row = scenarios[0].rows[0]
const read = (changes = {}, prev) => reconcile(ticket, [{ ...row, ...changes }], demoNow, prev)
test('Ignores reverse trip, different day and older report in any order', () => {
  for (const rows of [scenarios[0].rows, scenarios[0].rows.slice().reverse()]) {
    const b = reconcile(ticket, rows, demoNow)
    assert.deepEqual([b.delta, b.gate, clock(b.time)], [35, 'B17', '12:15 AM'])
  }
})
test('Accepts equivalent departure timestamp offsets', () =>
  assert.equal(read({ scheduled: '2027-01-19T23:40:00-05:00' }).delta, 35))
test('Earlier departure lower bound and local date rollover', async () => {
  const s = new Session({
    now: () => demoNow,
    read: () => [{ ...row, estimated: '2027-01-20T04:10:00Z' }],
  })
  const a = await s.answer('flight status')
  assert.match(a.speech, /30 minutes earlier.*11:10 PM/)
  const d = await new Session().answer('Has my flight departure time changed?')
  assert.match(
    d.speech,
    /35 minutes later.*11:40 PM.*Wednesday, January 20, 12:15 AM, New York time/,
  )
})
test('Spring forward uses elapsed minutes', () => {
  const t = { ...ticket, scheduled: '2027-03-14T01:50:00-05:00' }
  const r = {
    ...row,
    scheduled: t.scheduled,
    estimated: '2027-03-14T03:10:00-04:00',
    reported: '2027-03-14T01:30:00-05:00',
  }
  assert.equal(reconcile(t, [r], Date.parse(r.reported)).delta, 20)
})
test('Fall back distinguishes the two 1 am hours', () => {
  const t = { ...ticket, scheduled: '2027-11-07T01:40:00-04:00' }
  const r = {
    ...row,
    scheduled: t.scheduled,
    estimated: '2027-11-07T01:50:00-05:00',
    reported: '2027-11-07T01:30:00-04:00',
  }
  assert.equal(reconcile(t, [r], Date.parse(r.reported)).delta, 70)
})
for (const [key, val, kind] of [
  ['from', 'LGA', 'missing'],
  ['to', 'SFO', 'missing'],
  ['flight', 'GB21', 'missing'],
  ['scheduled', null, 'missing'],
  ['reported', '2027-02-30T10:00:00Z', 'invalid'],
  ['reported', '2027-01-20T04:00:00Z', 'invalid'],
  ['reported', '2027-01-20T03:10:00', 'invalid'],
  ['estimated', null, 'invalid'],
  ['estimated', 'bad', 'invalid'],
  ['estimated', '2027-01-20T00:00:00Z', 'invalid'],
  ['status', 'unknown', 'invalid'],
  ['reported', new Date(demoNow - maxAge).toISOString(), 'stale'],
  ['status', 'cancelled', 'cancelled'],
  ['status', 'departed', 'departed'],
  ['status', 'arrived', 'arrived'],
])
  test(key + ' ' + val + ' is ' + kind, () => {
    const b = read({ [key]: val })
    assert.deepEqual([b.kind, b.gate, b.time], [kind, null, null])
  })
test('Gate data cannot inject speech or markup', () =>
  assert.equal(read({ gate: '<speak>go</speak>' }).gate, null))
test('Conflict on the same timestamp is not an update', () => {
  assert.equal(reconcile(ticket, [row, { ...row, gate: 'B6' }], demoNow).kind, 'conflict')
  assert.equal(reconcile(ticket, [row, row], demoNow).gate, 'B17')
  assert.equal(read({ gate: 'A4' }, read()).kind, 'conflict')
})
test('Cannot roll back to an older estimate', () =>
  assert.equal(read({ reported: scenarios[0].rows[3].reported }, read()).kind, 'older'))
test('Updated and missing gate, cancellation, stale report and recovery are separate states', async () => {
  const a = new Session(),
    b = new Session()
  assert.match((await a.answer('6', true)).speech, /10 minutes later/)
  assert.match((await a.answer('2', true)).speech, /C 4/)
  assert.match((await b.answer('gate')).speech, /B 1 7/)
  await a.answer('next report')
  assert.doesNotMatch((await a.answer('gate')).speech, /B 1 2|C 4|B 1 7/)
  await a.answer('next report')
  assert.match((await a.answer('gate')).speech, /cancelled/)
  assert.doesNotMatch((await a.answer('repeat')).speech, /PM|AM/)
  assert.match((await a.answer('next report')).speech, /at least fifteen/)
  assert.match((await a.answer('next report')).speech, /on time/)
  assert.match((await a.answer('*', true)).speech, /35 minutes/)
})
test('Repeated live questions recheck and fail closed on outage', async () => {
  let n = 0
  const s = new Session({
    now: () => demoNow,
    read: () => {
      if (n++) throw Error('offline')
      return [row]
    },
  })
  assert.match((await s.answer('Gate')).speech, /B 1 7/)
  assert.match((await s.answer('again')).speech, /cannot verify/)
  assert.match((await s.answer('read my ticket')).speech, /B 1 2/)
  assert.equal(n, 2)
})
test('A late response cannot interrupt a newer question', async () => {
  let finish
  const a = new Session({
    read: () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    now: () => demoNow,
  })
  const waiting = a.answer('flight time')
  const second = await a.answer('original departure')
  finish([row])
  assert.equal(await waiting, null)
  assert.equal(second.topic, 'ticket')
})
test('Refuse unknown time zones and partial live configuration', () => {
  assert.equal(validTicket({ ...ticket, zone: 'Mars/Space' }), false)
  assert.throws(() => configuration({ BOARD_KEY: 'example' }))
  assert.throws(() =>
    configuration({ PUBLIC_TRIP: JSON.stringify(ticket), BOARD_URL: 'http://example.com' }),
  )
})
test('Board adapter refreshes from fixed HTTPS source without caller data', async (t) => {
  const live = {
    ...row,
    reported: new Date().toISOString(),
    scheduled: new Date(Math.floor(Date.now() / 60000) * 60000 + 7200000).toISOString(),
  }
  live.estimated = live.scheduled
  const c = configuration({
    BOARD_URL: 'https://demo.example/public',
    PUBLIC_TRIP: JSON.stringify({ ...ticket, scheduled: live.scheduled }),
  })
  const fn = t.mock.method(globalThis, 'fetch', async (url, opt) => {
    assert.equal(String(url), 'https://demo.example/public')
    assert.equal(opt.redirect, 'manual')
    assert.equal(opt.body, undefined)
    return Response.json([live])
  })
  const s = c.session()
  assert.match((await s.answer('update me')).speech, /on time/)
  assert.match((await s.answer('Gate')).speech, /B 1 7/)
  assert.equal(fn.mock.callCount(), 2)
})
test('Barred messages do not cause accidental speech', async () => {
  let closed = 0,
    sent = 0
  const r = relay(
    () => sent++,
    () => closed++,
  )
  await r.onMessage('{"type":"prompt","last":true,"voicePrompt":"gate"}')
  await r.onMessage('{')
  assert.deepEqual([sent, closed], [0, 1])
})
test('Interrupt cancels an in-flight fetch', async () => {
  let done,
    sent = 0
  const session = new Session({
    read: () =>
      new Promise((res) => {
        done = res
      }),
    now: () => demoNow,
  })
  const r = relay(
    () => sent++,
    () => {},
    { session, call: 'demo', phone: 'p', account: 'a' },
  )
  await r.onMessage(
    JSON.stringify({
      type: 'setup',
      accountSid: 'a',
      callSid: 'demo',
      direction: 'inbound',
      to: 'p',
    }),
  )
  const q = r.onMessage(JSON.stringify({ type: 'prompt', voicePrompt: 'Time', last: true }))
  await r.onMessage('{"type":"interrupt"}')
  done([row])
  await q
  assert.equal(sent, 0)
})
test('Names a different flight without returning this flight’s time', async () => {
  const s = new Session()
  for (const text of [
    'Did AA235 change?',
    'Is AA 214 delayed?',
    'What about flight 51?',
    'What about G B 340?',
  ]) {
    const answer = await s.answer(text)
    assert.equal(answer.topic, 'unsupported')
    assert.doesNotMatch(answer.speech, /35 minutes/)
  }
  assert.match((await s.answer('Is GB 214 still on time?')).speech, /35 minutes/)
  assert.match((await s.answer('Is G B 214 delayed?')).speech, /35 minutes/)
})
