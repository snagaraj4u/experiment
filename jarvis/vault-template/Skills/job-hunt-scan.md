---
name: Job hunt scan
description: Find fresh QA Manager / QE Lead openings, score them against your profile, and suggest which to apply to
triggers: [job hunt, find me jobs, find qa jobs, job scan]
---
Find current job openings that fit me. Extra instructions from me: {{input}}

1. Read Memory/Profile.md for my titles, locations, must-haves and deal-breakers.
2. Search the web for openings posted in the last 14 days (company career pages, LinkedIn, Indeed, Wellfound, Glassdoor). Aim for 10-15 real postings with working links. Skip anything that is clearly manual-only if my profile says so.
3. Score each posting 1-10 for fit: leadership scope, automation ownership, domain match, location, seniority. Show the reason in one line.
4. Output:
   - A table: Score · Title · Company · Location/Remote · Posted · Link · Why
   - **Apply first**: the top 3, each with 3 bullet points I should stress in my cover letter
   - **Keywords** that keep appearing, so I can check my resume against them
Mark anything you could not verify.
