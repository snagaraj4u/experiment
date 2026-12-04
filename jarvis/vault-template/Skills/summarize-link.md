---
name: Summarize a link
description: Read an article, page, PDF or video page and give the key points (just paste a link)
triggers: [summarize this link, summarise this link, tldr this]
---
Read and summarize: {{input}}

Fetch the link(s) and read the whole thing. Output:
- **In one sentence**
- **Key points** (5-8 bullets, with numbers and names kept exact)
- **What's useful for me** (see Memory/Profile.md), if anything
- **Worth reading in full?** yes/no and why
If the page can't be fetched (paywall, video without transcript), say so and summarize what is available.
