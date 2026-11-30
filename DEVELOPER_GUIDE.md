# Nuance Desk — Developer Handover & Architecture Guide

**Project:** Nuance Desk  
**Developer credit:** MR FOX  
**Platform:** Windows 10/11 desktop (Electron)  
**Integration:** Nuance Live API + LiveKit WebRTC  
**Status:** Initial working scaffold / integration prototype  
**Last reviewed:** 30 November 2026

This file is the single source of project context for a future developer or coding AI. Read it before editing. Preserve the security boundaries and the Nuance API contract described below. Do not invent undocumented API fields or claim a feature works until it has been tested against a real Nuance account.

---

## 1. Product purpose

Nuance Desk is a lightweight Windows desktop interface for talking to a real-time Nuance AI persona while optionally sharing a monitor or application window. The user can:

- Configure their own Nuance API key inside Settings.
- Keep the API key out of renderer code and encrypt it locally.
- Store optional private assistant context encrypted locally and add it only to the session prompt.
- Select one of Nuance's supported persona IDs: `sam`, `sonia`, or `mira`.
- Edit each persona's `personality.system_prompt` independently.
- Set expressiveness from 0 to 2.
- Start and end live voice sessions.
- Mute/unmute their microphone.
- Select a webcam, screen, or window as the optional video input.
- Preview and stop the active camera or display capture.
- View the remote persona video and audio, session state, and transcript events.
- Pop out the live AI stage into a compact window and optionally keep it above other windows.
- Read the developer documentation from the app.

The UI uses a dark charcoal/navy theme with orange-red accents. Keep the UI polished, compact, accessible, and practical. Developer attribution must remain visible as **Developed by MR FOX**. Do not imply that this app is an official Nuance product.

## 2. Tech stack

- Electron main process: `src/main.cjs`
- Context bridge: `src/preload.cjs`
- Renderer: vanilla ES modules in `public/`
- Local backend: Express, bound to `127.0.0.1` on an OS-selected random port
- Realtime media: `livekit-client`
- Styling: `public/style.css`
- No React build step and no cloud service owned by this app

### Start and build

```powershell
npm install
npm start
npm run dist
```

Installer output is in `release/`. Use Node.js 20 LTS or later. Before distributing a production build, verify the Electron and LiveKit versions, sign the installer if desired, and test on a clean Windows account.

## 3. Project file map

| File | Responsibility |
|---|---|
| `package.json` | Dependencies, scripts, electron-builder Windows packaging |
| `src/main.cjs` | Electron window, secure storage, IPC, Express routes, permissions, display picker |
| `src/preload.cjs` | Exposes only specific IPC functions to renderer |
| `public/index.html` | Studio, persona editor, settings and docs screens |
| `public/style.css` | Theme, responsive layout and controls |
| `public/motion.css` | Capture controls, restrained motion and reduced-motion support |
| `public/app.js` | Renderer state, token flow, polling, LiveKit, camera and display capture |
| `README.md` | Install/run instructions |
| `DEVELOPER_GUIDE.md` | This handover |

## 4. API key and security model

### Never expose the API key

Nuance uses two credentials:

- API key: `nk_…`, secret, server-side only.
- Session token: `st_…`, short-lived and single-use to start one conversation.

The key is saved only through the Settings UI. Renderer calls `window.desktop.saveKey(key)`. The preload forwards that call to Electron main. Main uses Electron `safeStorage.encryptString()` and writes the encrypted bytes to:

```text
app.getPath('userData')/settings.enc
```

The main process decrypts the file only when a backend route needs the key. Never add a route that returns the key, log it, put it in `localStorage`, write it into `public/`, or hardcode it in this repository. The UI only receives a configured/not-configured status.

If `safeStorage.isEncryptionAvailable()` is false, key save must fail closed. Do not silently fall back to plaintext. `settings.enc` is per Windows user profile and must not be copied into a public build or source-control repository.

The optional `privateAssistantContext` value is stored in the same encrypted settings file. The Settings UI can read, update, and clear it through narrow preload IPC; the renderer never receives the API key. The local backend appends the context to the selected persona prompt when it creates a Nuance session token. The text is not embedded in source or release assets, but it is sent to Nuance as part of the session prompt. Do not log it or include it in public bug reports.

