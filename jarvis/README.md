# Jarvis: your personal Agentic OS

A personal assistant you can ask **anything**: everyday questions, sums, the weather, recipes, health and money questions, trip plans, workout plans, learning something new, writing, research. It remembers what you tell it, keeps your tasks and priorities, and does bigger jobs in the background while you carry on.

Two front doors, one brain, one shared memory, with **Notion as your second brain**. It follows the architecture in the "Agentic OS: how it works" diagram.

```
 You talk or click ──► Web HUD (browser) ──┐                       ┌─► Tier 1  rules + saved data, no AI, instant
                                           ├─► THE BRIDGE ─► JEV ──┼─► Tier 2  Claude Haiku 5.5, quick answers
 You type in Notion ──► "Ask Jarvis" inbox ┘   (one brain)  router └─► Tier 3  Claude Code or Codex terminal / skills, in the background
                                                 │                          │
                                                 ▼ reads + records          ▼ saves reports
                  THE VAULT (local markdown)  ⇄  NOTION SECOND BRAIN: Profile · Memory · Priorities · Tasks · Daily Notes · Reports · Receipts
```

| Piece | What it is | Where |
|---|---|---|
| **Web HUD** | The main screen: a live orb you talk to, your priorities and tasks, skills, and terminal tabs for background work | `hud/` (served by the Bridge) |
| **Notion second brain** | Your memory, organised in Notion: Profile, Memory (facts you told Jarvis), Priorities, Tasks, Daily Notes, Reports and Receipts. Edit in Notion and Jarvis picks it up within 15 seconds | `bridge/notion-sync.js` |
| **Ask Jarvis (Notion inbox)** | The second front door: type a request in a Notion row, tick **Send**, and the reply appears in the row. Works from the Notion phone app too | the 💬 Ask Jarvis database in Notion |
| **The Bridge** | One local server that takes every request from both front doors and streams the results back to both | `bridge/server.js`, `bridge/brain.js` |
| **JEV router** | Sends each request to the cheapest tier that can handle it: fixed rules first, then a quick model check when unsure | `bridge/router.js` |
| **Tier 1** | Priorities, tasks, notes, "remember that …", a calculator, search, today, receipts, skill packs, switching engines. No AI, answers in milliseconds, costs nothing | `bridge/tiers/tier1.js`, `bridge/calc.js` |
| **Tier 2** | Quick answers on any topic from Claude Haiku 5.5, which knows your profile and the facts you've told it. Searches the web for things that change (weather, prices, scores, news) | `bridge/tiers/tier2.js` |
| **Tier 3** | Real work: starts a Claude Code (or Codex) session in the background, shows each step live, and saves the report to your vault | `bridge/tiers/tier3.js` |
| **Claude ⇄ Codex** | Switch which agent does background work, any time, from either front door or by saying "switch to codex" | the Claude/Codex switch in the HUD |
| **Speech** | Ears and voice. Default: the browser's own (free, nothing to install). Optional: local Whisper + Kokoro servers | `bridge/speech.js` |
| **Connectors** | Gmail, Calendar, Drive and others come from the connectors you add to Claude Code; Tier 3 jobs can use them | see "Connect Gmail and Calendar" below |
| **The Vault** | The local working copy of your memory as plain markdown, which every tier reads. Kept in step with Notion | `vault/` (made on first start from `vault-template/`) |

---

## Set it up (about 10 minutes, no coding)

**You need:** a Mac, Windows or Linux computer, [Node.js 20 or newer](https://nodejs.org) (download the "LTS" installer), and Chrome or Edge for voice.

1. **Install Claude Code** (the background worker). Open Terminal (Mac) or PowerShell (Windows) and run:
   ```
   npm install -g @anthropic-ai/claude-code
   claude
   ```
   Sign in with your Claude account when it asks, then type `/exit`.
2. **Get Jarvis.** Download this folder, open a terminal *inside* the `jarvis` folder, and run:
   ```
   npm install
   npm run setup
   ```
   Setup asks 7 short questions, including connecting Notion (see below). Press Enter to accept each suggestion.
3. **Start it:**
   ```
   npm start
   ```
   Open **http://127.0.0.1:7777** in Chrome or Edge. Click the glowing core (or press Space) and talk.
4. **Tell it about yourself.** Open the 👤 **Profile** page inside your Jarvis page in Notion (or `vault/Memory/Profile.md` if you skipped Notion) and replace the examples with your own details: where you live, what you do, family, interests, diet, how you like answers. Every answer uses this. You can also just say *"remember that …"* any time.

Check that everything is working with `npm run doctor`. It lists anything that still needs fixing.

### Optional: an Anthropic API key
Without one, quick answers run through Claude Code on your Claude plan (about 2 to 4 seconds each). With a key they're a little faster, and unclear requests get routed by a model instead of a fixed default. Easiest: run `ant auth login`. Or create a key at platform.claude.com and paste it during `npm run setup` (it's saved to `.env`, which is never committed).

