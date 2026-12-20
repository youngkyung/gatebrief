import { Session, greeting } from '../public/session.js'
import { boardURL, loadBoard, reportRows, tripOf } from '../public/departures.js'
import { OsloLine, osloGreeting } from './oslo-line.js'

// Signed inbound trial requests only. State uses only a public flight identifier,
// published times, a closed list of topics and a turn count. Never store caller input.
export const rehearsalPath =
  /^\/rehearsal\/([0-5]|oslo|[A-Z0-9]{2}\d{1,4}-[A-Z]{3}-\d{13}-\d{13})\/(change|gate|ticket|boarding|evidence)\/([0-7])$/

const trialBoard = () =>
  loadBoard(boardURL, undefined, (url, opts) =>
    fetch(url, { ...opts, signal: AbortSignal.timeout(3100) }),
  )
const publicCode = (t) => [t.flight, t.to, Date.parse(t.scheduled)].join('-')

export async function gather(
  origin,
  match,
  fields,
  escapeXml,
  load = trialBoard,
  now = Date.now,
) {
  let [, state, topic] = match
  const turn = Number(match[3])
  const input = fields.Digits || fields.SpeechResult
  const keypad = Boolean(fields.Digits)
  let speech
  if (fields.Digits === '8') {
    state = 'oslo'
    topic = 'change'
    speech = osloGreeting
  } else if (state.length === 1 || fields.Digits === '*') {
    const session = new Session()
    if (fields.Digits !== '*') {
      session.select(Number(state))
      session.lastTopic = topic
    }
    speech =
      input && fields.Digits !== '*' ? (await session.answer(input, keypad)).speech : greeting
    state = String(session.index)
    topic = session.lastTopic
  } else if (state === 'oslo') {
    const line = new OsloLine(load, now)
    speech = input ? (await line.answer(input, keypad)).speech : osloGreeting
    if (line.chosen)
      state = publicCode(line.chosen.trip) + '-' + Date.parse(line.snapshot.updated)
    topic = 'change'
  } else {
    // A new board may reorder flights. Keep the exact original selection or decline.
    const i = state.lastIndexOf('-')
    try {
      const board = await load()
      const row = [...board.rows.values()].find((r) => publicCode(r) === state.slice(0, i))
      if (!row || Date.parse(board.updated) < Number(state.slice(i + 1)))
        throw Error('Missing or older flight')
      const trip = tripOf(row)
      const session = new Session({ trip, now, read: () => reportRows(board, trip) })
      session.lastTopic = topic
      speech = (await session.answer(input || 'help', keypad)).speech
      state = publicCode(trip) + '-' + Date.parse(board.updated)
      topic = session.lastTopic
    } catch {
      speech =
        'I cannot verify this departure. Check the airport board, or press 8 to choose again.'
    }
  }
  const say = '<Say language="en-US">' + escapeXml(speech) + '</Say>'
  const next = [origin, 'rehearsal', state, topic, turn + 1].join('/')
  const body =
    turn === 7
      ? say
      : '<Gather input="speech dtmf" numDigits="1" speechTimeout="auto" timeout="7" language="en-US" method="POST" action="' +
        next +
        '">' +
        say +
        '</Gather>'
  return '<?xml version="1.0" encoding="UTF-8"?><Response>' + body + '<Hangup/></Response>'
}
