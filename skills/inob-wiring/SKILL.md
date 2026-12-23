---
name: inob-wiring
description: Tier 2 rules for wiring INOB AI colleagues (rich personas, moods, state triggers and secretRef keys) to realistic rigged 3D character GLBs in a CareerForge cartridge.
allowed-tools: wire-inob-characters list-secret-var-names
license: MIT
---

# INOB Character Wiring (Tier 2)

INOB binds a live AI persona to a bundled 3D character. It never creates 3D geometry and never uses scripted fallback replies. Full contract: `references/inob-contract.md` and `../intake-router/references/simulation-design-rules.md`.

## Character fields
| Field | Rule |
| :--- | :--- |
| `id` | stable snake_case id, e.g. `npc_charge_nurse` |
| `aliasName` | typed alias + role, e.g. `[PERSON_1] — Charge Nurse` |
| `badgeColor` | REQUIRED unique vivid `#RRGGBB` hex color for this NPC (ring + name tag, e.g. `#059669`, `#D97706`, `#4F46E5`) |
| `glbModelId` | a character id from `list-realistic-glb-catalog` (`char_doctor_01`, `char_nurse_01`, `char_exec_01`, `char_exec_02`, `char_eng_01`, `char_eng_02`, `char_scientist_01`, `char_ops_01`, `char_customer_01`, `char_customer_02`, `char_sales_01`, `char_analyst_01`, `char_manager_01`, `char_boss_01`) |
| `anchorId` | an anchor of the selected `world.roomGlbId` |
| `secretRef` | an AI key (provider `gemini` or `openai`) from `list-secret-var-names` element `npc_dialogue` (normally `KEY_NPC_FAST`) |
| `fallbackSecretRefs[]` | optional, up to 3 more AI keys of any AI provider, tried in order after `secretRef` and its KEY_1/KEY_2 partner |
| `ttsSecretRef` | optional voice key (provider `elevenlabs`, element `character_voice`, e.g. `KEY_TTS_VOICE`) |
| `ttsFallbackSecretRefs[]` | optional, up to 2 more ElevenLabs keys; browser speech synthesis is the last voice fallback |
| `systemPrompt` | 80–2400 characters defining authentic personality traits, plain everyday speech (1–3 short spoken sentences, no jargon), domain SOP limits, and non-peeking rules over private trainee screens; aliases only |
| `initialMood` | `neutral`, `supportive`, `urgent` or `skeptical` |
| `stateTriggers[]` | `onEvent` (OS event), `moodShift`, `spokenLine` (max 260) |

## Rules
1. 1-6 characters per cartridge. The first character is the primary NPC used by the Brain-to-3D probe.
2. The probe asks the model for `{"ok":true,"action":"wave","mood":"neutral"}`. Valid actions: `idle`, `talk`, `wave`, `nod`, `cross_arms`, `walk`. Valid moods are the four mood values.
3. Colleague replies always come genuinely from the live AI brain (`npcRespond` + `buildPrompt`). Never rely on static fallback dialogue trees; if no AI key is available at runtime, the UI shows an error with Retry and preserves the trainee's draft message.
4. Reference keys only by variable name. Raw keys fail Gate 2 immediately, and so does a key bound to the wrong element (an ElevenLabs key in `secretRef`, a Gemini key in `ttsSecretRef`): `SECRET_PROVIDER_MISMATCH` lists the variables that fit.
5. Mix providers freely for resilience, for example `secretRef: "KEY_NPC_FAST"` (Gemini) with `fallbackSecretRefs: ["KEY_OPENAI_NPC"]` (OpenAI). Use only names that `list-secret-var-names` returns.
6. **Distinct NPC colors:** Every character MUST have a chromatic `#RRGGBB` `badgeColor` (saturation >= 25%), and no two characters in the same simulation may share a close color (`wire-inob-characters` and Gate 2 reject `MISSING_NPC_COLOR`, `MONOCHROME_COLOR`, `DUPLICATE_NPC_COLOR`).

Stage characters with `wire-inob-characters` (`draftId` + `charactersJson`).
