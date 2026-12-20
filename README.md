# GateBrief

**“Has my departure changed?”** Choose a flight at Oslo Airport and ask in English. GateBrief reads back the time difference, the revised date and the current gate when available. It is an independent voice project for the Twilio Voice AI Hackathon, Track 1.

[Try Oslo departures](https://youngkyung.github.io/gatebrief/) · [Try six fictional cases](https://youngkyung.github.io/gatebrief/#sample)

## Oslo departures

[Flight data from Avinor.](https://www.avinor.no/) The browser opens a public airport departure board. Choose a flight, then ask “When do we leave?”, “Which gate?” or “How recent is that?”. The first suggestion prioritizes a revised estimate when one is available. The board shows Oslo local time and its own update time. Each selection stays tied to the same flight, route and original departure instant.

The separate board service caches a fixed public feed at each edge for three minutes. A visible browser checks at three-minute intervals. The timestamp belongs to the board as a whole. An explicit estimate is required to calculate a delay. A flight with only a schedule is labeled **Schedule only**. Unknown statuses, missing matches and expired boards cannot supply an active estimate. A cancellation or confirmed departure clears the gate. Practice data appears only when you select it.

No passenger identity, reservation, private airline account or booking reference is needed. The feed covers a rolling window of direct departures from Oslo and can change between visits. Check the airport or airline for boarding decisions. GateBrief is independent of Avinor and the airlines.

I also made [hi lobby for iPhone](https://apps.apple.com/app/hi-lobby/id6836755042) to scan tickets and track flights. GateBrief has its own code and uses no app data.

## Practice with a fictional ticket

A sample ticket for **GB 214** from New York to Los Angeles makes the following cases repeatable. Each caller has a separate session.

| Ask | Phone key | Listen for |
| --- | --- | --- |
| “Has my departure time changed?” | 1 | A 35-minute delay across midnight, including the new date |
| “Which gate?” | 2 | Terminal 4, gate B17, compared with B12 on the ticket |
| “Read my ticket.” | 3 | The original time and gate, explicitly labeled |
| “How recent is that?” | 4 | Report age and local observation time |
| “Can I arrive late?” | 5 | A departure delay cannot establish a boarding cutoff |
| “Next report.” | 6 | A smaller delay, a missing gate, cancellation, an expired report, then on-time service |
| “Say that again.” | 9 | A fresh check of the previous topic |
| “Start over.” | * | Return to the fictional New York flight |

## Run locally

Install Node 22.13 or newer, with npm. Run `npm ci`, `npm test`, then `npm run dev`. Open the local URL printed by Wrangler. No credentials are needed for the browser demo or tests. Use a question chip, type, or enable the microphone in a compatible browser. The browser can use its own speech provider. Avoid speaking personal details.

The browser shares the phone agent's session and decision code. Its speech controls use browser APIs. It does not initiate a telephone call. The test suite exercises an actual local HTTP and WebSocket connection with synthetic Twilio-shaped messages signed by the Twilio SDK. A live Twilio call requires the setup below.

## Phone architecture

```mermaid
flowchart LR
  A[Phone] --> B[Twilio Voice]
  B -->|Signed POST| C[Worker /voice]
  C -->|TwiML| D[ConversationRelay]
  D <-->|Signed WSS and turns| E[Per-call session]
  E --> F[English intent model]
  F --> G[Ticket and report check]
  H[Oslo departures, sample or authorized feed] --> G
  G -->|Spoken answer| D
```

- Recognition and synthesis run through [ConversationRelay](https://www.twilio.com/docs/voice/conversationrelay/onboarding). Partial prompts are ignored. A caller interruption or a later turn suppresses late speech. An in-progress public board request can serve a later question on the same call.
- A labeled English corpus trains a small nearest-neighbor intent model at module initialization. It uses weighted word and phrase overlap with a confidence floor. Explicit rules handle common transcription errors, unsupported requests and boarding questions. Numbers come from validated data and arithmetic. No separate language model key is needed.
- Match the flight, both airports and the original departure instant. Choose the newest matching report by event time. Keep the printed schedule separate. Suppress old, contradictory or missing estimates. Report age must be under 15 minutes. Compute elapsed minutes in UTC and speak the calendar date in the origin time zone.
- The app does not record audio or persist prompts, passenger data or call state. Twilio and browser speech providers may process audio and metadata under their own policies. Keep provider logs private. Each session follows one selected departure at a time. GateBrief cannot authenticate travelers, change bookings or confirm boarding windows.

## Provision the phone channel

1. Use a voice-capable Twilio number and an account with ConversationRelay enabled. Follow the [official onboarding guide](https://www.twilio.com/docs/voice/conversationrelay/onboarding) and review applicable terms and costs. Hosted voice service may incur charges.
2. In a separate Cloudflare Workers account or deployment, set a unique Worker name in `wrangler.jsonc`. Run `npm run deploy` only when ready. The server refuses calls until configured.
3. Set the following values with `npx wrangler secret put NAME` in that deployment. Never paste credentials into code, issues, recordings, or a repository.

| Binding | Value |
| --- | --- |
| PUBLIC_ORIGIN | The exact HTTPS origin without a trailing slash |
| TWILIO_ACCOUNT_SID | Account that owns the number |
| TWILIO_AUTH_TOKEN | Account auth token used by the official webhook validator |
| TWILIO_NUMBER | The inbound Twilio number in E.164 format |

4. Configure the number's incoming Voice webhook as HTTP POST to `https://YOUR-HOST/voice`. Keep the default account-token webhook signing configuration. The Worker validates the request and returns a call-specific WSS URL. The upgraded connection is also signature checked. It must present the same account, call, number and inbound direction in the setup message.
5. Call the number, interrupt a response, try the questions above and test the keypad. Configure usage alerts and review local consent requirements before opening access. This service never dials out.

### Choose a data source for the call

The included voice configuration sets `OSLO_LIVE=1`. Keep the [companion board](https://youngkyung.github.io/gatebrief/) visible with its linked [Flight data from Avinor.](https://www.avinor.no/) credit. Say the flight code by itself or press 1 for a featured departure. If your choice has more than one match, the agent asks you to choose again. After selection press 1 for departure, 2 for gate or 4 for board age. Press 8 to choose another Oslo departure or star for the fictional cases. The phone and browser selections are independent.

The airport adapter is separately deployable with `npx wrangler deploy --config wrangler.board.jsonc`. Use a unique deployment name, update `boardURL` in `public/departures.js` and the allowed host in `public/_headers` if you host your own copy. Review the [source terms](https://partner.avinor.no/en/services/flight-data/) and retain the visible credit next to the data. The only upstream request is a fixed Oslo board query. Flight choices and questions stay out of it.

### Optional trial rehearsal

Twilio's [trial guide](https://www.twilio.com/docs/usage/trials/try-out-voice) limits calls to verified numbers and blocks ConversationRelay and Stream. If custom inbound TwiML is available, set `TRIAL_REHEARSAL=1` to enable the signed, turn-based Gather/Say handler. It accepts up to eight turns. Use the linked Oslo board alongside the call. A trial rehearsal cannot establish that judges can dial in.

Use the assigned trial number and an inbound POST. The custom TwiML editor can start the call with this example after substituting the deployed host.

```xml
<Response>
  <Gather input="speech dtmf" numDigits="1" method="POST" action="https://YOUR-HOST/rehearsal/oslo/change/0">
    <Say>GateBrief. Flight data from Avinor. Say a flight code from the Oslo board or press one. For a fictional case, press star.</Say>
  </Gather>
</Response>
```

The action URL holds the public flight code, destination, scheduled time, board timestamp, topic and turn number. The handler checks the exact flight and drops older reports. It never includes the caller's speech or phone number in the action URL. Use `/rehearsal/0/change/0` to start with practice cases. Press 8 to return to Oslo.

### Optional single-flight feed

To use a separate authorized feed, set `OSLO_LIVE=0` and configure both `PUBLIC_TRIP` as JSON and `BOARD_URL` as a fixed HTTPS endpoint. Optionally configure `BOARD_KEY` for bearer authentication. No caller input is forwarded. Redirects are refused, responses are capped at 64 KiB and the timeout is 1.8 seconds. Each factual board question fetches new reports. A failed fetch never switches to sample data. With Oslo mode off and no custom feed, the phone uses the fictional cases. The browser keeps both of its modes.

Trip format

```json
{"flight":"GB214","from":"JFK","to":"LAX","zone":"America/New_York","scheduled":"2027-01-20T04:40:00Z","gate":"B12","terminal":"4"}
```

Expected JSON array, shown with example timestamps

```json
[{"flight":"GB214","from":"JFK","to":"LAX","scheduled":"2027-01-20T04:40:00Z","reported":"2027-01-20T03:08:00Z","estimated":"2027-01-20T05:15:00Z","gate":"B17","terminal":"4","status":"delayed"}]
```

Use explicit UTC offsets or Z. The scheduled and estimated instants have minute precision. Provide real report timestamps and full snapshots. Supported states are scheduled, delayed, cancelled, departed and arrived. Only a display code of up to five alphanumeric characters is read for gates or terminals. Use null for missing values.

## License

[MIT](LICENSE) covers the original code and assets. Third-party flight data, dependencies and hosted services retain their own terms.
