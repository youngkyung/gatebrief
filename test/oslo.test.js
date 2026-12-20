import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBoard, requestBoard, sourceURL } from '../lib/oslo.js'
import { Session } from '../public/session.js'
import {
  useBoard,
  choices,
  tripOf,
  reportRows,
  identity,
  loadBoard,
} from '../public/departures.js'
import { reconcile } from '../public/board.js'
import api from '../oslo-worker.js'

// Synthetic records. No raw board, passenger or ticket files in this suite.
const now = Date.parse('2027-01-20T21:00:00Z')
const last = '2027-01-20T20:58:22.911286Z'
const original = '2027-01-20T22:40:00Z'
const estimated = '2027-01-20T23:05:00Z'
const openBoard = (rows, updated = last) =>
  '<airport name="OSL"><flights lastUpdate="' + updated + '">' + rows + '</flights></airport>'
const flight = (status = '', f = 'ZZ214', g = 'B12', route = '') =>
  '<flight uniqueID="12"><flight_id>' +
  f +
  '</flight_id><arr_dep>D</arr_dep><airport>BGO</airport>' +
  route +
  '<schedule_time>' +
  original +
  '</schedule_time><gate>' +
  g +
  '</gate>' +
  status +
  '</flight>'
const revised = '<status code="E" time="' + estimated + '"/>'
const fresh = (rows) => useBoard(parseBoard(openBoard(rows), now), now)
const active = (b) => {
  const t = tripOf([...b.rows.values()][0])
  return new Session({ trip: t, read: () => reportRows(b, t), now: () => now })
}
test('A real-style feed timestamp is distinct from the estimate', async () => {
  const b = fresh(flight(revised)),
    s = active(b)
  const r = await s.answer('Is ZZ214 delayed?')
  assert.equal(r.board.delta, 25)
  assert.match(r.speech, /25 minutes later.*January 21, 12:05 AM, Oslo time/)
  assert.match((await s.answer('What is the gate?')).speech, /B 1 2/)
  assert.match((await s.answer('When was that updated?')).speech, /airport board.*9:58 PM/)
  assert.doesNotMatch((await s.answer('Read my ticket')).speech, /ticket|B 1 2/i)
})
test('Scheduled only is never equated to on time', async () => {
  const s = active(fresh(flight()))
  const r = await s.answer('When do we depart?')
  assert.equal(r.board.kind, 'posted')
  assert.match(r.speech, /no separate estimate/)
  assert.doesNotMatch(r.speech, /on time/)
  assert.match((await s.answer('what gate?')).speech, /B 1 2/)
})
test('A posted identical time is presented as a board observation', async () => {
  const s = active(fresh(flight(revised.replace(estimated, original))))
  assert.match((await s.answer('Is the flight on time?')).speech, /board still shows/)
})
test('A cancellation and departure cannot advertise a gate', async () => {
  for (const code of ['C', 'D']) {
    const s = active(fresh(flight('<status code="' + code + '"/>')))
    const a = await s.answer('gate')
    assert.match(a.speech, /cancelled|departed/)
    assert.equal(a.board.gate, null)
  }
})
test('Does not manufacture gates or conflate digits in an airline prefix', async () => {
  const s = active(fresh(flight(revised, 'D86429', 'unknown')))
  assert.match((await s.answer('what gate for D86429?')).speech, /No gate/)
  assert.equal((await s.answer('Is D86428 delayed?')).topic, 'unsupported')
  assert.equal((await s.answer('Is flight 6429 delayed?')).topic, 'change')
  assert.equal((await new Session().answer('Is my gate B12?')).topic, 'gate')
})
test('Malformed, missing and old boards fail closed', () => {
  for (const xml of [
    '',
    '<html>',
    '<!DOCTYPE airport>' + openBoard(flight()),
    openBoard(flight(), original),
    openBoard(flight(), '2027-01-20T20:45:00Z'),
    openBoard(flight()).replace('OSL', 'JFK'),
    openBoard(flight()).slice(0, -3),
  ]) {
    assert.throws(() => parseBoard(xml, now))
  }
})
test('Do not use a future, stale or out-of-order timestamp in the browser', () => {
  const a = parseBoard(openBoard(flight()), now)
  const old = useBoard(a, now)
  assert.throws(() => useBoard(a, now + 900000))
  assert.throws(() => useBoard(a, now - 100000))
  assert.throws(() =>
    useBoard(parseBoard(openBoard(flight(), '2027-01-20T20:52:00Z'), now), now, old),
  )
  assert.equal(choices(old, now + 900000).length, 0)
})
test('Conflicts and intermediate stops are excluded', () => {
  const b = fresh(
    flight(revised) +
      flight(revised, 'ZZ214', 'A2') +
      flight('', 'ZZ215', 'A2', '<via_airport>TRD</via_airport>') +
      flight('', 'ZZ216') +
      flight('', 'ZZ217').replace('>D<', '>A<'),
  )
  assert.deepEqual(
    [...b.rows.values()].map((row) => row.flight),
    ['ZZ216'],
  )
})
test('Only an actual future estimate yields a delay', () => {
  for (const status of [
    '<status code="N"/>',
    '<status code="E"/>',
    '<delayed>Y</delayed>',
    '<status code="Z"/>',
  ]) {
    const b = fresh(flight(status))
    assert.equal(choices(b, now).length, 0)
    const t = tripOf([...b.rows.values()][0])
    assert.equal(reconcile(t, reportRows(b, t), now).gate, null)
  }
})
test('Changed departures rank first, selection never drifts to another flight', () => {
  const b = fresh(flight('', 'ZZ201') + flight(revised) + flight('<status code="C"/>', 'ZZ209'))
  const trip = tripOf(choices(b, now)[0])
  assert.equal(trip.flight, 'ZZ214')
  assert.ok(identity(trip).includes('OSL/BGO'))
  assert.equal(reportRows(fresh(flight(revised, 'ZZ202')), trip).length, 0)
})
test('Remote outage is not replaced with training data', async () => {
  await assert.rejects(() =>
    loadBoard('https://example.test/', null, async () => new Response('', { status: 503 })),
  )
  await assert.rejects(() =>
    requestBoard(async () => new Response('unavailable', { status: 503 })),
  )
})
test('No caller data is sent, and no arbitrary URL or POST route is available', async () => {
  for (const q of ['/?from=JFK', '/departures?flight=XX', '/private']) {
    assert.equal((await api.fetch(new Request('https://board.example' + q))).status, 404)
  }
  assert.equal(
    (await api.fetch(new Request('https://board.example/departures', { method: 'POST' })))
      .status,
    404,
  )
  const r = await requestBoard(async (url, options) => {
    assert.equal(url, sourceURL)
    assert.equal(options.redirect, 'manual')
    assert.equal(options.body, undefined)
    return new Response(openBoard(flight(), new Date(Date.now() - 15000).toISOString()))
  })
  assert.equal(r.rows.length, 1)
})
test('Refuse redirects instead of following another host', async () => {
  let calls = 0
  await assert.rejects(
    () =>
      requestBoard(async (url, init) => {
        assert.equal(init.redirect, 'manual')
        calls++
        return Response.redirect('https://example.test/unexpected', 302)
      }),
    /Upstream HTTP 302/,
  )
  assert.equal(calls, 1)
})

