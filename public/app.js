import { scenarios, clock, date } from './board.js'
import { Session } from './session.js'
const $ = (id) => document.getElementById(id)
const session = new Session()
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
function show({ board, index }) {
  const current = board.kind === 'current'
  $('report').value = index
  $('day').textContent = current ? date(board.time) : 'Check with airline'
  $('time').textContent = current ? clock(board.time) : '—'
  $('gate').textContent = (current && board.gate) || '—'
  $('terminal').textContent = current && board.terminal ? 'Terminal ' + board.terminal : ''
  $('delay').textContent = current
    ? board.delta
      ? Math.abs(board.delta) + ' min ' + (board.delta > 0 ? 'later' : 'earlier')
      : 'On time'
    : board.kind === 'cancelled'
      ? 'Cancelled'
      : board.kind === 'stale'
        ? 'Report expired'
        : 'No estimate'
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
for (const [i, s] of scenarios.entries()) $('report').add(new Option(s.name, i))
$('report').onchange = () => {
  session.select(Number($('report').value))
  ask('What changed?')
}
$('next').onclick = () => ask('Next report')
document.querySelector('form').onsubmit = (event) => {
  event.preventDefault()
  ask(input.value)
  input.value = ''
}
window.addEventListener('pagehide', () => {
  stop()
  stopListening()
})
toggle()
show(await session.answer('time'))
