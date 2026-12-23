# CareerForge Simulation Design Rules

Derived from CareerSim architecture and production rules: workflows and environments are deterministically authored upfront from the Jira brief, while every NPC colleague and end-of-shift evaluation runs strictly on a live AI brain (never scripted dialogue fallbacks or synthetic keyword scoring).

## 1. Live AI Brain & Rich Character Personas
- **Authentic `systemPrompt` (80–2400 chars per colleague):** Specify role, temperament, plain spoken cadence, domain SOP limits, what convinces the character to shift mood (e.g. `skeptical` -> `supportive`), and what makes them push back.
- **Private Screen Boundary (Non-Peeking):** Colleagues only see observable shared state (Mini-Jira board statuses, live presentation screen, prior spoken turns) — NEVER invent claims about reading the trainee's private desktop notes or unread email drafts unless the trainee tells them or posts/saves shared updates.
- **Zero Scripted Fallbacks:** Do NOT design or rely on `scriptedFallbackTree` canned replies. When an AI key is missing or fails over, the UI reports the error honestly with a Retry action.

## 2. Plain Everyday Spoken Speech & Anti-Jargon Rules
- Speak in **1 to 3 short spoken sentences**, using natural contractions (`I'm`, `don't`, `won't`) and zero markdown, bullets, emoji, or stage directions (`*nods*`).
- Prefer everyday English over stiff corporate or academic jargon (`use` instead of `leverage`/`utilize`, `help with` instead of `facilitate`, `simplify` instead of `streamline`, `improve` instead of `optimize`, `about` instead of `regarding`/`approximately`, `then` instead of `subsequently`, `reduce` instead of `mitigate`).
- Preserve all typed PII aliases (`[PERSON_1]`, `[CLIENT_A]`, `[HOST_1]`, `[AMOUNT_1]`) verbatim.

## 3. 3D Room Craft, Desk Calibration & Compact Controls
- Keep the workstation surface solid, cluttered-free, and grounded: avoid placing `dual_monitor_desk` overlapping a room workstation that already includes dual monitors unless explicitly positioned elsewhere via `propLayout`.
- Pair vivid, domain-distinct `world.colorPalette` tones (`primary`, `secondary`, `accent`, `wallTint`, `floorTint`, optional `ambientTint`) with unique vivid `badgeColor` halos per colleague.
- Keep `screenMountPropId` clear along walking paths and visually inspect renders with `Capture room` before shipping.
- Let trainees move freely (`WASD` / drag look / `V` camera toggle / `F` workstation / `T` colleague) without forced teleporting or cluttered modal popups covering the 3D scene.

## 4. Deep Progress Grepping & Honest Anti-Inflation Scoring
- **Backend Progress Grepping:** `evaluateAttempt` greps VFS seed-vs-edit diffs, newly created files, sent emails and replies, Mini-Jira ticket status transitions and comments, terminal commands, phone acknowledgements, grouped per-NPC dialogue history, and presentation transcripts as structured context for the live AI evaluator.
- **Honest Zero-Work Gate:** Sessions with zero meaningful activity strictly score `0/100` (`zero_activity`) with zero synthetic LLM calls; active shifts are bounded by the deterministic `activityCap` so genuine progress is rewarded and idle shifts cannot pass.
- Coaching (`strengths`, `coaching`, `debrief`) must cite real files, ticket transitions, or spoken points and give concrete next steps in plain everyday sentences.