import { OsloLine } from '../lib/oslo-line.js'
import { configuration } from '../lib/feed.js'
import { relay } from '../lib/relay.js'
const makeLine = (xml) =>
  new OsloLine(
    async () => fresh(xml),
    () => now,
  )
test('Opt-in phone greeting and incompatible provider settings', () => {
  const config = configuration({ OSLO_LIVE: '1' })
  assert.match(config.greeting, /Avinor/)
  assert.ok(config.session() instanceof OsloLine)
  assert.throws(() => configuration({ OSLO_LIVE: '1', BOARD_KEY: 'example' }))
})
test('Select the specified Oslo flight and separate the practice call', async () => {
  const line = makeLine(flight(revised) + flight('', 'ZZ238', 'C8'))
  assert.match(
    (await line.answer('Flight Z Z 2 3 8.')).speech,
    /Z Z 2 3 8.*no separate estimate/,
  )
  assert.match((await line.answer('2', true)).speech, /C 8/)
  assert.match((await line.answer('Is ZZ214 delayed?')).speech, /only check/)
  await line.answer('8', true)
  assert.match((await line.answer('1', true)).speech, /Z Z 2 1 4.*25 minutes later/)
  assert.match((await line.answer('*', true)).speech, /Fictional/)
  assert.match((await line.answer('1', true)).speech, /35 minutes later/)
  await line.answer('8', true)
  assert.match((await line.answer('ZZ214')).speech, /Flight data from Avinor/)
})
test('Never answer a different date or unknown flight by selecting a featured one', async () => {
  const line = makeLine(flight(revised) + flight().replace(original, '2027-01-21T04:40:00Z'))
  for (const ask of ['ZZ214', 'ZZ215', 'BA200']) {
    assert.match((await line.answer(ask)).speech, /cannot match/)
    assert.equal(line.chosen, null)
  }
  assert.match((await line.answer('what gate?')).speech, /flight code/)
  assert.equal(line.chosen, null)
})
test('Late phone results are suppressed after an interruption', async () => {
  let resolve
  const line = new OsloLine(
    () =>
      new Promise((done) => {
        resolve = done
      }),
    () => now,
  )
  const reply = line.answer('ZZ214')
  line.interrupt()
  resolve(fresh(flight(revised)))
  assert.equal(await reply, null)
  assert.equal(line.chosen, null)
})
test('Cache expiry, outage and recovery never substitute an unrelated departure', async () => {
  let at = now,
    calls = 0
  const line = new OsloLine(
    async () => {
      if (++calls === 1) return fresh(flight(revised))
      if (calls === 2) throw Error('no board')
      return useBoard(
        parseBoard(
          openBoard(flight('', 'ZZ888', 'C7'), new Date(at - 10000).toISOString()),
          at,
        ),
        at,
      )
    },
    () => at,
  )
  await line.answer('ZZ214')
  assert.match((await line.answer('gate')).speech, /B 1 2/)
  assert.equal(calls, 1)
  at += 181000
  assert.match((await line.answer('gate')).speech, /cannot check/)
  assert.match((await line.answer('gate')).speech, /cannot verify/)
  assert.equal(line.chosen.trip.flight, 'ZZ214')
})
test('ConversationRelay messages use the selected flight and current board', async () => {
  const replies = []
  const session = makeLine(flight(revised))
  const bridge = relay(
    (data) => replies.push(JSON.parse(data).token),
    () => {},
    { session, account: 'A', call: 'B', phone: 'C' },
  )
  const send = (data) => bridge.onMessage(JSON.stringify(data))
  await send({ type: 'setup', callSid: 'B', accountSid: 'A', to: 'C', direction: 'inbound' })
  await send({ type: 'prompt', voicePrompt: 'ZZ 214', last: true })
  await send({ type: 'dtmf', digit: '2' })
  await send({ type: 'prompt', voicePrompt: 'Can I arrive late?', last: true })
  assert.match(replies[0], /25 minutes later/)
  assert.match(replies[1], /B 1 2/)
  assert.match(replies[2], /boarding deadline/)
})
test('Spoken digit spacing preserves selected flight identity', async () => {
  const s = active(fresh(flight(revised, 'DY356')))
  assert.equal((await s.answer('What gate for D Y 3 5 6?')).topic, 'gate')
  assert.equal((await s.answer('What gate for D Y 3 5 7?')).topic, 'unsupported')
})
test('An expired estimate never implies actual departure or an active gate', () => {
  const b = fresh(flight(revised))
  const trip = tripOf([...b.rows.values()][0])
  const after = Date.parse(estimated) + 15000
  const rows = reportRows(b, trip).map((row) => ({
    ...row,
    reported: new Date(after - 2000).toISOString(),
  }))
  const result = reconcile(trip, rows, after)
  assert.equal(result.kind, 'invalid')
  assert.equal(result.gate, null)
})

