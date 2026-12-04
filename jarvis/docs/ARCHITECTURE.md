# Architecture

## The map

```mermaid
flowchart LR
  you((You talk<br/>or click))
  hud["Web HUD<br/>orb · dashboard · terminal tabs"]
  obs["Obsidian plugin<br/>orb · dashboard · terminal tabs"]
  cli["Terminal<br/>jarvis ask"]
  speech["Speech<br/>browser voice, or<br/>Whisper = ears · Kokoro = voice"]
  bridge["THE BRIDGE<br/>one brain for both apps<br/>HTTP + live events"]
  jev{{"JEV router<br/>rules → model → default"}}
  t1["Tier 1<br/>rules + saved data<br/>no AI · instant"]
  t2["Tier 2<br/>Claude Haiku 5.5<br/>quick answers · news"]
  t3["Tier 3<br/>Claude Code ⇄ Codex terminal<br/>or a skill · background"]
  conn["Connectors<br/>Gmail · Calendar · Drive · web"]
  vault[("THE VAULT: shared memory<br/>Memory · Daily · Reports · Conversations · Receipts · Skills")]
  sched["Scheduler<br/>skills at set times"]

  you --> hud & obs & cli
  hud <-->|hear + speak| speech
  obs <-->|hear + speak| speech
  hud & obs & cli --> bridge
  bridge --> jev
  jev --> t1 & t2 & t3
  t3 --> conn
  t3 -->|saves reports| vault
  bridge <-->|reads + records| vault
  sched --> t3
```

## How a request flows

1. A front door sends `POST /api/ask {text, source}`.
2. The Bridge broadcasts `heard` over Server-Sent Events to **every** open front door, so a question asked in Obsidian appears live in the HUD, and the other way round.
3. **JEV** decides the tier:
   - *Rules first.* About 20 patterns cover the everyday Tier 1 commands, skill trigger phrases, and clear "real work" or "quick question" wording. This is instant, free and predictable.
   - *Model second.* Only when no rule matches, and only with an API key, Claude Haiku 5.5 picks a tier and a skill.
   - *Default last.* Short requests go to Tier 2, long ones to Tier 3.
   - `/quick` and `/deep` override all of this.
4. The tier runs. Tier 2 streams `delta` events, so the answer types out live. Tier 3 replies "On it" straight away, then streams `job` and `log` events into terminal tabs and announces `finished` when the report is saved.
5. The Bridge writes the conversation to `Conversations/`, a one-line receipt to `Receipts/`, and any change (tasks, priorities, reports) to the vault, then broadcasts `changed` so dashboards refresh.

## Tier 3 workers, in fallback order

| Worker | When it's used | How |
|---|---|---|
| Claude Code | engine = claude (default), `claude` installed | `claude -p … --output-format stream-json --allowedTools …`, run inside the vault folder. Each tool call shows in the terminal tab |
| Codex | engine = codex, `codex` installed | `codex exec --sandbox workspace-write --output-last-message …` |
| Claude Opus 5.5 over the API | neither CLI is installed but an API key is set | Streams with web search and web fetch, server-side refusal fallback, and `pause_turn` continuation |

Switching engines falls through to the other CLI if the chosen one isn't installed, so a request never fails just because of the switch position.

## Design decisions

- **Plain markdown as the database.** You can read, edit, sync and back up everything with tools you already have, and Obsidian is just a nicer window onto the same files. No database to break.
- **Rules before models.** Most of what a personal assistant hears ("add a task", "what are my priorities") needs no AI. Answering those from files keeps them instant, free, private and right every time. The receipts make the split visible.
- **Server-Sent Events, not WebSockets.** One-way live updates are all the front doors need, SSE works in browsers and in Obsidian with no library, and it reconnects on its own.
- **No build step, one dependency.** The Bridge needs only Node and the Anthropic SDK. The HUD and the plugin are plain JavaScript files, so there's nothing to compile and little that can break on a non-developer's machine.
- **Quick answers without an API key.** If there's no key, Tier 2 runs Claude Code with Haiku and no tools (about 2 to 4 seconds), so someone with only a Claude subscription gets every tier.
- **Background jobs are fenced in.** No shell by default, the vault is the working folder, a 20-minute timeout, a concurrency limit of 2, and a stop button.
- **Localhost-only, with DNS-rebinding and origin checks**, plus an optional token.

## Not built (yet)

- **OpenAI Live (realtime voice).** The diagram shows it as a second voice path. It's left out because it needs an OpenAI account and key, and the browser voice plus optional Whisper/Kokoro already cover hearing and speaking. It would fit as another speech provider in `bridge/speech.js`, behind the same `/api/speech/*` endpoints.
- **Phone access.** The Bridge listens only on your computer. To use it from a phone, put it behind a private network such as Tailscale and set a token. Don't expose it to the internet.
