---
name: os-desktop-config
description: Tier 2 rules for configuring the CareerForge real-feel web desktop OS (Windows 11, macOS or Ubuntu) inside a simulation cartridge, including VFS files, seed mail, Mini-Jira tickets, phone alerts and the presenter deck.
allowed-tools: configure-os-profile
license: MIT
---

# Real-Feel Web Desktop OS Configuration (Tier 2)

The desktop OS is prebuilt. You never write OS code. You only configure `osProfile` and Gherkin triggers. Read `references/vfs-events-spec.md` for the exact event and state-key names.

## osProfile fields
| Field | Rule |
| :--- | :--- |
| `skin` | `windows`, `macos` or `ubuntu` |
| `hostname` | short lowercase host, e.g. `fin-win-02` |
| `initialOpenApp` | Optional enabled app to open on desktop entry. Match the first task. |
| `enabledApps` | subset of `mail`, `explorer`, `docs`, `sheet`, `mini_jira`, `terminal`, `phone`, `presenter` |
| `vfsFiles[]` | `path` starts with `/`; `mimeType` is `text/markdown`, `text/csv`, `application/json` or `text/plain`; `content` max 4000 chars; `editable` boolean |
| `seedEmails[]` | `id`, `from` (typed alias), `subject`, `body` (max 1500), optional `attachmentPath` (must be a declared VFS path), `unread` |
| `seedMiniJiraTickets[]` | `key`, `summary`, `status` (`To Do`, `In Progress`, `In Review`, `Done`), `priority` (`Low`, `Medium`, `High`, `Critical`), `description` |
| `phoneAlerts[]` | `id`, `triggerOnEvent` (an OS event), `callerAlias`, `message` (max 400) |
| `presentationDeck` | `enabled`, `title`, optional whitelisted `embedUrl` (canva.com, docs.google.com, view.officeapps.live.com), `fallbackSlides[]` (heading + max 5 bullets), `requireCameraPreview`, `requireMicTranscript` |

## Rules that make DAG verification pass first time
1. A task's `triggerEvent` must be an OS event from the spec, or `phone:alert_shown:<alertId>` / `inob:mood_shift:<npcId>` for declared alerts and NPCs.
2. `completionPredicate.stateKey` must be mutable: `vfs:<declared path>`, `mail:sent_count`, `mail:replied:<seedEmailId>`, `mini_jira:<declared ticket key>.status`, `presenter:completed`, `phone:<declared alertId>.acked`, `inob:<npcId>.mood`, `terminal:last_exit_code`. `configure-os-profile` returns the exact list for your profile as `taskContract`.
3. `vfs:<path>` keys only exist after the trainee saves that file. Use `contains` for content checks and `exists` for "file was saved".
4. Use `presenter:pitch_completed` + `presenter:completed equals true` for any live pitch task, and enable `presenter` in `enabledApps`.
5. Use typed aliases (`[PERSON_1]`, `[CLIENT_A]`) in every name field. Never write real names, emails or IPs.

Stage the profile with `configure-os-profile` (`draftId` + `osConfigJson`). It returns the same batched error format as `finalize-and-verify`.

Check every VFS contains target against seed text. Prefer a decision or new text the trainee must add. A prefilled heading alone earns no credit.
