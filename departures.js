import { maxAge, validTicket } from './board.js'
export const boardURL = 'https://gatebrief-oslo-board.ygseo.workers.dev/departures'
export const zone = 'Europe/Oslo'
export const refreshMs = 180000
export function identity(row) {
  return [row.flight, row.from, row.to, row.scheduled].join('/')
}
const proposed = (row) => ({ ...row, zone, source: 'oslo', gate: null, terminal: null })
export function useBoard(payload, now, old) {
  const timestamp = Date.parse(payload?.updated)
  if (
    payload?.airport !== 'OSL' ||
    !Number.isFinite(timestamp) ||
    timestamp > now ||
    now - timestamp >= maxAge ||
    !Array.isArray(payload.rows) ||
    !payload.rows.length ||
    payload.rows.length > 900
  )
    throw Error('No recent departure board')
  if (old && Date.parse(old.updated) > timestamp) throw Error('Out-of-order airport data')
  const rows = new Map(),
    blocked = new Set()
  for (const raw of payload.rows) {
    if (
      !raw ||
      raw.from !== 'OSL' ||
      raw.reported !== payload.updated ||
      !/^[A-Z0-9]{2}\d{1,4}$/.test(raw.flight) ||
      !validTicket(proposed(raw))
    )
      continue
    const id = identity(raw)
    if (rows.has(id) || blocked.has(id)) {
      rows.delete(id)
      blocked.add(id)
      continue
    }
    const row = {
      flight: raw.flight,
      from: 'OSL',
      to: raw.to,
      scheduled: raw.scheduled,
      status: raw.status,
      reported: payload.updated,
      estimated: raw.estimated ?? null,
      terminal: null,
      gate: typeof raw.gate === 'string' && /^[A-Z0-9]{1,5}$/.test(raw.gate) ? raw.gate : null,
    }
    const before = old?.rows.get(id)
    if (
      before &&
      old.updated === payload.updated &&
      JSON.stringify(before) !== JSON.stringify(row)
    ) {
      blocked.add(id)
      continue
    }
    rows.set(id, row)
  }
  if (!rows.size) throw Error('No matching departures')
  return { rows, updated: payload.updated, loaded: now }
}
export function choices(snapshot, now) {
  if (!snapshot || now - Date.parse(snapshot.updated) >= maxAge) return []
  const upcoming = [...snapshot.rows.values()].filter((r) => {
    if (!['scheduled', 'posted', 'cancelled'].includes(r.status)) return false
    const when = Date.parse(r.estimated || r.scheduled)
    return (
      Number.isFinite(when) &&
      when >= now &&
      when <= now + 24 * 3600000 &&
      (r.status !== 'scheduled' ||
        (r.estimated &&
          when % 60000 === 0 &&
          Math.abs(when - Date.parse(r.scheduled)) <= 24 * 3600000))
    )
  })
  const rank = (r) => {
    const move = Date.parse(r.estimated) - Date.parse(r.scheduled)
    if (r.status === 'cancelled') return 4
    if (Date.parse(r.estimated || r.scheduled) - now < 300000) return 3
    if (Number.isFinite(move) && move !== 0) return 0
    if (r.status === 'scheduled') return 1
    return 2
  }
  return upcoming.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Date.parse(a.scheduled) - Date.parse(b.scheduled) ||
      a.flight.localeCompare(b.flight),
  )
}
export function tripOf(row) {
  return {
    flight: row.flight,
    from: row.from,
    to: row.to,
    scheduled: row.scheduled,
    zone,
    source: 'oslo',
    gate: null,
    terminal: null,
  }
}
export function reportRows(snapshot, trip) {
  const row = snapshot?.rows.get(identity(trip))
  return row ? [row] : []
}
export async function loadBoard(url, prior, request = fetch) {
  const response = await request(url, {
    signal: AbortSignal.timeout(8500),
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'manual',
  })
  if (!response.ok) throw Error('No board')
  return useBoard(await response.json(), Date.now(), prior)
}
