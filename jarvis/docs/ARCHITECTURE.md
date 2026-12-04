# Architecture

## The map

```mermaid
flowchart LR
  you((You talk<br/>or click))
  hud["Web HUD<br/>orb · dashboard · terminal tabs"]
  obs["Notion: Ask Jarvis inbox<br/>type a request · tick Send"]
  cli["Terminal<br/>jarvis ask"]
  speech["Speech<br/>browser voice, or<br/>Whisper = ears · Kokoro = voice"]
  bridge["THE BRIDGE<br/>one brain for both apps<br/>HTTP + live events"]
  jev{{"JEV router<br/>rules → model → default"}}
  t1["Tier 1<br/>rules + saved data<br/>tasks · memory · calculator<br/>no AI · instant"]
  t2["Tier 2<br/>Claude Haiku 5.5<br/>any topic · web search<br/>for live info · news"]
  t3["Tier 3<br/>Claude Code ⇄ Codex terminal<br/>or a skill · background"]
  conn["Connectors<br/>Gmail · Calendar · Drive · web"]
  vault[("THE VAULT: shared memory<br/>Profile · Facts · Daily · Reports · Conversations · Receipts · Skills")]
  packs["Skill packs<br/>student · small business · QA"]
  sched["Scheduler<br/>skills at set times"]

  you --> hud & obs & cli
  hud <-->|hear + speak| speech
  hud & obs & cli --> bridge
  notion[("NOTION SECOND BRAIN<br/>Profile · Memory · Priorities · Tasks<br/>Daily Notes · Reports · Receipts")]
  vault <-->|mirrored every 15 s| notion
  bridge --> jev
  jev --> t1 & t2 & t3
  t3 --> conn
  t3 -->|saves reports| vault
  bridge <-->|reads + records| vault
  sched --> t3
  packs -->|add the … pack| vault
```

## How a request flows

1. A front door sends `POST /api/ask {text, source}`.
2. The Bridge broadcasts `heard` over Server-Sent Events to every open HUD, so a question asked from Notion appears live on screen too. Notion requests arrive by polling: every 15 seconds the Bridge looks for Ask Jarvis rows with *Send* ticked and an empty *Status*, marks them *Working*, and writes the reply back.
3. **JEV** decides the tier:
   - *Rules first.* About 25 patterns cover the everyday Tier 1 commands (tasks, priorities, "remember that …", sums), links (sent to the summarize-link skill), skill trigger phrases, and clear "real work" or "quick question" wording. Questions whose answer changes day to day (weather, prices, scores, "latest", "near me") are marked *fresh*. This is instant, free and predictable.
   - *Model second.* Only when no rule matches, and only with an API key, Claude Haiku 5.5 picks a tier and a skill.
   - *Default last.* Short requests go to Tier 2, long ones to Tier 3.
   - `/quick` and `/deep` override all of this.
4. The tier runs. Tier 2 streams `delta` events, so the answer types out live; for *fresh* questions it searches the web first (the API's web search tool, or Claude Code's WebSearch when there's no API key). Tier 3 replies "On it" straight away, then streams `job` and `log` events into terminal tabs and announces `finished` when the report is saved.
5. The Bridge writes the conversation to `Conversations/`, a one-line receipt to `Receipts/`, and any change (tasks, priorities, reports) to the vault, then broadcasts `changed` so dashboards refresh.

## Tier 3 workers, in fallback order

| Worker | When it's used | How |
|---|---|---|
| Claude Code | engine = claude (default), `claude` installed | `claude -p … --output-format stream-json --allowedTools …`, run inside the vault folder. Each tool call shows in the terminal tab |
| Codex | engine = codex, `codex` installed | `codex exec --sandbox workspace-write --output-last-message …` |
| Claude Opus 5.5 over the API | neither CLI is installed but an API key is set | Streams with web search and web fetch, server-side refusal fallback, and `pause_turn` continuation |

Switching engines falls through to the other CLI if the chosen one isn't installed, so a request never fails just because of the switch position.

## Design decisions

- **Notion as the second brain, markdown as the working copy.** Notion is where you read and organise everything, from any device. The local markdown vault is what the tiers and the Claude Code workers actually read: fast, offline-safe, and plain files an agent can open without an API. `bridge/notion-sync.js` keeps the two in step through one serial queue, so a push and a pull never collide.
- **Clear ownership, so syncing can't fight.** Notion owns Profile, Memory, Priorities and Tasks (pulled every poll, Notion wins). Jarvis owns Daily Notes, Reports and Receipts (pushed as they happen). A local change still waiting to reach Notion blocks the pull that would overwrite it, and changes that fail to send (Notion offline, rate limits) are retried on the next good poll.
- **A Notion database as a front door.** Notion has no plugin system, so the front door is a database: one row per request, with a *Send* checkbox so half-typed requests are never picked up. It works on the Notion phone app with nothing extra to install.
- **Both Notion API styles.** `2022-06-28` (default) and the newer `2025-09-03` data-source API are both supported and tested, chosen by `notion.apiVersion`.
- **A general assistant, not a niche one.** Nothing in the core assumes a job or field. What makes it yours is data: the Profile, the facts you ask it to remember, and the skills you add. Field-specific skills live in optional packs, so the starter set stays useful to anyone.
- **Facts are separate from the Profile.** The Profile is a page you write; facts are one-line things you say in passing ("remember that …"). Keeping them as rows means they can be added, listed and forgotten one at a time, from Jarvis or from Notion.
- **Web search only when it matters.** Quick answers search the web only for questions that change over time, so most answers stay fast and cheap. If the account can't use web search, Jarvis answers without it rather than failing. `quickWeb: false` turns it off.
- **A calculator in Tier 1.** Sums, percentages and tips are answered by a small parser (no `eval`), exactly and instantly, instead of asking a model to do arithmetic.
- **Rules before models.** Most of what a personal assistant hears ("add a task", "what are my priorities") needs no AI. Answering those from files keeps them instant, free, private and right every time. The receipts make the split visible.
- **Server-Sent Events, not WebSockets.** One-way live updates are all the HUD needs, SSE works in every browser with no library, and it reconnects on its own.
- **No build step, one dependency.** The Bridge needs only Node and the Anthropic SDK; Notion is reached with plain `fetch`. The HUD is plain JavaScript files, so there's nothing to compile and little that can break on a non-developer's machine.
- **Quick answers without an API key.** If there's no key, Tier 2 runs Claude Code with Haiku and no tools (about 2 to 4 seconds), so someone with only a Claude subscription gets every tier.
- **Background jobs are fenced in.** No shell by default, the vault is the working folder, a 20-minute timeout, a concurrency limit of 2, and a stop button.
- **Localhost-only, with DNS-rebinding and origin checks**, plus an optional token.

## Not built (yet)

- **OpenAI Live (realtime voice).** The diagram shows it as a second voice path. It's left out because it needs an OpenAI account and key, and the browser voice plus optional Whisper/Kokoro already cover hearing and speaking. It would fit as another speech provider in `bridge/speech.js`, behind the same `/api/speech/*` endpoints.
- **Phone access.** The Bridge listens only on your computer. To use it from a phone, put it behind a private network such as Tailscale and set a token. Don't expose it to the internet.
