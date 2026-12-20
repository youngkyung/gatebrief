import { scenarios, clock, date, ticket, reconcile, explain } from './board.js'
import { Session } from './session.js'
import {
  refreshMs,
  boardURL,
  loadBoard,
  choices,
  identity,
  tripOf,
  reportRows,
  zone,
} from './departures.js'
const $ = (id) => document.getElementById(id)
let session,
  live = true,
  snapshot,
  pending,
  failed,
  screen = 0,
  lastTry = 0
const names = {
  JFK: 'New York',
  LAX: 'Los Angeles',
  OSL: 'Oslo',
  BGO: 'Bergen',
  TRD: 'Trondheim',
  HEL: 'Helsinki',
  CPH: 'Copenhagen',
  ARN: 'Stockholm',
  TOS: 'Tromsø',
  SVG: 'Stavanger',
  AMS: 'Amsterdam',
  FRA: 'Frankfurt',
  CDG: 'Paris',
  LHR: 'London',
  LGW: 'London',
  BCN: 'Barcelona',
  MAD: 'Madrid',
  MUC: 'Munich',
  ZRH: 'Zurich',
  VIE: 'Vienna',
  GDN: 'Gdańsk',
  WAW: 'Warsaw',
  KEF: 'Keflavík',
  IST: 'Istanbul',
  BRU: 'Brussels',
  BER: 'Berlin',
  DUB: 'Dublin',
  EVE: 'Evenes',
  MOL: 'Molde',
  AES: 'Ålesund',
  BOO: 'Bodø',
  KRS: 'Kristiansand',
  HAU: 'Haugesund',
  KKN: 'Kirkenes',
  ALF: 'Alta',
  BDU: 'Bardufoss',
  HAM: 'Hamburg',
  SFO: 'San Francisco',
  LIS: 'Lisbon',
  RIX: 'Riga',
  AGP: 'Málaga',
  FCO: 'Rome',
  DXB: 'Dubai',
  DOH: 'Doha',
  BKK: 'Bangkok',
  BEG: 'Belgrade',
  EDI: 'Edinburgh',
  PRG: 'Prague',
  SZZ: 'Szczecin',
  TLL: 'Tallinn',
  AGH: 'Ängelholm',
  WRO: 'Wrocław',
  VNO: 'Vilnius',
  GOT: 'Gothenburg',
}
function show({ board, index }) {
  const t = session?.trip
  const here = live ? zone : ticket.zone
  const valid = board.kind === 'current'
  const newGate = valid || board.kind === 'posted'
  const today = t ? Date.parse(t.scheduled) : 0
  $('attribution').hidden = !live
  $('oldGate').hidden = live
  $('reportAt').hidden = !live
  $('choose').textContent = live ? 'Choose flight' : 'Sample report'
  $('next').textContent = live ? (failed ? 'Retry' : 'Next flight →') : 'Next report →'
  $('zone').textContent = live ? 'Oslo time' : 'New York time'
  $('scheduledLabel').textContent = live ? 'Scheduled' : 'Printed departure'
  $('flight').textContent = live
    ? t
      ? 'OSL  /  ' + t.flight
      : 'Oslo departures'
    : 'Sample flight  /  GB 214'
  $('stamp').textContent = live
    ? failed
      ? 'Unavailable'
      : t
        ? 'Airport board'
        : 'Checking…'
    : 'Practice'
  $('from').textContent = t?.from || 'OSL'
  $('fromCity').textContent = names[t?.from || 'OSL']
  $('to').textContent = t?.to || '—'
  $('toCity').textContent = names[t?.to] || ''
  $('start').textContent = t ? clock(today, here) : '—'
  $('startDay').textContent = t ? date(today, here) : ''
  $('asOf').textContent =
    live && snapshot && !failed ? clock(Date.parse(snapshot.updated), here) : '—'
  $('issueDay').textContent =
    live && snapshot && !failed ? date(Date.parse(snapshot.updated), here) : ''
  $('newLabel').textContent = 'Board estimate'
  $('day').textContent = valid
    ? date(board.time, here)
    : board.kind === 'posted'
      ? 'No estimate yet'
      : board.kind === 'loading'
        ? ''
        : 'Check with airline'
  $('time').textContent = valid ? clock(board.time, here) : '—'
  $('gate').textContent = (newGate && board.gate) || '—'
  $('terminal').textContent = newGate && board.terminal ? 'Terminal ' + board.terminal : ''
  $('delay').textContent = valid
    ? board.delta
      ? Math.abs(board.delta) + ' min ' + (board.delta > 0 ? 'later' : 'earlier')
      : live
        ? 'No change posted'
        : 'On time'
    : {
        cancelled: 'Cancelled',
        departed: 'Departed',
        arrived: 'Arrived',
        stale: 'Report expired',
        posted: 'Schedule only',
        loading: 'Checking…',
      }[board.kind] || 'Update unavailable'
  if (!live) $('report').value = index
  $('originNote').textContent = live
    ? 'Oslo Airport · Public departures · Browser voice preview'
    : 'Fictional ticket and reports · Browser voice preview'
}
function updatePage(board, question = '') {
  show({ board })
  $('asked').textContent = question
  $('reply').textContent =
    live && session ? explain(session.trip, board, 'change', Date.now()) : ''
}
function boardFor(trip) {
  return reconcile(trip, failed ? [] : reportRows(snapshot, trip), Date.now(), session.previous)
}
function activate(row) {
  stopListening()
  stop()
  session?.interrupt()
  const trip = tripOf(row)
  session = new Session({ trip, read: () => (failed ? [] : reportRows(snapshot, trip)) })
  $('report').value = identity(trip)
  const board = boardFor(trip)
  session.previous = board.reported ? board : null
  updatePage(board, 'Departure update · ' + trip.flight)
}
function rebuild(recovered) {
  const options = choices(snapshot, Date.now())
  const prev = session?.trip
  $('report').replaceChildren(
    ...options.map(
      (r) =>
        new Option(
          r.flight +
            ' · ' +
            (names[r.to] || r.to) +
            ' · ' +
            date(Date.parse(r.scheduled), zone) +
            ' ' +
            clock(Date.parse(r.scheduled), zone),
          identity(r),
        ),
    ),
  )
  if (!prev && !options.length) throw Error('No upcoming flight')
  $('report').disabled = false
  $('next').disabled = false
  if (!prev) {
    activate(options[0])
    return
  }
  const key = identity(prev)
  if (!options.some((r) => identity(r) === key))
    $('report').prepend(new Option(prev.flight + ' · ' + prev.to + ' · Selected', key))
  $('report').value = key
  const board = boardFor(prev)
  if (recovered || JSON.stringify(session.previous) !== JSON.stringify(board)) {
    const old = session.previous
    const visibleChange =
      recovered ||
      !old ||
      ['kind', 'delta', 'time', 'gate', 'terminal'].some((k) => board[k] !== old[k])
    if (board.reported) session.previous = board
    if (visibleChange || session.lastTopic === 'evidence' || !board.reported) {
      stop()
      updatePage(board, 'Departure update · ' + prev.flight)
    } else show({ board })
  }
}
function refresh(force = false) {
  if (!live) return Promise.resolve()
  if (pending) return pending
  if (!force && Date.now() - lastTry < refreshMs) return Promise.resolve()
  lastTry = Date.now()
  const version = screen
  pending = loadBoard(boardURL, snapshot)
    .then((data) => {
      if (version !== screen) return
      const recovered = failed
      snapshot = data
      failed = false
      rebuild(recovered)
    })
    .catch(() => {
      if (version !== screen) return
      failed = true
      stop()
      $('report').disabled = true
      $('next').disabled = false
      show({ board: { kind: 'missing' } })
      $('asked').textContent = 'Oslo Airport'
      $('reply').textContent =
        'No recent airport update is available. Retry, or choose Sample cases to practice.'
    })
    .finally(() => {
      if (version === screen) pending = null
    })
  return pending
}
function mode(useLive) {
  if (live === useLive && session && !failed) return
  screen++
  session?.interrupt()
  session = null
  stop()
  stopListening()
  live = useLive
  failed = false
  pending = null
  lastTry = 0
  if (location.protocol.startsWith('http'))
    history.replaceState(
      null,
      '',
      location.pathname + location.search + (live ? '' : '#sample'),
    )
  $('oslo').setAttribute('aria-pressed', String(live))
  $('practice').setAttribute('aria-pressed', String(!live))
  input.value = ''
  $('report').replaceChildren()
  $('asked').textContent = ''
  $('hint').textContent = hint
  if (!live) {
    session = new Session()
    for (const [i, s] of scenarios.entries()) $('report').add(new Option(s.name, i))
    $('report').disabled = $('next').disabled = false
    $('reply').textContent = 'Did your departure change? Ask about the time or gate.'
    const sample = session
    sample.answer('time').then((r) => {
      if (session === sample && r) show(r)
    })
    return
  }
  $('reply').textContent = 'Checking departures from Oslo…'
  $('report').disabled = $('next').disabled = true
  show({ board: { kind: 'loading' } })
  refresh(true)
}

