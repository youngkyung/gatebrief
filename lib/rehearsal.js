import { Session, greeting } from '../public/session.js'

// Opt-in rehearsal for the trial Console. This endpoint cannot make outbound calls.
// URLs contain only a fictional report index, topic and turn count.
export const rehearsalPath =
  /^\/rehearsal\/([0-5])\/(change|gate|ticket|boarding|evidence)\/([0-7])$/

export async function gather(origin, match, fields, escapeXml) {
  const session = new Session()
  session.select(Number(match[1]))
  session.lastTopic = match[2]
  const turn = Number(match[3])
  const input = fields.Digits || fields.SpeechResult
  const speech = input
    ? (await session.answer(input, Boolean(fields.Digits))).speech
    : greeting
  const say = '<Say language="en-US">' + escapeXml(speech) + '</Say>'
  const next = [origin, 'rehearsal', session.index, session.lastTopic, turn + 1].join('/')
  const body = turn === 7
    ? say
    : '<Gather input="speech dtmf" numDigits="1" speechTimeout="auto" timeout="7" language="en-US" method="POST" action="' +
      next + '">' + say + '</Gather>'
  return '<?xml version="1.0" encoding="UTF-8"?><Response>' + body + '<Hangup/></Response>'
}