import { gather, rehearsalPath } from '../lib/rehearsal.js'
const action = (xml) => new URL(xml.match(/action="([^"]+)"/)[1]).pathname
const turn = async (path, fields, load = async () => fresh(flight(revised))) => {
  const m = path.match(rehearsalPath)
  assert.ok(m)
  return gather(
    'https://example.test',
    m,
    fields,
    (s) => s,
    load,
    () => now,
  )
}
test('Trial uses only Gather/Say, pins the flight, then returns to fictional scenarios', async () => {
  const first = await turn('/rehearsal/oslo/change/0', { SpeechResult: 'Z Z 2 1 4' })
  assert.match(first, /Flight data from Avinor.*25 minutes later/)
  assert.doesNotMatch(first, /ConversationRelay|<Stream|<Dial|Z Z 2 1 4.*action=/)
  const second = await turn(action(first), { Digits: '2' })
  assert.match(second, /B 1 2/)
  const third = await turn(action(second), { Digits: '9' })
  assert.match(third, /B 1 2/)
  const sample = await turn(action(third), { Digits: '*' })
  assert.match(sample, /sample ticket/)
  assert.match(await turn(action(sample), { Digits: '8' }), /Avinor/)
})
test('Trial ignores another day, changed route, out-of-order updates and outages', async () => {
  const first = await turn('/rehearsal/oslo/change/0', { Digits: '1' })
  for (const load of [
    async () => fresh(flight(revised).replace('BGO', 'SVG')),
    async () => fresh(flight(revised).replace(original, '2027-01-21T00:40:00Z')),
    async () =>
      useBoard(parseBoard(openBoard(flight(revised), '2027-01-20T20:51:00Z'), now), now),
    async () => {
      throw Error('outage')
    },
  ]) {
    const xml = await turn(action(first), { Digits: '2' }, load)
    assert.match(xml, /cannot verify/)
    assert.doesNotMatch(xml, /B 1 2|B 1 7/)
  }
})
test('Trial URL contains no response text or caller-specific information', async () => {
  const uncertain = await turn('/rehearsal/oslo/change/0', {
    SpeechResult: 'I need to update my reservation',
  })
  assert.equal(action(uncertain), '/rehearsal/oslo/change/1')
  const first = await turn(action(uncertain), { Digits: '1' })
  const cancelled = await turn(action(first), { Digits: '2' }, async () =>
    useBoard(
      parseBoard(openBoard(flight('<status code="C"/>'), '2027-01-20T20:59:20Z'), now),
      now,
    ),
  )
  assert.match(cancelled, /cancelled/)
  assert.doesNotMatch(cancelled, /B 1 2/)
  assert.doesNotMatch(await turn('/rehearsal/oslo/change/7', { Digits: '1' }), /Gather/)
})