### Connect Notion (your second brain)
`npm run setup` walks you through it (or run `node bin/jarvis.js notion` any time). It takes about 3 minutes:
1. Go to **notion.so/profile/integrations** → **New integration** → name it *Jarvis* → choose your workspace → Save. Copy the **Internal Integration Secret**.
2. In Notion, create an empty page called **Jarvis**.
3. On that page: **•••** (top right) → **Connections** → add **Jarvis**. Then **•••** → **Copy link**.
4. Paste the secret and the link when setup asks. The secret is saved in `.env`, never in the config.

On the next `npm start`, Jarvis builds this inside your Jarvis page:

| In Notion | What it's for | Who edits it |
|---|---|---|
| 👤 **Profile** | Who you are, where you live, your people, interests and goals. Jarvis reads it before every answer | **You** |
| 🧠 **Memory** | One row per fact you asked Jarvis to remember. Add or delete rows here too | Both |
| 🎯 **Priorities** | One row per priority, ordered by *Rank* | You, or say "my priorities are: …" |
| ✅ **Tasks** | Tick *Done* in Notion or say "done: …" to Jarvis: both stay in step | Both |
| 📅 **Daily Notes** | One page per day; Jarvis adds your notes and a log of what it did | Jarvis (you can add to it) |
| 📄 **Reports** | Every background report as a full Notion page | Jarvis |
| 🧾 **Receipts** | One row per request: tier, engine, time taken | Jarvis |
| 💬 **Ask Jarvis** | Type a request in a new row and tick **Send**. *Status*, *Tier*, *Reply* and, for background work, a *Report* link fill in | You ask, Jarvis answers |

Tip: pin the Jarvis page in Notion's sidebar, and add the Ask Jarvis database to your phone's home screen to use Jarvis away from your desk (your computer must be on with Jarvis running).
The HUD's **Notion** button opens your second brain, and each report in the HUD has an *Open in Notion* link.

---

## Things to say

Anything. Jarvis picks the cheapest way to answer: instant rules, a quick model, or a background job.