### Local HTTP server

Express binds to `127.0.0.1`, not `0.0.0.0`, on a random port. Keep it local-only. Consider adding an unguessable per-launch CSRF token or strict Origin checks before exposing more state-changing routes. Avoid adding remote debugging or broad IPC.

### End-user identifier

Prototype currently uses `local-windows-user`. Nuance docs recommend `end_user_id` on every token, as a stable pseudonymous identifier using allowed characters only (letters, digits, `_ . : -`, up to 128 chars). For a multi-user product, derive a stable hash of an internal user ID. Do not use email, a person's name, or sensitive data.

## 5. Nuance Live session contract

Base URL:

```text
https://api.nuancelabs.ai
```

### Step A — mint a token (server only)

`POST /session-tokens`

Headers:

```text
Authorization: Bearer nk_…
Content-Type: application/json
```

Current body created by `src/main.cjs`:

```json
{
  "personality": {
    "persona_id": "mira",
    "system_prompt": "You are Mira, ..."
  },
  "expressiveness": 1,
  "end_user_id": "local-windows-user",
  "interface_setup": {
    "video": { "input": { "camera": true } },
    "runtime_tools": { "end_call": true }
  }
}
```

Supported persona IDs documented by Nuance are `sam`, `sonia`, `mira`. The persona ID controls the face/voice; the system prompt gives the AI its name, role and behaviour. `expressiveness` must be a number from 0 to 2. The session token fixes prompt/persona/settings at mint time. Changing the editor after starting a session affects the next session only.

The UI asks the user for a prompt and passes it as plain text. Nuance's safety/prompt review applies. Nuance Live currently supports English speech only; prompts requesting other languages may be refused. Do not encourage prompts that ask the persona to impersonate a real person, collect secrets, or provide medical/legal/financial advice.

The token response can include `warnings`. Preserve and display them; they can identify tools or settings the session will run without.

### Step B — create a conversation

`POST /conversation` with bearer `st_…` and JSON body such as:

```json
{ "timezone": "Europe/London" }
```

The response contains a conversation `id`. One session token starts one conversation within 60 seconds. Mint a fresh token for every new session.

Handle at least these errors:

- `401 not_authenticated`: mint a fresh token.
- `403 legal_required`: accept Nuance's developer agreement and acceptable-use policy on the platform.
- `403 legal_blocked`: Nuance is not available in the user's region.
- `403 policy_curfew`: pause new sessions for the stated retry time.
- `409 concurrency_limit`: end an active conversation or wait.
- `429 credits_spent`: wait for account credit renewal.
- `429 capacity_unavailable`: retry as Nuance docs permit; a token is reusable only while unused and younger than 60 seconds.
- `429 start_limit`: respect `retry_after_seconds`.
- `503 busy`: retry after the stated time (3 seconds if absent).

### Step C — keep the events route alive

Poll:

```text
GET /conversation/{id}/events?after={lastEventId}
Authorization: Bearer st_…
```

This is a long-poll endpoint, held open for up to about 20 seconds. Keep one request active and poll again immediately after it returns. Advance `after` to the `id` of every event, including unknown event types. The events route itself helps keep the session alive; do not stop polling while the call is active.

Relevant route events:

- `preparing`: persona runtime is preparing.
- `admitted`: includes `livekit_url` and LiveKit `token`; join the room.
- `started`: the persona session has started.
- `ended`: session is over; inspect `reason`.

If the user cancels before `admitted`, call `POST /conversation/{id}/abandon` with the session token and an empty body (`Content-Length: 0`).

### Step D — join LiveKit and publish audio/video

Use `livekit-client`:

```js
const room = new Room({ adaptiveStream: true, dynacast: true });
await room.connect(livekitUrl, livekitToken);
```

Publish microphone audio with echo cancellation enabled. Nuance docs explicitly warn that echo cancellation is important to prevent the AI hearing its own voice through speakers.

The `nuance_live` topic carries JSON event messages. Send reliable data packets, for example:

