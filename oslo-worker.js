import { requestBoard } from './lib/oslo.js'

// No account, passenger, query, cookies, call or client headers go upstream.
// Each edge caches the same fixed public board. Coalesce a burst of first visits.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  Link: '<https://www.avinor.no/>; rel="source"; title="Flight data from Avinor."',
}
const json = (data, status = 200, ttl = 0) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, ...(ttl ? { 'Cache-Control': 'public, max-age=' + ttl } : {}) },
  })
const unavailable = (why = 'Refresh failed') =>
  json(
    {
      error: 'Board unavailable',
      reason: why,
      source: 'Flight data from Avinor.',
      link: 'https://www.avinor.no/',
    },
    503,
  )
function reason(err) {
  const msg = err?.message ?? ''
  if (
    /^(Upstream HTTP [0-9]{3}|Airport unavailable|Feed too large|Invalid airport feed|No recent board|No usable records)$/.test(
      msg,
    )
  )
    return msg
  return err?.name === 'TimeoutError' ? 'Refresh timed out' : 'Refresh failed'
}
let inflight
export default {
  async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname !== '/departures' || url.search || req.method !== 'GET')
      return json({ error: 'Use GET /departures' }, 404)
    const key = new Request(url.origin + '/departures-cache-v1')
    const cache = caches.default
    const cached = await cache.match(key)
    if (cached) {
      const payload = await cached.json()
      if (!payload.updated || Date.now() - Date.parse(payload.updated) >= 900000)
        return unavailable(payload.reason || 'Board expired')
      return json(payload)
    }
    if (!inflight) {
      inflight = (async () => {
        let board
        try {
          board = await requestBoard()
        } catch (error) {
          board = { error: 'Board unavailable', reason: reason(error) }
        }
        const data = {
          ...board,
          source: 'Flight data from Avinor.',
          link: 'https://www.avinor.no/',
        }
        await cache.put(key, json(data, 200, 180)).catch(() => {})
        return data
      })().finally(() => {
        inflight = null
      })
    }
    try {
      const data = await inflight
      return data.updated ? json(data) : unavailable(data.reason)
    } catch {
      return unavailable()
    }
  },
}
