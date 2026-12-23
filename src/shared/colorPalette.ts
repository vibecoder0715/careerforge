// Distinct non-monochrome world and NPC color palette contracts.
// Zero Node-only imports so both Forge backend and Vite UI share the exact validation & palette rules.

export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export interface WorldColorPalette {
  primary: string;
  secondary: string;
  accent: string;
  wallTint: string;
  floorTint: string;
  ambientTint?: string;
}

export interface ColorValidationIssue {
  path: string;
  code: string;
  fix: string;
}

export const DOMAIN_PALETTES: Record<string, WorldColorPalette> = {
  'occ-01-medical': { primary: '#0369A1', secondary: '#059669', accent: '#EA580C', wallTint: '#E6F4FA', floorTint: '#C7E8F4', ambientTint: '#DBEAFE' },
  'occ-02-biz-sales-hr': { primary: '#047857', secondary: '#4338CA', accent: '#D97706', wallTint: '#EEF8F3', floorTint: '#F5E7BE', ambientTint: '#D1FAE5' },
  'occ-03-it-cyber-ml-net': { primary: '#0891B2', secondary: '#6D28D9', accent: '#65A30D', wallTint: '#1E293B', floorTint: '#0F172A', ambientTint: '#38BDF8' },
  'occ-04-acc-finance': { primary: '#1E40AF', secondary: '#15803D', accent: '#B45309', wallTint: '#EDF3FC', floorTint: '#CBDDF7', ambientTint: '#E0E7FF' },
  'occ-05-mech-elec-eng': { primary: '#C2410C', secondary: '#1D4ED8', accent: '#059669', wallTint: '#FAF1E6', floorTint: '#D5E3F7', ambientTint: '#FFEDD5' },
  'occ-06-research-lab': { primary: '#0F766E', secondary: '#1D4ED8', accent: '#C026D3', wallTint: '#ECF9F7', floorTint: '#C4EEE8', ambientTint: '#E0F2FE' },
  'occ-07-mfg-logistics': { primary: '#B45309', secondary: '#1E3A8A', accent: '#DC2626', wallTint: '#F8EED8', floorTint: '#CBD5E1', ambientTint: '#FDE68A' },
  'occ-08-service-humanities': { primary: '#BE123C', secondary: '#0F766E', accent: '#D97706', wallTint: '#FDF0F2', floorTint: '#F6E5C3', ambientTint: '#FFE4E6' },
  'occ-09-nursing': { primary: '#0284C7', secondary: '#059669', accent: '#C026D3', wallTint: '#E6F4FE', floorTint: '#CBEFE0', ambientTint: '#E0F2FE' },
  'occ-10-management': { primary: '#881337', secondary: '#1E40AF', accent: '#B45309', wallTint: '#F9EDF2', floorTint: '#D8E0F7', ambientTint: '#FCE7F3' },
  'occ-11-fde': { primary: '#6D28D9', secondary: '#0E7490', accent: '#EA580C', wallTint: '#F2EEFE', floorTint: '#C8EDF4', ambientTint: '#EDE9FE' },
  custom: { primary: '#4338CA', secondary: '#0F766E', accent: '#EA580C', wallTint: '#EEF2FF', floorTint: '#CCFBF1', ambientTint: '#E0E7FF' },
};

const CUSTOM_PROJECT_PALETTES: WorldColorPalette[] = [
  DOMAIN_PALETTES.custom!,
  { primary: '#0891B2', secondary: '#D97706', accent: '#7C3AED', wallTint: '#ECFEFF', floorTint: '#FEF3C7', ambientTint: '#CFFAFE' },
  { primary: '#E11D48', secondary: '#2563EB', accent: '#059669', wallTint: '#FFF1F2', floorTint: '#DBEAFE', ambientTint: '#FFE4E6' },
  { primary: '#059669', secondary: '#C026D3', accent: '#EA580C', wallTint: '#ECFDF5', floorTint: '#FAE8FF', ambientTint: '#D1FAE5' },
  { primary: '#D97706', secondary: '#0284C7', accent: '#9333EA', wallTint: '#FFFBEB', floorTint: '#E0F2FE', ambientTint: '#FEF3C7' },
  { primary: '#2563EB', secondary: '#EA580C', accent: '#10B981', wallTint: '#EFF6FF', floorTint: '#FFEDD5', ambientTint: '#DBEAFE' },
];

export const NPC_BADGE_SWATCHES = ['#059669', '#D97706', '#4F46E5', '#E11D48', '#0284C7', '#9333EA', '#65A30D', '#EC4899'] as const;

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

export function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

export function hueDistance(a: string, b: string): number {
  const [h1] = rgbToHsl(...hexToRgb(a));
  const [h2] = rgbToHsl(...hexToRgb(b));
  const d = Math.abs(h1 - h2);
  return Math.min(d, 360 - d);
}