```js
await room.localParticipant.publishData(
  new TextEncoder().encode(JSON.stringify({ type: 'response.create' })),
  { reliable: true, topic: 'nuance_live' }
);
```

Subscribe to the room's data event and filter topic `nuance_live`. The SDK/docs use the same event names for the Nuance Live interface.

To close a running session, send `{ "type": "session.close" }` over the topic and disconnect the LiveKit room. The server events route will also eventually report `ended`.

## 6. Camera and screen/window video

The Live Studio offers a selectable webcam and an in-app screen/window picker. The controls are enabled only after a LiveKit session is connected. Camera permission is requested only when the user starts the camera. The capture picker lists Electron desktop sources with thumbnails; capture begins only after the user selects a source and confirms.

Electron's `session.defaultSession.setDisplayMediaRequestHandler()` must receive a `DesktopCapturerSource` for `getDisplayMedia()` to resolve. The renderer asks the main process to validate the selected source ID, then calls `navigator.mediaDevices.getDisplayMedia()` in direct response to the user's confirmation. The main process re-resolves that source ID and grants only that source. Do not silently select the first monitor or capture before an explicit user action.

The camera and screen/window are mutually exclusive video inputs. Both tracks are published as the room's camera source because the documented Nuance interface exposes a camera video input and does not specify a separate screen-share source:

```js
room.localParticipant.publishTrack(videoTrack, {
  source: Track.Source.Camera,
  name: 'desktop-screen'
});
```

Token creation sets `interface_setup.video.input.camera` to `true` so the user-selected camera or desktop video can be sent to the session. This enables the documented camera input; it does not prove that every Nuance deployment interprets shared screen content as intended. The UI must retain this compatibility caveat unless screen understanding is verified against a real account and changing on-screen content.

Stop and unpublish a capture when the user stops it, the source ends, or the session ends. Keep the preview muted and local. Do not add a silent capture fallback or claim the persona can see desktop content without a real-service check.

## 7. Transcript and event handling

Renderer currently handles:

- `session.output_transcript.delta`: append persona transcript text.
- `session.input_transcript.delta`: append user transcript text.
- `session.output_audio.done`: marks the end of a spoken AI reply (do not wait for `response.done` to know the persona finished speaking).
- `session.started`: update UI to connected.
- `session.closed`: reflect closure reason.
- `error`: show the event's error code/message without terminating the call unless the session actually closes.

Nuance Live does not emit `response.*` events for the persona's own spoken reply. Backend delegation events can be nested under `response.event`; do not confuse those with spoken response completion.

Unknown events should be ignored safely, not treated as fatal. If you add more event support, consult the current server/client events docs first.

## 8. Personas and prompt editor

Persona options:

| ID | Documented description |
|---|---|
| `sam` | Default; Sam and Mira share a voice |
| `sonia` | Sonia has her own voice |
| `mira` | Sam/Mira shared voice |

Each prompt is saved in renderer memory for this app run in the initial prototype. To persist persona prompts across app restarts, add a separate local settings file with prompt-only data (no API key), validation, import/export and reset-to-default controls. The API key must continue to be stored separately through `safeStorage`.

Prompt guidance:

- Explicitly name the persona in `system_prompt` (the `persona_id` does not name it).
- Define its role, voice/tone, scope, boundaries and facts.
- Keep spoken responses short and natural.
- Give it permission to say it does not know.
- Avoid unsupported non-English-language instructions; Nuance docs state English only.

## 9. UI requirements / design system

Current screens:

1. **Live Studio:** AI video stage, status, start/end, mic, webcam selection, screen/window picker, local video preview, transcript, persona selector, prompt preview, compact pop-out and always-on-top controls.
2. **Personas & Prompts:** persona cards, ID, editable prompt, expressiveness slider and save action.
3. **Settings:** API key entry, secure save/remove, private assistant context, key configured status and API endpoints.
4. **Developer Docs:** short in-app architecture summary with link to official docs.

Compact mode resizes the existing Electron window without moving the active LiveKit renderer or media stream. Main-process IPC restores the prior window size and controls `setAlwaysOnTop`; renderer CSS hides secondary panels while keeping the video stage, speech caption, and session controls visible.

