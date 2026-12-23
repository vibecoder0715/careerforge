---
name: realistic-3d-assets
description: Tier 2 rules for choosing realistic bundled GLB rooms, props, anchors and rigged characters for a CareerForge simulation, and for optionally generating a new realistic GLB through a keyed Tripo or Meshy API.
allowed-tools: list-realistic-glb-catalog generate-realistic-3d-asset
license: MIT
---

# Realistic 3D Assets (Tier 2)

Every id you write must exist in `references/glb-catalog.json` (version 2.0, also returned by `list-realistic-glb-catalog`). Gate 2 rejects unknown rooms, props, anchors and characters. Domain templates and shared props use bespoke multi-part PBR `.glb` models under `models/custom/` (lab instruments, engineering test rigs, factory equipment, clinical carts, promo displays, and server racks) paired with architectural finishes and woven rugs.

## Choosing assets
1. Pick one `world.roomGlbId` from `rooms`. Each room lists its valid `anchors` and calibrated `slots.table` / `slots.floor` transforms.
2. Pick 2-6 `world.activePropIds` from `props`. **Workspace overlap rule:** Rooms that include a built-in workstation monitor/desk shell (`clinical_exam_room_v1`, `corporate_boardroom_v1`, `sales_floor_v1`, `finance_office_v1`, `retail_counter_booth_v1`, `counseling_room_v1`, `executive_war_room_v1`, `customer_war_room_v1`) should NOT add `dual_monitor_desk` in `activePropIds` unless placed cleanly at a separate location via `world.propLayout` (prefer `desk_laptop`, phones, binders, or domain equipment on the main desk).
3. Set `world.screenMountPropId` to a prop with `"screen": true` (for example `boardroom_projector`, `desk_laptop`, `soc_wall_screen`, `vitals_wall_monitor`). The live OS or presenter slide is mirrored onto it.
4. Pick each character's `glbModelId` from `characters` and an `anchorId` from the room.
5. **MANDATORY DISTINCT COLORS:** Set `world.colorPalette` (`primary`, `secondary`, `accent`, `wallTint`, `floorTint`, optional `ambientTint`) using domain-distinct, vivid 6-digit hex colors (for example `#0284C7` / `#0D9488` / `#F97316` with light tinted room colors `#E0F2FE` / `#BAE6FD`). Monochrome, black/white/greyscale, or near-duplicate palettes are rejected by Gate 2 (`MONOCHROME_COLOR`, `INDISTINCT_PALETTE_COLORS`, `FLAT_ROOM_COLORS`).

## Generating a new asset (optional)
Only call `generate-realistic-3d-asset` when:
- the user asks for a specific prop that the catalog does not have, and
- `list-secret-var-names` element `asset_3d` lists a configured `tripo` or `meshy` variable (`KEY_3D_TRIPO`, `KEY_3D_MESHY`, or one a Jira admin added).

Pass `secretRef` as the variable name, never the key. The tool returns an id like `gen_prop_ab12cd`. While it is `PENDING`, pick a close bundled prop temporarily; once `READY`, switch to the generated id cleanly.

## Never
- Never reference file paths directly; use catalog ids only.
- Never place props floating above tabletops or blocking the door/walkway.

For custom scenes, inspect the room slots and anchors. Choose up to 32 activePropIds. Use `world.propLayout` entries `{id, position:[x,y,z], rotationY, scale}` for placement in metres, radians and relative scale 0.15–3. Keep the screen and walking routes clear. Review the room via Capture room, inspect the PNG, correct layout with `patchJson` and reverify. Generated assets currently stream inside Forge; use bundled or custom catalog assets for portable exports.
