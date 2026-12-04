# Welcome to your Jarvis vault

This folder is Jarvis's **working memory** on your computer: plain markdown files that every tier reads.

If you connected **Notion** (`npm run setup`), your second brain lives there, and this folder is kept in step with it automatically. Edit your Profile, Priorities and Tasks **in Notion**: Jarvis copies them here every 15 seconds and would overwrite edits made in these files. Without Notion, edit the files here directly.

| Folder / file | What it holds | Who writes it |
|---|---|---|
| `Memory/Profile.md` | Who you are, how you like answers | **You.** Fill it in. Jarvis reads it for every answer |
| `Memory/Priorities.md` | Your current priorities | You, or say "my priorities are: …" |
| `Tasks.md` | Your checklist | You, or say "add task: …" / "done: …" |
| `Daily/` | One note per day: focus, notes, log | Jarvis adds to it, so can you |
| `Reports/` | Everything background work produces | Jarvis (Tier 3) |
| `Conversations/` | What you asked and what Jarvis said | Jarvis |
| `Receipts/` | One line per request: tier, engine, time, result | Jarvis |
| `Skills/` | Reusable jobs, one file each | You. Copy one to make a new one |

## Making a new skill
Copy any file in `Skills/`, rename it, and edit:
- `triggers:` phrases that start it automatically ("prep me for", "status report")
- the text below the `---` lines is the instruction. `{{input}}` is replaced with what you said, `{{date}}` with today's date.

Then say "run <file-name>" or say one of its trigger phrases.