Visual style: dark navy/charcoal surfaces, subtle borders, warm orange/red gradient for primary actions, readable small labels, clear active/disabled states, restrained motion, and reduced-motion support. Do not replace clear controls with decorative icons alone. Ensure keyboard focus, screen-reader labels and sensible scaling if making a major UI revision.

## 10. Error handling and diagnostics

Keep user-facing messages concise and safe. Never show or log the API key or session token. Log only status/code/request IDs and non-secret diagnostic context. Important troubleshooting:

- API key invalid/revoked: create a new key in the Nuance platform and replace it in Settings.
- `legal_required`: sign into the platform with the key-owning account and accept the required agreements.
- Persona preparation can take around 30 seconds.
- Browser/Electron media permission failure: check Windows microphone/camera privacy settings and app permission.
- AI hears itself: use headphones or verify echo cancellation.
- No sound: ensure remote audio tracks are attached and Windows output device is active.
- Events route must remain polled; a stopped poll can cause the conversation to be abandoned.
- API capacity is shared and a conversation may be refused or end early.
- Nuance preview API routes/events may change before 1.0.

A future diagnostics page should expose connection stage, API status/code, `request_id`, LiveKit connection state, last event time and media permissions, while redacting all credentials.

## 11. Known prototype limitations / next improvements

- Screen capture uses the documented camera input because no distinct Nuance screen-share contract is documented; validate screen understanding with Nuance before marketing it as confirmed.
- No account login or multi-user identity system. The prototype uses one local pseudonymous ID.
- Persona prompts are not yet persisted between launches.
- Transcript currently appends streamed deltas; it could improve by separating user/AI turns and handling transcript completion events.
- API request retry/backoff can be improved for transient event-poll errors and `capacity_unavailable`.
- A session timeout/cleanup manager and process-crash recovery should be added.
- The first prototype does not include a complete automated test suite.
- CDN ESM dependency is used by the renderer. For production, bundle and pin dependencies locally to avoid runtime dependency on a CDN; verify CSP and packaging.
- Test on Windows 10 and 11, different DPI scales, multi-monitor setups, microphone devices, and network restrictions.
- Add a “Test API key” action and optional usage page using the Nuance usage endpoint only after reviewing its current schema.
- Add export/import of persona prompt profiles. Never include API keys in exports.

## 12. Official documentation references

Use the current official documentation as the authority; this handover is an implementation note, not a replacement for it.

- Overview: https://docs.nuancelabs.ai/
- API keys and session tokens: https://docs.nuancelabs.ai/keys-and-tokens
- Connect / LiveKit lifecycle: https://docs.nuancelabs.ai/connect
- JavaScript SDK: https://docs.nuancelabs.ai/js-sdk
- Personas: https://docs.nuancelabs.ai/personas
- Personality prompts: https://docs.nuancelabs.ai/personality
- Delegation and tools: https://docs.nuancelabs.ai/delegation
- Server events: https://docs.nuancelabs.ai/server-events
- Client events: https://docs.nuancelabs.ai/client-events
- Limits and errors: https://docs.nuancelabs.ai/limits-and-errors
- Safety: https://docs.nuancelabs.ai/safety
- API reference: https://docs.nuancelabs.ai/reference/api

## 13. Instructions to future coding AIs

Before changing code:

1. Read this entire file and `README.md`.
2. Inspect the actual current code; do not assume the docs and implementation are identical.
3. Consult current Nuance docs for any API/event/field change.
4. Preserve the API-key security boundary: secret key in Electron main only; renderer receives a one-use session token only.
5. Preserve user-initiated microphone, camera and screen capture, clear permission prompts and cleanup.
6. Do not invent Nuance endpoints, fields, persona IDs or event names.
7. Do not claim screen-content understanding until tested against the real service.
8. Keep MR FOX developer credit and the independent-project disclaimer.
9. Update this guide whenever architecture, dependencies, API flow, storage or feature behaviour changes.
10. Run `npm install` and `npm start` / `npm run dist` where the environment permits, and report tests honestly.

**Developer credit:** MR FOX.
