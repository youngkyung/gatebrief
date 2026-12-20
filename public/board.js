export const ticket = Object.freeze({
  flight: 'GB214',
  from: 'JFK',
  to: 'LAX',
  zone: 'America/New_York',
  scheduled: '2027-01-20T04:40:00Z',
  gate: 'B12',
  terminal: '4',
})
export const demoNow = Date.parse('2027-01-20T03:10:00Z')
const row = (ago, minutes, gate, more = {}) => ({
  flight: ticket.flight,
  from: ticket.from,
  to: ticket.to,
  scheduled: ticket.scheduled,
  reported: new Date(demoNow - ago * 60000).toISOString(),
  estimated: new Date(Date.parse(ticket.scheduled) + minutes * 60000).toISOString(),
  status: 'scheduled',
  gate,
  terminal: ticket.terminal,
  ...more,
})
const initial = [
  row(2, 35, 'B17'),
  row(1, 95, 'A4', { scheduled: '2027-01-21T04:40:00Z' }),
  row(0, 0, 'F2', { from: 'LAX', to: 'JFK' }),
  row(9, 15, 'B14'),
]
export const scenarios = [
  { name: 'Overnight delay', rows: initial },
  { name: 'Shorter delay', rows: [row(1, 10, 'C4'), ...initial] },
  { name: 'Gate pending', rows: [row(1, 10, null), ...initial] },
  {
    name: 'Cancelled',
    rows: [row(0, 0, null, { status: 'cancelled', estimated: null }), ...initial],
  },
  { name: 'Old report', rows: [row(22, 60, 'A5')] },
  { name: 'On time', rows: [row(1, 0, 'B12')] },
]
export const maxAge = 15 * 60000
const minute = 60000
const stamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/
function epoch(iso) {
  if (typeof iso !== 'string' || !stamp.test(iso)) return NaN
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z')
  if (
    !Number.isFinite(+d) ||
    d.toISOString().slice(0, 10) !== iso.slice(0, 10) ||
    iso.slice(11, 13) > '23'
  )
    return NaN
  return Date.parse(iso)
}
const code = (x) => (typeof x === 'string' && /^[A-Z0-9]{1,5}$/.test(x) ? x : null)
const statuses = ['posted', 'scheduled', 'delayed', 'cancelled', 'departed', 'arrived']
export function validTicket(t) {
  if (!t || !Number.isFinite(epoch(t.scheduled)) || epoch(t.scheduled) % minute !== 0)
    return false
  if (
    ![t.from, t.to].every((s) => typeof s === 'string' && /^[A-Z]{3}$/.test(s)) ||
    t.from === t.to
  )
    return false
  if (
    typeof t.flight !== 'string' ||
    !/^[A-Z0-9]{2,3}\d{1,4}$/.test(t.flight) ||
    typeof t.zone !== 'string'
  )
    return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: t.zone })
    return true
  } catch {
    return false
  }
}
const unavailable = (reason) => ({ kind: reason, gate: null, terminal: null, time: null })
export function reconcile(t, rows, now, previous = null) {
  if (!validTicket(t) || !Number.isFinite(now) || !Array.isArray(rows) || rows.length > 100)
    return unavailable('invalid')
  const matches = rows.filter(
    (r) =>
      r &&
      r.flight === t.flight &&
      r.from === t.from &&
      r.to === t.to &&
      epoch(r.scheduled) === epoch(t.scheduled),
  )
  if (!matches.length) return unavailable('missing')
  if (matches.some((r) => !Number.isFinite(epoch(r.reported)) || epoch(r.reported) > now))
    return unavailable('invalid')
  const newest = Math.max(...matches.map((r) => epoch(r.reported)))
  if (now - newest >= maxAge) return unavailable('stale')
  const heads = matches.filter((r) => epoch(r.reported) === newest)
  const normalize = (r) => {
    if (!statuses.includes(r.status)) return null
    if (['cancelled', 'departed', 'arrived'].includes(r.status))
      return { kind: r.status, gate: null, terminal: null, time: null, reported: newest }
    if (
      r.status === 'posted' &&
      t.source === 'oslo' &&
      r.estimated === null &&
      epoch(t.scheduled) > now
    )
      return {
        kind: 'posted',
        gate: code(r.gate),
        terminal: null,
        reported: newest,
        time: null,
      }
    const time = epoch(r.estimated)
    if (
      !Number.isFinite(time) ||
      time % minute ||
      time < now ||
      Math.abs(time - epoch(t.scheduled)) > 48 * 60 * minute
    )
      return null
    const delta = (time - epoch(t.scheduled)) / minute
    if (r.status === 'delayed' && delta <= 0) return null
    return {
      kind: 'current',
      time,
      delta,
      gate: code(r.gate),
      terminal: code(r.terminal),
      reported: newest,
    }
  }
  const head = normalize(heads[0])
  if (!head) return unavailable('invalid')
  if (heads.some((r) => JSON.stringify(normalize(r)) !== JSON.stringify(head)))
    return unavailable('conflict')
  if (previous?.reported > newest) return unavailable('older')
  if (previous?.reported === newest && JSON.stringify(previous) !== JSON.stringify(head))
    return unavailable('conflict')
  return head
}
const local = (ts, zone, options) =>
  new Intl.DateTimeFormat('en-US', { timeZone: zone, ...options }).format(ts)
