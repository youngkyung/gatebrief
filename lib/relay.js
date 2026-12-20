import { Session } from '../public/session.js'

// Per socket only. A barge-in invalidates work that has not reached the caller.
export function relay(send, close, { session = new Session(), account, phone, call } = {}) {
  let ready = false,
    finished = false
  function finish() {
    if (finished) return
    finished = true
    session.interrupt()
    close()
  }
  return {
    finish,
    async onMessage(raw) {
      if (finished) return
      if (typeof raw !== 'string' || raw.length > 16384) return finish()
      let msg
      try {
        msg = JSON.parse(raw)
      } catch {
        return finish()
      }
      if (!msg || typeof msg.type !== 'string') return finish()
      if (msg.type === 'setup') {
        if (
          ready ||
          !msg.callSid ||
          msg.callSid !== call ||
          msg.accountSid !== account ||
          msg.to !== phone ||
          msg.direction !== 'inbound'
        )
          return finish()
        ready = true
        return
      }
      if (!ready || msg.type === 'error') return finish()
      if (msg.type === 'interrupt') {
        session.interrupt()
        return
      }
      const keypad = msg.type === 'dtmf'
      if (!keypad && (msg.type !== 'prompt' || msg.last !== true)) return
      const input = keypad ? msg.digit : msg.voicePrompt
      if (typeof input !== 'string' || !input.trim()) return
      const answer = await session.answer(input, keypad)
      if (!answer || finished) return
      send(
        JSON.stringify({
          type: 'text',
          token: answer.speech,
          last: true,
          interruptible: true,
          preemptible: true,
        }),
      )
    },
  }
}