export function isChromatic(hex: string, minSat = 0.25, minL = 0.14, maxL = 0.86): boolean {
  if (!HEX_COLOR_RE.test(hex)) return false;
  const [, s, l] = rgbToHsl(...hexToRgb(hex));
  return s >= minSat && l >= minL && l <= maxL;
}

export function contrastText(hex: string): '#ffffff' | '#111827' {
  if (!HEX_COLOR_RE.test(hex)) return '#ffffff';
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#111827' : '#ffffff';
}

export function paletteForDomain(domainPack?: string, seed?: string): WorldColorPalette {
  if (domainPack && domainPack !== 'custom' && DOMAIN_PALETTES[domainPack]) {
    return { ...DOMAIN_PALETTES[domainPack]! };
  }
  if (seed) {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    return { ...CUSTOM_PROJECT_PALETTES[hash % CUSTOM_PROJECT_PALETTES.length]! };
  }
  return { ...DOMAIN_PALETTES.custom! };
}

export function validateNpcColors(npcs: unknown[]): ColorValidationIssue[] {
  const errors: ColorValidationIssue[] = [];
  const validEntries: Array<{ idx: number; color: string }> = [];
  npcs.forEach((raw, idx) => {
    const npc = (raw ?? {}) as Record<string, unknown>;
    const c = typeof npc.badgeColor === 'string' ? npc.badgeColor.trim() : '';
    if (!HEX_COLOR_RE.test(c)) {
      errors.push({
        path: `inobCharacters[${idx}].badgeColor`,
        code: 'MISSING_NPC_COLOR',
        fix: `Set a vivid 6-digit hex badgeColor on character ${idx} (e.g. ${NPC_BADGE_SWATCHES[idx % NPC_BADGE_SWATCHES.length]}).`,
      });
      return;
    }
    if (!isChromatic(c)) {
      errors.push({
        path: `inobCharacters[${idx}].badgeColor`,
        code: 'MONOCHROME_COLOR',
        fix: `Replace greyscale/washed-out badgeColor '${c}' with a distinct saturated hex color (saturation >= 25%, lightness 14%-86%, e.g. ${NPC_BADGE_SWATCHES[idx % NPC_BADGE_SWATCHES.length]}).`,
      });
      return;
    }
    validEntries.push({ idx, color: c });
  });
  for (let i = 0; i < validEntries.length; i++) {
    for (let j = i + 1; j < validEntries.length; j++) {
      const a = validEntries[i]!;
      const b = validEntries[j]!;
      if (colorDistance(a.color, b.color) < 50) {
        errors.push({
          path: `inobCharacters[${b.idx}].badgeColor`,
          code: 'DUPLICATE_NPC_COLOR',
          fix: `badgeColor '${b.color}' is too close to inobCharacters[${a.idx}] ('${a.color}'). Choose a visually distinct color (e.g. ${NPC_BADGE_SWATCHES.find((s) => validEntries.every((v) => v.idx === b.idx || colorDistance(s, v.color) >= 55)) ?? '#E11D48'}).`,
        });
      }
    }
  }
  return errors;
}

