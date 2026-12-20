// Public, fixed-schema airport board. Only the fields below leave this adapter.
// Flight data from Avinor. https://www.avinor.no/
export const sourceURL =
  'https://asrv.avinor.no/XmlFeed/v1.0?airport=OSL&TimeFrom=2&TimeTo=18&direction=D'
const stamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/
const utc = (s) => {
  if (!stamp.test(s)) return null
  const n = Date.parse(s)
  if (!Number.isFinite(n)) return null
  const canonical = new Date(n).toISOString()
  return canonical.slice(0, 19) === s.slice(0, 19) ? canonical : null
}
function attr(text, name) {
  return new RegExp('(?:^|\\s)' + name + '="([^"]{1,40})"').exec(text)?.[1] ?? ''
}
function field(row, name) {
  return new RegExp('<' + name + '>([^<>]{1,60})</' + name + '>').exec(row)?.[1]?.trim() ?? ''
}
export function parseBoard(text, now = Date.now()) {
  if (
    typeof text !== 'string' ||
    text.length > 550000 ||
    /<!/i.test(text) ||
    !/<airport\s+name="OSL"/.test(text) ||
    !/<\/flights>\s*<\/airport>\s*$/.test(text)
  )
    throw Error('Invalid airport feed')
  const timestamp = utc(attr(/<flights\s+([^>]*)>/.exec(text)?.[1] ?? '', 'lastUpdate'))
  // This is the board modification time. It is not an airline's per-flight report time.
  if (
    !timestamp ||
    Date.parse(timestamp) > now + 30000 ||
    now - Date.parse(timestamp) >= 900000
  )
    throw Error('No recent board')
  const items = new Map()
  for (const fragment of text.split(/<flight\s/).slice(1)) {
    const f = fragment.split('</flight>')[0]
    if (
      !fragment.includes('</flight>') ||
      field(f, 'arr_dep') !== 'D' ||
      f.includes('<via_airport>')
    )
      continue
    const flight = field(f, 'flight_id'),
      to = field(f, 'airport'),
      scheduled = utc(field(f, 'schedule_time'))
    if (
      !/^[A-Z0-9]{2}\d{1,4}$/.test(flight) ||
      !/^[A-Z]{3}$/.test(to) ||
      to === 'OSL' ||
      !scheduled ||
      Date.parse(scheduled) % 60000
    )
      continue
    const line = /<status\b([^>]*)>/.exec(f)?.[1]
    const code = line === undefined ? '' : attr(line, 'code')
    const gate = field(f, 'gate')
    const estimate = code === 'E' ? utc(attr(line, 'time')) : null
    let status = 'posted'
    if (code === 'C') status = 'cancelled'
    else if (code === 'D') status = 'departed'
    else if (
      code === 'E' &&
      estimate &&
      Date.parse(estimate) % 60000 === 0 &&
      Math.abs(Date.parse(estimate) - Date.parse(scheduled)) <= 24 * 3600000
    )
      status = 'scheduled'
    else if (code !== '' || line !== undefined) status = 'unknown'
    if (status === 'posted' && field(f, 'delayed') === 'Y') status = 'unknown'
    const row = {
      flight,
      from: 'OSL',
      to,
      scheduled,
      reported: timestamp,
      status,
      estimated: status === 'scheduled' ? estimate : null,
      gate:
        ['scheduled', 'posted'].includes(status) && /^[A-Z0-9]{1,5}$/.test(gate) ? gate : null,
      terminal: null,
    }
    const key = [flight, to, scheduled].join('/')
    if (items.has(key) && JSON.stringify(items.get(key)) !== JSON.stringify(row))
      items.set(key, null)
    else items.set(key, row)
  }
  const rows = [...items.values()].filter(Boolean)
  if (!rows.length) throw Error('No usable records')
  return { airport: 'OSL', updated: timestamp, rows }
}
export async function requestBoard(request = fetch) {
  const res = await request(sourceURL, {
    headers: {
      accept: '*/*',
      'user-agent': 'GateBrief/1.0 (+https://github.com/youngkyung/gatebrief)',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(6000),
  })
  if (!res.ok) throw Error('Upstream HTTP ' + res.status)
  if (+res.headers.get('content-length') > 550000 || !res.body)
    throw Error('Airport unavailable')
  const stream = res.body.getReader()
  let text = ''
  const decoder = new TextDecoder()
  while (true) {
    const { value, done } = await stream.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
    if (text.length > 550000) {
      await stream.cancel()
      throw Error('Feed too large')
    }
  }
  return parseBoard(text + decoder.decode())
}