export const clock = (ts, zone = ticket.zone) =>
  local(ts, zone, { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, ' ')
export const date = (ts, zone = ticket.zone) =>
  local(ts, zone, { weekday: 'short', month: 'short', day: 'numeric' })
const spokenDay = (ts, t) =>
  local(ts, t.zone, { weekday: 'long', month: 'long', day: 'numeric' })
const speakCode = (s) => s.split('').join(' ')
function where(g, terminal) {
  return (
    (terminal ? 'Terminal ' + speakCode(terminal) + '. ' : '') +
    (g ? 'Gate ' + speakCode(g) + '.' : 'No gate is confirmed yet.')
  )
}
const plural = (n) => (n === 1 ? ' minute' : ' minutes')
export function explain(t, board, topic, now) {
  const original = epoch(t.scheduled),
    booked = clock(original, t.zone)
  const oslo = t.source === 'oslo'
  const zone = oslo
    ? 'Oslo time'
    : t.zone === 'America/New_York'
      ? 'New York time'
      : 'departure airport time'
  if (oslo && topic === 'ticket')
    return (
      'The published schedule for ' +
      speakCode(t.flight) +
      ' is ' +
      spokenDay(original, t) +
      ', ' +
      booked +
      ', Oslo time.'
    )
  if (oslo && topic === 'help')
    return 'Ask for the departure time, the gate, or how recent the airport board is.'
  if (topic === 'ticket')
    return (
      'Your ticket for ' +
      speakCode(t.flight) +
      ' says ' +
      spokenDay(original, t) +
      ', ' +
      booked +
      ', ' +
      zone +
      '. ' +
      where(code(t.gate), code(t.terminal)) +
      ' That is the printed schedule.'
    )
  if (topic === 'unsupported')
    return (
      'I can only check departure details for ' +
      speakCode(t.flight) +
      '. Ask for its time or gate.'
    )
  if (topic === 'help')
    return 'Ask when the flight leaves, or press 1. For the gate, press 2. For the ticket, 3. To hear that again, press 9.'
  if (board.kind === 'cancelled')
    return 'The flight is cancelled. There is no active departure or gate. Please contact the airline for options.'
  if (board.kind === 'departed' || board.kind === 'arrived')
    return 'This flight has already ' + board.kind + '.'
  if (topic === 'boarding')
    return 'A delay does not guarantee extra boarding time. I have no boarding deadline. Please check with the airline.'
  if (board.kind !== 'current' && board.kind !== 'posted') {
    const problem = {
      stale: 'The last update is at least fifteen minutes old.',
      conflict: 'Two reports disagree.',
      older: 'The latest reply is older than the last one.',
    }
    return (
      (problem[board.kind] || 'I cannot verify a matching update.') +
      (oslo
        ? ' Please check the airport board.'
        : ' Please check the airport board. Say ticket for the printed details.')
    )
  }
  const { delta, time, gate, terminal, reported } = board
  if (topic === 'evidence') {
    const age = Math.floor((now - reported) / minute)
    return (
      (oslo ? 'The Avinor airport board was updated ' : 'The matching departure report is ') +
      (age ? age + plural(age) : 'less than one minute') +
      (oslo ? ' ago, at ' : ' old. It was issued at ') +
      clock(reported, t.zone) +
      ', ' +
      zone +
      '.'
    )
  }
  if (topic === 'gate') {
    const changed = gate && gate !== t.gate && code(t.gate)
    return (
      where(gate, terminal) +
      (changed
        ? ' Your ticket showed ' + speakCode(t.gate) + '. Use ' + speakCode(gate) + '.'
        : '')
    )
  }
  if (board.kind === 'posted')
    return (
      'The scheduled departure is ' +
      spokenDay(original, t) +
      ', ' +
      booked +
      ', Oslo time. There is no separate estimate yet.'
    )
  if (oslo && delta === 0)
    return 'The board still shows ' + booked + ' on ' + spokenDay(time, t) + ', Oslo time.'
  const day =
    !oslo && spokenDay(time, t) === spokenDay(original, t) ? '' : spokenDay(time, t) + ', '
  if (delta === 0) return 'Still on time for ' + booked + ', ' + zone + '.'
  return (
    Math.abs(delta) +
    plural(Math.abs(delta)) +
    (delta > 0 ? ' later. ' : ' earlier. ') +
    'It was ' +
    booked +
    '. Now it is ' +
    day +
    clock(time, t.zone) +
    ', ' +
    zone +
    '.'
  )
}
