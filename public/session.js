import { ticket, scenarios, reconcile, explain, demoNow } from './board.js'
import { intent, keys } from './intent.js'

export const greeting =
  'GateBrief, an AI demo with a sample ticket from New York to Los Angeles. Ask if the departure changed, or press one. Say next report for a new example.'
// Never imply that a request for a different flight matched this single-flight line.
function spokenIntent(raw, t) {
  if (typeof raw !== 'string' || raw.length > 350) return 'help'
  const normalized = raw
    .toUpperCase()
    .replace(/\b([A-Z])\s+([A-Z])\s+(\d)/g, '$1$2$3')
    .replace(
      /\b([A-Z][A-Z0-9]|\d[A-Z])[ -]?(\d(?:[ -]?\d){1,3})\b/g,
      (_, prefix, n) => prefix + n.replace(/[ -]/g, ''),
    )
  const flights = [...normalized.matchAll(/\b([A-Z][A-Z0-9]|\d[A-Z])[ -]?(\d{1,4})\b/g)].filter(
    ([_, prefix, num]) =>
      !(/[0-9]$/.test(prefix) && num.length < 3 && /GATE|TERMINAL|STAND/.test(normalized)) &&
      !['AT', 'BY', 'IN', 'MY', 'IS', 'OF', 'TO', 'ON', 'AM', 'PM', 'IT', 'OR'].includes(
        prefix,
      ),
  )
  const numbers = [...normalized.matchAll(/\bFLIGHT (?:NUMBER )?(\d{1,4})\b/g)]
  if (
    flights.some(([, prefix, num]) => prefix + num !== t.flight) ||
    numbers.some(([, num]) => num !== t.flight.slice(2))
  )
    return 'unsupported'
  return intent(normalized.replaceAll(/\b(?:[A-Z][A-Z0-9]|\d[A-Z])[ -]?\d{1,4}\b/g, ' flight '))
}
export class Session {
  constructor({ trip = ticket, read, now } = {}) {
    this.trip = trip
    this.demo = !read
    this.now = now || (read ? Date.now : () => demoNow)
    this.read = read || (() => scenarios[this.index].rows)
    this.index = 0
    this.lastTopic = 'change'
    this.turn = 0
    this.previous = null
  }
  interrupt() {
    this.turn++
    this.controller?.abort()
  }
  select(i) {
    if (!this.demo || !Number.isInteger(i) || !scenarios[i]) return false
    this.interrupt()
    this.index = i
    this.previous = null
    return true
  }
  async answer(question, dtmf = false) {
    this.interrupt()
    const id = this.turn
    const controller = new AbortController()
    this.controller = controller
    let topic = dtmf ? (keys[question] ?? 'help') : spokenIntent(question, this.trip)
    if (topic === 'repeat') topic = this.lastTopic
    let intro = ''
    if (['advance', 'reset'].includes(topic)) {
      if (!this.demo) topic = 'help'
      else {
        this.index = topic === 'reset' ? 0 : (this.index + 1) % scenarios.length
        this.previous = null
        intro = 'New sample. '
        topic = 'change'
      }
    }
    let rows = []
    if (
      !['help', 'unsupported', 'ticket', 'boarding'].includes(topic) ||
      this.demo ||
      this.trip.source === 'oslo'
    ) {
      try {
        rows = await this.read(controller.signal)
      } catch {
        rows = []
      }
    }
    if (id !== this.turn) return null
    const now = this.now()
    const board = reconcile(this.trip, rows, now, this.previous)
    if (board.reported) this.previous = board
    if (topic !== 'help' && topic !== 'unsupported') this.lastTopic = topic
    return {
      topic,
      board,
      index: this.index,
      speech: intro + explain(this.trip, board, topic, now),
    }
  }
}
