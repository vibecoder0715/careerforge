# VFS, Event & State-Key Specification

This file is authoritative. `src/shared/osContract.ts` (verifier) and `static/app-ui/src/os/vfsStore.ts` (player) implement exactly these names.

## App IDs
`mail`, `explorer`, `docs`, `sheet`, `mini_jira`, `terminal`, `phone`, `presenter`

## Skins
| Skin | Chrome |
| :--- | :--- |
| `windows` | Centered taskbar, Start launcher, snap-style window chrome |
| `macos` | Top menu bar, traffic-light controls, bottom magnifying dock |
| `ubuntu` | Left dock, top GNOME clock bar, Yaru header bars |

## OS_EMITTED_EVENTS
| Event | Emitted when | State key written |
| :--- | :--- | :--- |
| `sim:started` | The simulation starts (once) | none |
| `vfs:file_saved` | Any app saves a file (Docs, Sheet, Explorer, Terminal `>` / `>>`) | `vfs:<path>` = full file content |
| `mail:sent` | Mail sends a new message or a reply | `mail:sent_count` += 1 |
| `mail:replied` | Mail replies to a seed email | `mail:replied:<seedEmailId>` = `true` |
| `mini_jira:status_changed` | A ticket moves column (drag or menu) | `mini_jira:<KEY>.status` = new status |
| `terminal:cmd_executed` | Terminal runs any command | `terminal:last_exit_code` = exit code |
| `presenter:pitch_completed` | Trainee presses Finish Pitch | `presenter:completed` = `true` |
| `inob:dialogue_turn` | Trainee sends a message to an NPC and it replies | `inob:<npcId>.mood` = current mood |
| `phone:alert_acked` | Trainee acknowledges a phone alert | `phone:<alertId>.acked` = `true` |

Declared events (valid `triggerEvent` values in addition to the table):
- `phone:alert_shown:<alertId>` for every `osProfile.phoneAlerts[].id`
- `inob:mood_shift:<npcId>` for every `inobCharacters[].id`

`phoneAlerts[].triggerOnEvent` and `stateTriggers[].onEvent` must be an OS event from the table.

## Mutable state keys (valid `completionPredicate.stateKey`)
| Pattern | Rule |
| :--- | :--- |
| `vfs:<path>` | `<path>` must be a declared `osProfile.vfsFiles[].path`. Absent until the trainee saves it. |
| `mail:sent_count` | Number, starts at 0 |
| `mail:replied:<id>` | `<id>` must be a declared `seedEmails[].id` |
| `mini_jira:<KEY>.status` | `<KEY>` must be a declared `seedMiniJiraTickets[].key`. Starts at the seed status. |
| `presenter:completed` | Boolean, starts `false` |
| `inob:<npcId>.mood` | `<npcId>` must be a declared character. Starts at `initialMood`. |
| `terminal:last_exit_code` | Number, absent until a command runs |
| `phone:<alertId>.acked` | `<alertId>` must be a declared `phoneAlerts[].id`. `true` once acknowledged. |

## Operators
| Operator | Passes when |
| :--- | :--- |
| `equals` | value === expectedValue (numbers compare numerically) |
| `contains` | string value contains expectedValue (case-insensitive). For `vfs:` keys the text must be added by the trainee: it must occur more often than in the seed content. |
| `exists` | the key has been written (for seeded `vfs:` files: saved with content that differs from the seed) |
| `gte` | numeric value >= expectedValue |
| `transitioned_to` | the session event log contains a write of expectedValue to the key |

A task passes Layer 1 when its predicate passes, its `triggerEvent` was observed (or is `sim:started`), and every task in `dependsOn` passed.

## Terminal commands
`help`, `ls`, `cd`, `pwd`, `cat`, `head`, `tail`, `grep [-i] [-n]`, `wc`, `echo ... [> | >> file]`, `curl <url>` (mock), `run-check`, `whoami`, `hostname`, `date`, `history`, `clear`. Unknown commands exit with code 127.

Use `inob:dialogue_turn` with `inob:<npcId>.turns` and `gte 1` to register a completed conversation. Count actual exchanges, never automatic greetings or mood. Use `presenter:pitch_completed` with `presenter:completed equals true` for a submitted pitch. Identify the exact file, message, ticket status or reviewer in the title. Keep Gherkin, trigger and predicate consistent. Evidence captured early receives credit when its prerequisites pass.
