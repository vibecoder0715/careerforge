# INOB Runtime Contract

Adapted from `@inob/core` and `@inob/runtime`. INOB wires AI replies to 3D characters. It does not model geometry or hold game rules.

## Reply pipeline (per NPC turn)
1. The trainee's text is PII-scrubbed on the backend before any model sees it.
2. `buildPrompt` assembles: `systemPrompt` (max 900 chars) + closed tag menu + last 6 turns + scene facts.
3. The model reply passes through `ThinkFilter` (drops `<think>` blocks), `StreamTagParser` (reads `[action:x]` and `[face:y]` tags), `resolveAction` (drops actions the rig cannot play) and `sanitize`/`toSpeech` (no markdown, emoji or URLs).
4. `simplifySpokenText` swaps corporate jargon for plain words and the reply is capped at 3 sentences.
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
`ai_tag`, `speech_start`, `speech_end`, `subtitle`, `ai_failed`. On `ai_failed` (no key, HTTP 429/503 after KEY_1 → KEY_2 failover, timeout, invalid output) the adapter answers from `scriptedFallbackTree` with no visible gap.

## Scripted fallback matching
1. First entry whose `intentKeyword` appears in the trainee text (case-insensitive).
2. Otherwise, on every second turn, the first `stateTriggers[].spokenLine` whose event already fired.
3. Otherwise the replies rotate in order (turn 1 → reply 1, turn 2 → reply 2, …), so the colleague never repeats the same line twice in a row.

## State triggers
When an OS event in `stateTriggers[].onEvent` fires, the NPC speaks `spokenLine` once and shifts to `moodShift`. The player writes `inob:<npcId>.mood` and emits `inob:mood_shift:<npcId>`.

## Keys
`secretRef`, `fallbackSecretRefs`, `ttsSecretRef` and `ttsFallbackSecretRefs` are Vault variable names. The browser never receives key values.

| Element | Fields | Providers | Chain |
| :--- | :--- | :--- | :--- |
| Dialogue | `secretRef`, `fallbackSecretRefs[<=3]` | `gemini`, `openai` | secretRef, its KEY_1/KEY_2 partner, then each fallback, on HTTP 429/503, timeouts or a missing key. 400/401 stop the chain and the scripted tree answers. |
| Voice | `ttsSecretRef`, `ttsFallbackSecretRefs[<=2]` | `elevenlabs` | Any failed key moves to the next one (ElevenLabs reports an exhausted quota as 401); browser speech synthesis is last. |
| Grading | `evaluatorConfig.secretRef`, `evaluatorConfig.fallbackSecretRefs[<=3]` | `gemini`, `openai` | Same as dialogue; the deterministic Layer 1 score is last. |

NPC turns go through the `npcRespond` resolver and voices through `ttsSynthesize`. Each key is called with its own provider's API, so a Gemini key never reaches OpenAI. A Jira admin can pin a model per variable in Catalog & Vault; otherwise the model is chosen automatically from the provider's model list.