export function validateColorPalette(world: unknown, npcs: unknown[]): ColorValidationIssue[] {
  const errors: ColorValidationIssue[] = [];
  const w = (world ?? {}) as Record<string, unknown>;
  const pal = w.colorPalette as Record<string, unknown> | undefined;
  if (!pal || typeof pal !== 'object' || Array.isArray(pal)) {
    errors.push({
      path: 'world.colorPalette',
      code: 'MISSING_COLOR_PALETTE',
      fix: 'Supply world.colorPalette { primary, secondary, accent, wallTint, floorTint } with vivid, distinct #RRGGBB hex colors (no monochrome/greyscale).',
    });
    errors.push(...validateNpcColors(npcs));
    return errors;
  }

  const checkChromatic = (field: 'primary' | 'secondary' | 'accent', suggestion: string): string | null => {
    const val = typeof pal[field] === 'string' ? pal[field].trim() : '';
    if (!HEX_COLOR_RE.test(val) || !isChromatic(val)) {
      errors.push({
        path: `world.colorPalette.${field}`,
        code: 'MONOCHROME_COLOR',
        fix: `world.colorPalette.${field} ('${val || 'unset'}') must be a vivid non-greyscale #RRGGBB color (saturation >= 25%, lightness 14%-86%, e.g. ${suggestion}).`,
      });
      return null;
    }
    return val;
  };

  const primary = checkChromatic('primary', '#2563EB');
  const secondary = checkChromatic('secondary', '#059669');
  const accent = checkChromatic('accent', '#EA580C');

  const tonalPair = primary && secondary && accent && hueDistance(primary, secondary) < 25 &&
    Math.abs(rgbToHsl(...hexToRgb(primary))[2] - rgbToHsl(...hexToRgb(secondary))[2]) >= 0.09 &&
    hueDistance(primary, accent) >= 60 && hueDistance(secondary, accent) >= 60;
  if (primary && secondary && !tonalPair && colorDistance(primary, secondary) < 55) {
    errors.push({
      path: 'world.colorPalette.secondary',
      code: 'INDISTINCT_PALETTE_COLORS',
      fix: `secondary ('${secondary}') is too close to primary ('${primary}'). Pick contrasting hues separated by RGB distance >= 55.`,
    });
  }
  if (primary && accent && (colorDistance(primary, accent) < 55 || hueDistance(primary, accent) < 25)) {
    errors.push({
      path: 'world.colorPalette.accent',
      code: 'INDISTINCT_PALETTE_COLORS',
      fix: `accent ('${accent}') is too close to primary ('${primary}'). Use a complementary accent hue (hue difference >= 25 deg and RGB distance >= 55).`,
    });
  }
  if (secondary && accent && colorDistance(secondary, accent) < 55) {
    errors.push({
      path: 'world.colorPalette.accent',
      code: 'INDISTINCT_PALETTE_COLORS',
      fix: `accent ('${accent}') is too close to secondary ('${secondary}'). Choose three distinct colors for primary, secondary and accent.`,
    });
  }

  const wallTint = typeof pal.wallTint === 'string' ? pal.wallTint.trim() : '';
  const floorTint = typeof pal.floorTint === 'string' ? pal.floorTint.trim() : '';
  if (!HEX_COLOR_RE.test(wallTint) || !HEX_COLOR_RE.test(floorTint)) {
    errors.push({
      path: 'world.colorPalette.wallTint',
      code: 'FLAT_ROOM_COLORS',
      fix: 'Supply valid 6-digit hex wallTint and floorTint (e.g. wallTint #E0F2FE, floorTint #BAE6FD).',
    });
  } else {
    const [, sWall] = rgbToHsl(...hexToRgb(wallTint));
    const [, sFloor] = rgbToHsl(...hexToRgb(floorTint));
    if (colorDistance(wallTint, floorTint) < 25 || (sWall < 0.1 && sFloor < 0.1)) {
      errors.push({
        path: 'world.colorPalette.floorTint',
        code: 'FLAT_ROOM_COLORS',
        fix: `wallTint ('${wallTint}') and floorTint ('${floorTint}') are flat or indistinguishable. Give the room distinct tinted wall and floor colors (saturation >= 10% and RGB distance >= 25).`,
      });
    }
  }

  if (pal.ambientTint !== undefined) {
    const amb = typeof pal.ambientTint === 'string' ? pal.ambientTint.trim() : '';
    if (!HEX_COLOR_RE.test(amb)) {
      errors.push({
        path: 'world.colorPalette.ambientTint',
        code: 'INVALID_AMBIENT_COLOR',
        fix: 'Use a 6-digit hex color like #DBEAFE for ambientTint, or omit it.',
      });
    }
  }

  errors.push(...validateNpcColors(npcs));
  return errors;
}

/** Backward-compatibility hydration only for legacy stored cartridges predating v3.3 colorPalette. */
export function ensureCartridgeColors<T extends Record<string, any>>(c: T): T {
  const out = { ...c } as Record<string, any>;
  const fallback = paletteForDomain(typeof out.domainPack === 'string' ? out.domainPack : undefined, typeof out.id === 'string' ? out.id : undefined);
  const w = (out.world && typeof out.world === 'object' ? { ...out.world } : {}) as Record<string, any>;
  if (!w.colorPalette || typeof w.colorPalette !== 'object' || validateColorPalette({ colorPalette: w.colorPalette }, []).length > 0) {
    w.colorPalette = fallback;
  }
  out.world = w;
  if (Array.isArray(out.inobCharacters)) {
    const used: string[] = [];
    out.inobCharacters = out.inobCharacters.map((raw: any, i: number) => {
      const npc = raw && typeof raw === 'object' ? { ...raw } : {};
      const cur = typeof npc.badgeColor === 'string' ? npc.badgeColor.trim() : '';
      const valid = HEX_COLOR_RE.test(cur) && isChromatic(cur) && used.every((u) => colorDistance(cur, u) >= 50);
      const chosen = valid ? cur : (NPC_BADGE_SWATCHES.find((s) => used.every((u) => colorDistance(s, u) >= 50)) ?? NPC_BADGE_SWATCHES[i % NPC_BADGE_SWATCHES.length]!);
      used.push(chosen);
      return { ...npc, badgeColor: chosen };
    });
  }
  return out as T;
}