const input = document.querySelector('input')
const voice = window.speechSynthesis
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
const hint = $('hint').textContent
let enabled = Boolean(voice),
  recognizer,
  utterance
for (let i = 0; i < 36; i++) {
  const bar = document.createElement('i')
  bar.style.height =
    Math.floor(9 + Math.abs(Math.sin(i * 0.82) * Math.cos(i * 0.19)) * 46) + 'px'
  bar.style.animationDelay = -i * 0.08 + 's'
  $('wave').append(bar)
}
function stop() {
  utterance = null
  voice?.cancel()
  $('wave').classList.remove('speaking')
}
function speak(text) {
  stop()
  if (!enabled) return
  const u = (utterance = new SpeechSynthesisUtterance(text))
  u.lang = 'en-US'
  u.rate = 0.97
  u.onstart = () => {
    if (utterance === u) $('wave').classList.add('speaking')
  }
  u.onend = u.onerror = () => {
    if (utterance === u) $('wave').classList.remove('speaking')
  }
  voice.speak(u)
}
function toggle() {
  $('sound').setAttribute('aria-pressed', String(enabled))
  $('sound').firstElementChild.textContent = enabled ? 'Audio on' : 'Audio off'
  if (!voice) $('sound').disabled = true
}
function stopListening() {
  const r = recognizer
  recognizer = null
  if (r) r.abort()
  $('mic').setAttribute('aria-pressed', 'false')
  $('mic').setAttribute('aria-label', 'Speak a question')
}
async function ask(text) {
  if (!text.trim()) return
  stopListening()
  stop()
  const version = screen
  const active = session
  if (live) await refresh()
  if (!session || screen !== version || (active && active !== session)) return
  const result = await session.answer(text.trim())
  if (!result) return
  show(result)
  $('asked').textContent = text.trim()
  $('reply').textContent = result.speech
  $('hint').textContent = hint
  speak(result.speech)
}
$('sound').onclick = () => {
  enabled = !enabled
  toggle()
  if (enabled) speak($('reply').textContent)
  else stop()
}
$('mic').onclick = () => {
  stop()
  if (recognizer) {
    stopListening()
    $('hint').textContent = hint
    return
  }
  if (!Speech) {
    $('hint').textContent =
      'Speech input is unavailable here. Type a question or tap a suggestion.'
    input.focus()
    return
  }
  const r = (recognizer = new Speech())
  r.lang = 'en-US'
  r.interimResults = false
  r.onresult = (event) => {
    if (recognizer === r) ask(event.results[0][0].transcript)
  }
  r.onerror = () => {
    if (recognizer !== r) return
    stopListening()
    $('hint').textContent = 'Could not hear you. Check microphone access or type a question.'
  }
  r.onend = () => {
    if (recognizer === r) {
      stopListening()
      $('hint').textContent = hint
    }
  }
  try {
    $('mic').setAttribute('aria-pressed', 'true')
    $('mic').setAttribute('aria-label', 'Stop listening')
    $('hint').textContent = 'Listening in English… Tap the microphone to stop.'
    r.start()
  } catch {
    r.onerror()
  }
}
for (const el of document.querySelectorAll('.examples button'))
  el.onclick = () => ask(el.textContent)
