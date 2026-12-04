---
name: Test strategy
description: Draft a complete test strategy for a product, feature or system
triggers: [test strategy for, test plan for, qa strategy for]
---
Write a test strategy for: {{input}}

Cover, concisely and specifically for this system:
1. Scope, quality goals and risks (a ranked risk table: risk · impact · likelihood · mitigation)
2. Test levels and the right mix (unit / API / contract / UI / exploratory), with the reasoning
3. Automation approach: framework choice with a recommendation, what to automate first, what to leave manual
4. Non-functional: performance, security, accessibility, reliability — only what matters here
5. Test data and environments
6. CI/CD quality gates and release criteria (entry/exit, go/no-go)
7. Metrics to track (escaped defects, flaky rate, cycle time, coverage of critical paths)
8. Where AI-assisted testing can help, realistically
9. A 30/60/90-day rollout plan
State your assumptions at the top.
