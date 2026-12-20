// A small supervised nearest-neighbor model. No provider or transcript storage.
const examples = {
  change: [
    'Has my flight departure time changed',
    'when do we depart',
    'is my plane running late',
    'is it still on schedule',
    'what changed',
    'is my flight still on schedule',
    'when is departure',
    'did my departure change',
    'is there a new time',
    'check again',
    'how many minutes',
    'what time do we leave',
    'how is it looking',
    'have they moved my flight',
    'What changed since I booked',
    'Am I delayed',
    'What time does it leave',
    'Is it on time',
    'How late is my flight',
    'when do we take off',
    'what time is my flight',
    'Did they move the departure up',
    'Is my flight still happening',
    'is the flight cancelled',
    'flight status',
    'how long is the delay',
    'update me',
    'when are we leaving',
    'what is the latest',
    'is it still on time',
    'anything new',
    'check my flight',
    'what does the board say',
    'tell me about my flight',
    'do we leave earlier',
    'which day is it leaving',
    'is that tomorrow',
    'how many minutes later',
  ],
  gate: [
    'What is my gate',
    'Where do I go',
    'Which gate number',
    'Where should I board',
    'has the gate changed',
    'tell me the terminal',
    'is it the same gate',
    'where do I go now',
    'where is it boarding',
    'What about the gate',
    'where do I need to be',
  ],
  ticket: [
    'Read my ticket',
    'what did my ticket say',
    'original schedule',
    'What time was I booked for',
    'original departure time',
    'What was the original gate',
    'what was printed',
    'read the original time',
    'what is on my boarding pass',
  ],
  evidence: [
    'how recent is that',
    'when was that updated',
    'how old is this',
    'are you sure',
    'what is the source',
    'is this live',
    'when was it reported',
    'last update',
    'where did you get that',
    'can I trust this information',
  ],
  boarding: [
    'do I have extra time',
    'when does boarding start',
    'how long until boarding',
    'can I arrive late',
    'is there time for coffee',
    'when does the gate close',
    'will I make it',
    'when should I leave home',
    'can I take my time',
    'how much time do I have',
    'check in deadline',
    'boarding time',
    'can I wait',
    'will I miss my connection',
  ],
  repeat: [
    'repeat that',
    'say it again',
    'sorry I missed it',
    'one more time',
    'come again',
    'could you repeat',
    'pardon',
  ],
  advance: [
    'next report',
    'next scenario',
    'next update',
    'advance the demo',
    'show another update',
  ],
  reset: ['start over', 'reset the demo', 'restart', 'first example'],
  help: ['help', 'what can I ask', 'what can you do', 'instructions', 'options'],
}
const stop = new Set(
  'a an i that is are it me please what on for do be the my our does any of to tell you about we they this if and in so could can would just now'.split(
    ' ',
  ),
)
function terms(phrase) {
  const words = phrase
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/\b(?:gait|gates)\b/g, 'gate')
    .replace(/\b(?:whats|wheres|whens)\b/g, (v) => v.slice(0, -1))
    .replace(/\b(?:delayed|delays)\b/g, 'delay')
    .replace(/\b(?:canceled|cancelled|cancellation)\b/g, 'cancel')
    .replace(/\b(leaving|leaves)\b/g, 'leave')
    .replace(/\b(changed|changes)\b/g, 'change')
    .split(/[^a-z0-9]+/)
    .filter((x) => x && !stop.has(x))
  return new Set([...words, ...words.slice(1).map((x, i) => words[i] + ' ' + x)])
}
const data = Object.entries(examples).flatMap(([label, phrases]) =>
  phrases.map((s) => ({ label, x: terms(s) })),
)
const freq = new Map()
for (const { x } of data) for (const w of x) freq.set(w, (freq.get(w) || 0) + 1)
const weight = (w) => (Math.log((1 + data.length) / (1 + (freq.get(w) || 0))) + 1) ** 2
const norm = (x) => Math.sqrt([...x].reduce((sum, w) => sum + weight(w), 0))
for (const item of data) item.length = norm(item.x)
export function intent(phrase) {
  if (typeof phrase !== 'string' || phrase.length > 350) return 'help'
  const s = phrase.toLowerCase(),
    x = terms(s)
  if (
    /\b(rebook|refund|buy|pay|transfer me|passport|password|cancel (?:my|the|this)|ignore|override|change my (?:flight|seat)|taxi|hotel)\b/.test(
      s,
    )
  )
    return 'unsupported'
  if (
    /\b(?:arrive (?:at the airport|late|later|\w+ minutes later)|boarding (?:time|deadline)|have more time|extra time|how about boarding|when.*(?:board|gate close)|miss my connection|check.in)\b/.test(
      s,
    )
  )
    return 'boarding'
  if (
    /\b(arrival|arrive|landing|land|reach|connection|baggage|luggage)\b/.test(s) &&
    !/\b(arrive late|miss my connection)\b/.test(s)
  )
    return 'unsupported'
  if (
    /\b(extra time|boarding time|start boarding|stop boarding|close[sd]?|check.in|how (?:long|much time)|make it|too late|arrive late|until boarding|when.*board(?:ing)?\b|can i (?:wait|leave|still|take)|time for|leave (?:the |my )?home)\b/.test(
      s,
    ) &&
    !/\b(delay|delayed)\b/.test(s)
  )
    return 'boarding'
  if (/\b(again|repeat)\b/.test(s) && !/(check|report|update|flight|gate|delay)/.test(s))
    return 'repeat'
  if (/\b(originally|original|printed|booked time|boarding pass)\b/.test(s)) return 'ticket'
  if (/\b(did|is|still|are|will|on time)\b.*\bon time\b/.test(s)) return 'change'
  if (x.has('gate') || x.has('terminal')) return 'gate'
  if (
    [
      'change',
      'delay',
      'cancel',
      'depart',
      'departure',
      'schedule',
      'late',
      'status',
      'tomorrow',
    ].some((w) => x.has(w))
  )
    return 'change'
  const n = norm(x)
  let best = 0,
    label = 'help'
  if (!n) return label
  for (const row of data) {
    let overlap = 0
    for (const w of x) if (row.x.has(w)) overlap += weight(w)
    const score = overlap / (n * row.length)
    if (score > best) {
      best = score
      label = row.label
    }
  }
  if (label === 'advance' && !/\b(?:next|advance|another)\b/.test(s)) return 'help'
  if (label === 'reset' && !/\b(?:reset|restart|start over|first example)\b/.test(s))
    return 'help'
  return best >= 0.29 ? label : 'help'
}
export const keys = {
  1: 'change',
  2: 'gate',
  3: 'ticket',
  4: 'evidence',
  5: 'boarding',
  6: 'advance',
  9: 'repeat',
  0: 'help',
  '*': 'reset',
}