$('oslo').onclick = () => mode(true)
$('practice').onclick = () => mode(false)
$('report').onchange = () => {
  if (live) {
    const row = snapshot?.rows.get($('report').value)
    if (row) activate(row)
  } else {
    session.select(Number($('report').value))
    ask('What changed?')
  }
}
$('next').onclick = () => {
  if (!live) return ask('Next report')
  if (failed) return refresh(true)
  const list = choices(snapshot, Date.now())
  if (!list.length) return refresh(true)
  const i = list.findIndex((r) => identity(r) === $('report').value)
  activate(list[(i + 1) % list.length])
}
function checkTime() {
  if (!live || document.hidden) return
  // Expire a gate on screen even between requests when a departure time passes.
  if (!failed && session && session.previous) {
    const prior = session.previous
    const next = boardFor(session.trip)
    if (next.kind !== prior.kind) {
      stop()
      session.previous = null
      updatePage(next, 'Departure update · ' + session.trip.flight)
    }
  }
  refresh()
}
setInterval(checkTime, 15000)
document.addEventListener('visibilitychange', checkTime)
document.querySelector('form').onsubmit = (event) => {
  event.preventDefault()
  ask(input.value)
  input.value = ''
}
window.addEventListener('hashchange', () => mode(location.hash !== '#sample'))
window.addEventListener('pagehide', () => {
  stop()
  stopListening()
})
toggle()
mode(location.hash !== '#sample')