| You say | Tier | What happens |
|---|---|---|
| "What are my priorities?" · "What's on today?" · "What are my tasks?" | 1 | Read from your memory, instantly |
| "Add task: renew passport" · "Done: passport" · "Remind me to call mum" | 1 | Updates your tasks (and Notion) |
| "Remember that Priya is allergic to peanuts" · "What do you know about me?" · "Forget peanuts" | 1 | Saved to 🧠 Memory and used in every answer |
| "18% tip on 64" · "15% of 240" · "12 × (3 + 4)" · "square root of 81" | 1 | Built-in calculator, no AI |
| "Note: the plumber comes Tuesday" · "Search: insurance" · "Receipts" | 1 | Daily note, search your vault, today's log |
| "Explain inflation simply" · "Is it safe to eat raw eggs?" · "Translate 'thank you' into Japanese" | 2 | A quick answer that knows you |
| "Give me 5 dinner ideas with paneer" · "How do I get red wine out of a carpet?" | 2 | Practical advice, matched to your profile (e.g. your diet) |
| "What's the weather in Chennai tomorrow?" · "Who won the match last night?" · "Bitcoin price right now" | 2 | Searches the web first, then answers |
| "What's in the news?" · "Summarize today's tech news" | 2 | Reads news feeds (or the web) and groups the stories |
| "Plan a 4-day trip to Lisbon in May" | 3 | Day-by-day itinerary, budget, bookings, saved as a report |
| "Make me a 4-week running plan" · "Meal plan for the week, vegetarian" | 3 | A full plan with a shopping list or schedule |
| "Teach me the basics of investing" · "Help me decide: rent or buy" | 3 | A crash course with a quiz, or a decision with a recommendation |
| "Summarize https://…" | 3 | Reads the page and gives you the key points |
| "Research the best laptop under $1000" · "/deep anything" | 3 | Sourced research report |
| *(in Notion's Ask Jarvis)* any of the above + tick **Send** | any | The reply is written back into the Notion row |

Every request gets a **receipt** (tier, engine, time taken, and whether it searched the web), visible in the HUD's Receipts tab and in `vault/Receipts/`.

For anything medical, legal or financial, Jarvis gives useful general information and says when to see a professional.

## Skills (in `vault/Skills/`)

Skills are recipes for bigger jobs. Say the phrase, or click the skill in the HUD.

| Area | Skill | Say |
|---|---|---|
| Your day | Morning brief | "morning brief", "plan my day" |
| | Weekly review | "weekly review" |
| | Meeting prep | "prep for my meeting with …" |
| | Inbox triage | "triage my inbox" (needs Gmail connected) |
| Travel and events | Trip planner | "plan a trip to …", "itinerary for …" |
| | Event planner | "plan a birthday / dinner party / wedding …" |
| | Gift ideas | "gift ideas for my dad, likes gardening" |
| Health and home | Workout plan | "workout plan", "running plan" |
| | Meal planner | "meal plan", "what should I cook this week" |
| Money | Budget check | "make a budget", "review my spending" |
| | Help me decide | "help me decide", "pros and cons of …" |
| Learning | Learn anything | "teach me how to …", "I want to learn …" |
| | Deep research | "deep research on …" |
| | News digest | "catch me up on …" |
| | Summarize a link | paste any link |
| Work and writing | Write anything | "write a speech / cover letter / blog post …" |
| | Job search | "find me jobs", "job search" |
| | Interview prep | "prep me for my interview with …" |

### Skill packs
Extra skills for particular kinds of work or life, in `skill-packs/`. Add one by saying **"add the student pack"**, or `node bin/jarvis.js add-pack student`. See them with "list packs".

| Pack | Skills |
|---|---|
| `student` | Revision plan, essay feedback, explain it five ways |
| `small-business` | Marketing plan, competitor scan, customer replies |
| `qa-leadership` | Test strategy, release go/no-go, weekly QA status report, AI-in-testing digest, QA job hunt scan |

**Make your own skill:** copy any skill file, change `triggers:` and the instructions. `{{input}}` becomes whatever you said after the trigger, and `{{date}}` becomes today's date. **Make your own pack:** a folder of skill files in `skill-packs/`.

**Run skills on a schedule:** `npm run setup` offers this, or edit `jarvis.config.json`:
```json
"schedules": [
  { "skill": "morning-brief", "at": "07:30", "days": "weekdays" },
  { "skill": "weekly-review", "at": "17:00", "days": "fri" }
]
```

## Connect Gmail and Calendar
Tier 3 runs Claude Code, so it can use any connector you add to Claude Code. Add them with `claude mcp add` (see the Claude Code docs), then allow their tools for background jobs in `jarvis.config.json`:
```json
"tier3": { "allowedTools": ["Read", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch", "mcp__gmail", "mcp__google-calendar"] }
```
A skill can also list extra tools in its own `tools:` line.

## Better voice (optional)
Set `"speech": { "mode": "local" }` and run two local servers with OpenAI-compatible endpoints:
- **Whisper** (ears), for example `speaches` / `faster-whisper-server`, at `http://127.0.0.1:8000/v1/audio/transcriptions`
- **Kokoro** (voice), for example `Kokoro-FastAPI`, at `http://127.0.0.1:8880/v1/audio/speech`

The HUD also has a **wake word** switch: say "Jarvis, what's on today?" without clicking.

## Safety
- The Bridge only listens on your own computer (127.0.0.1). Requests that arrive under another host name or from an unknown website are refused.
- Set `"token": "something-long"` in `jarvis.config.json` to require a password (open the HUD once as `http://127.0.0.1:7777/?token=…`).
- Background jobs can read and write files and search the web, but **can't run shell commands** unless you add `Bash` to `allowedTools`. They're told to change nothing in the vault except new reports. Jobs time out after 20 minutes, and you can stop one from its terminal tab.
- Your API key and Notion secret live in `.env`, which git ignores.
- Jarvis can only see the Notion pages you share with its integration. It works inside your Jarvis page and nowhere else. Requests from the Ask Jarvis inbox go through the same router and tiers as the HUD, so anyone you share that database with can ask Jarvis to do work on your computer. Keep it private.

## For tinkerers
- `npm test` runs the test suite (router, calculator, memory, live-answer routing, skill packs, vault, all three tiers, the HTTP bridge and its security checks, and Notion sync against a fake Notion API in both API versions).
- Live web lookups in quick answers are on by default; set `"quickWeb": false` to turn them off. Add your own news feeds under `"news": { "feeds": [...] }`.
- `node bin/jarvis.js ask "what are my priorities?"` is a third front door, from the terminal. `node bin/jarvis.js packs` and `add-pack <name>` manage skill packs.
- HTTP API: `POST /api/ask {text, source}`, `GET /api/events` (Server-Sent Events), `GET /api/dashboard`, `POST /api/skills/run`, `GET /api/jobs/:id`, `POST /api/jobs/:id/cancel`, `POST /api/engine`, `GET /api/vault/file?path=`, `GET /api/vault/search?q=`, `POST /api/notion/sync` (sync now).
- Notion API version: `2022-06-28` by default; set `"notion": { "apiVersion": "2025-09-03" }` to use Notion's newer data-source API.
- Architecture notes and design decisions: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
