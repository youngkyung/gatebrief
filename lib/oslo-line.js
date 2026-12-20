import { Session } from '../public/session.js'
import {
  boardURL,
  choices,
  loadBoard,
  refreshMs,
  tripOf,
  reportRows,
} from '../public/departures.js'

const select =
  'Say the flight code on the GateBrief Oslo board, or press 1 for a featured departure. Press star for fictional cases.'
export const osloGreeting = 'GateBrief, an AI demo. Flight data from Avinor. ' + select
const noData = 'I cannot check Oslo departures right now. Please check the airport board.'
const spell = (s) => s.split('').join(' ')

// A session belongs to one call. The only remote request is for a public board,
// without any caller-provided fields, identifiers or search text.
export class OsloLine {
  constructor(load = (prior) => loadBoard(boardURL, prior), now = Date.now) {
    this.load = load
    this.now = now
    this.turn = 0
    this.chosen = null
    this.snapshot = null
  }
  interrupt() {
    this.turn++
    this.chosen?.interrupt()
  }
  async refresh() {
    if (!this.pending) {
      this.pending = this.load(this.snapshot)
        .then((board) => {
          this.snapshot = board
        })
        .finally(() => {
          this.pending = null
        })
    }
    return this.pending
  }
  async answer(value, keypad = false) {
    this.interrupt()
    const id = this.turn
    if (keypad && value === '8') {
      this.chosen = null
      return { speech: osloGreeting }
    }
    if (keypad && value === '*') {
      this.chosen = new Session()
      return {
        speech:
          'Fictional New York flight. Press 8 for Oslo departures. Ask about the time or gate.',
      }
    }
    if (this.chosen?.demo) return this.chosen.answer(value, keypad)

    const choosing = !this.chosen
    const words =
      typeof value === 'string' && value.length <= 100 ? value.toUpperCase().trim() : ''
    const code =
      !keypad &&
      words
        .replace(/^(?:CHECK |SHOW )?(?:FLIGHT )?/, '')
        .replace(/[ -]/g, '')
        .match(/^((?:[A-Z][A-Z0-9]|\d[A-Z])\d{1,4})[.?!]?$/)
    const featured = keypad
      ? value === '1'
      : /^(?:FEATURED (?:DEPARTURE|FLIGHT)|EXAMPLE)[.?!]?$/.test(words)
    if (choosing && !code && !featured) return { speech: select }

    try {
      if (!this.snapshot || this.now() - this.snapshot.loaded >= refreshMs) await this.refresh()
    } catch {
      return id === this.turn ? { speech: noData } : null
    }
    if (id !== this.turn) return null
    let intro = ''
    if (choosing) {
      const options = choices(this.snapshot, this.now())
      const matches = featured
        ? options.slice(0, 1)
        : options.filter((r) => r.flight === code[1])
      if (matches.length !== 1)
        return { speech: 'I cannot match one upcoming flight. ' + select }
      const trip = tripOf(matches[0])
      this.chosen = new Session({
        trip,
        now: this.now,
        read: () => reportRows(this.snapshot, trip),
      })
      intro =
        'Flight data from Avinor. ' +
        spell(trip.flight) +
        ' from Oslo to ' +
        spell(trip.to) +
        '. '
    }
    const reply = await this.chosen.answer(choosing ? '1' : value, choosing || keypad)
    if (!reply || id !== this.turn) return null
    reply.speech =
      intro + reply.speech + (choosing ? ' Ask for the gate, or press 8 to choose again.' : '')
    return reply
  }
}
