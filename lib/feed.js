import { OsloLine, osloGreeting } from './oslo-line.js'
import { validTicket } from '../public/board.js'
import { Session, greeting } from '../public/session.js'

// Optional, explicitly provisioned single PUBLIC flight. Never request arbitrary URLs from a caller.
export function configuration(env) {
  if (env.OSLO_LIVE === '1') {
    if (env.BOARD_URL || env.PUBLIC_TRIP || env.BOARD_KEY)
      throw Error('Choose one public board')
    return { greeting: osloGreeting, session: () => new OsloLine() }
  }
  if (!env.BOARD_URL && !env.PUBLIC_TRIP && !env.BOARD_KEY)
    return { greeting, session: () => new Session() }
  const trip = JSON.parse(env.PUBLIC_TRIP)
  const url = new URL(env.BOARD_URL)
  if (
    !validTicket(trip) ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.search
  )
    throw Error('Invalid public board settings')
  const read = async (signal) => {
    const headers = { accept: 'application/json' }
    if (env.BOARD_KEY) headers.authorization = 'Bearer ' + env.BOARD_KEY
    const abort = new AbortController()
    const timeout = setTimeout(() => abort.abort(), 1800)
    const cancel = () => abort.abort()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const res = await fetch(url, {
        signal: abort.signal,
        redirect: 'manual',
        headers,
        cache: 'no-store',
      })
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return []
      const stream = res.body.getReader()
      const decoder = new TextDecoder()
      let size = 0,
        body = ''
      while (true) {
        const { value, done } = await stream.read()
        if (done) break
        size += value.byteLength
        if (size > 65536) {
          await stream.cancel()
          return []
        }
        body += decoder.decode(value, { stream: true })
      }
      return JSON.parse(body + decoder.decode())
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
    }
  }
  return {
    greeting:
      'GateBrief, an AI departure line for ' +
      trip.flight.split('').join(' ') +
      ', from ' +
      trip.from.split('').join(' ') +
      ' to ' +
      trip.to.split('').join(' ') +
      '. Ask about the time or gate.',
    session: () => new Session({ trip, read }),
  }
}
