# INOB Runtime Contract

Adapted from `@inob/core` and `@inob/runtime`. INOB wires live AI personas to 3D characters. It does not model geometry, hold game rules, or fabricate scripted fallback replies.

## Reply pipeline (per NPC turn)
1. The trainee's text and observable `progressFacts` (board statuses and pitch progress — never private screen drafts) are PII-scrubbed on the backend before any model sees them.
2. `buildPrompt` assembles: `systemPrompt` (80–2400 chars) + closed tag menu + privacy rule + last 6 turns + scene/progress facts.
3. The model reply passes through `ThinkFilter` (drops `<think>` blocks), `StreamTagParser` (reads `[action:x]` and `[face:y]` tags), `resolveAction` (drops actions the rig cannot play) and `sanitize`/`toSpeech` (no markdown, emoji or URLs).
4. `simplifySpokenText` swaps corporate/academic jargon for plain everyday spoken words and the reply is capped at 3 sentences.
5. `SpeechArbiter` lets one NPC speak at a time. `SentenceChunker` starts speech on the first full sentence.

## Color Identity
- Each NPC MUST declare a vivid, non-greyscale `badgeColor` (`#RRGGBB`) distinct from every other NPC in `inobCharacters[]`. The 3D stage renders it as their character halo and name-tag accent, and Gate 2 / `wire-inob-characters` reject missing, greyscale, or duplicate colors.

## Tag menu
| Tag | Values |
| :--- | :--- |
| `[action:<name>]` | `idle`, `talk`, `wave`, `nod`, `cross_arms`, `walk` |
| `[face:<name>]` | `neutral`, `supportive`, `urgent`, `skeptical` |

Animation mapping on the rigged GLBs: `idle` → Idle_Stand, `talk`/`wave` → Talk_Gesture, `walk` → Walk, `nod` → procedural head nod, `cross_arms` → procedural arm pose.

## Events
`ai_tag`, `ai_error`, `speech_start`, `speech_end`, `subtitle`, `thinking`. On `ai_error` (missing key, failover exhaustion, timeout, empty response), `InobAdapter` throws cleanly so `ChatPanel` preserves the trainee's draft and offers Retry — zero scripted fallback lines are injected.

## State triggers
When an OS event in `stateTriggers[].onEvent` fires, the NPC speaks `spokenLine` once and shifts to `moodShift`. The player writes `inob:<npcId>.mood` and emits `inob:mood_shift:<npcId>`.

## Keys & Live AI Failover
`secretRef`, `fallbackSecretRefs`, `ttsSecretRef` and `ttsFallbackSecretRefs` are Vault variable names. The browser never receives key values.

| Element | Fields | Providers | Chain |
| :--- | :--- | :--- | :--- |
| Dialogue | `secretRef`, `fallbackSecretRefs[<=3]` | `gemini`, `openai` | `secretRef`, its `KEY_1`/`KEY_2` partner, then each fallback on HTTP 429/503 or timeouts. If the chain cannot reach a live model, `npcRespond` returns an actionable error and UI `ChatPanel` shows Retry. |
| Voice | `ttsSecretRef`, `ttsFallbackSecretRefs[<=2]` | `elevenlabs` | Any failed key moves to the next one; browser Web Speech API with captions is the voice fallback. |
| Grading | `evaluatorConfig.secretRef`, `evaluatorConfig.fallbackSecretRefs[<=3]` | `gemini`, `openai` | Layer 1 scores `0/100` honestly when zero activity happened (`zero_activity`); all active sessions require live AI evaluation over grepped VFS diffs, emails, ticket transitions/comments, commands, conversations, and transcripts. |

NPC turns go through `npcRespond` (or MCP `play-colleague` with `contextJson`) and voices through `ttsSynthesize`. Each key calls its own provider API, and Jira admins can pin a specific model per variable in Catalog & Vault.
