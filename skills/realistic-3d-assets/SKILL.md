---
name: realistic-3d-assets
description: Tier 2 rules for choosing realistic bundled GLB rooms, props, anchors and rigged characters for a CareerForge simulation, and for optionally generating a new realistic GLB through a keyed Tripo or Meshy API.
allowed-tools: list-realistic-glb-catalog generate-realistic-3d-asset
license: MIT
---

# Realistic 3D Assets (Tier 2)

Every id you write must exist in `references/glb-catalog.json` (also returned by `list-realistic-glb-catalog`). Gate 2 rejects unknown rooms, props, anchors and characters.

## Choosing assets
1. Pick one `world.roomGlbId` from `rooms`. Each room lists its valid `anchors`.
2. Pick 2-6 `world.activePropIds` from `props`. The room places them on its prop slots.
3. Set `world.screenMountPropId` to a prop with `"screen": true` (for example `boardroom_projector`, `desk_laptop`, `soc_wall_screen`, `vitals_wall_monitor`). The live OS or presenter slide is mirrored onto it.
4. Pick each character's `glbModelId` from `characters` and an `anchorId` from the room.
5. **MANDATORY DISTINCT COLORS:** Set `world.colorPalette` (`primary`, `secondary`, `accent`, `wallTint`, `floorTint`, optional `ambientTint`) using domain-distinct, vivid 6-digit hex colors (for example `#0284C7` / `#0D9488` / `#F97316` with light tinted room colors `#E0F2FE` / `#BAE6FD`). Monochrome, black/white/greyscale, or near-duplicate palettes are rejected by Gate 2 (`MONOCHROME_COLOR`, `INDISTINCT_PALETTE_COLORS`, `FLAT_ROOM_COLORS`).

## Generating a new asset (optional)
Only call `generate-realistic-3d-asset` when:
- the user asks for a specific prop that the catalog does not have, and
- `list-secret-var-names` element `asset_3d` lists a configured `tripo` or `meshy` variable (`KEY_3D_TRIPO`, `KEY_3D_MESHY`, or one a Jira admin added).

Pass `secretRef` as the variable name, never the key. The tool returns an id like `gen_prop_ab12cd`. While it is `PENDING`, keep using a bundled stand-in. Once `READY`, the id passes Gate 2.

## Never
- Never write Blender scripts or primitive box geometry.
- Never reference file paths directly; use catalog ids only.
