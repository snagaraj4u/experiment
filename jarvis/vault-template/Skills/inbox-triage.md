---
name: Inbox triage
description: Summarize unread email and draft replies (needs a Gmail connector in Claude Code)
triggers: [triage my inbox, check my email, go through my email]
---
Triage my inbox. {{input}}

If you have Gmail tools: look at unread mail from the last 2 days. Group into **Reply today**, **Read later**, **Ignore/unsubscribe**. For each "reply today", write a short draft reply in my voice (see Memory/Profile.md) — do not send anything.
If you do not have Gmail tools, say exactly that and explain in two lines how to connect Gmail to Claude Code.
