import { z } from 'zod';
import { HEX_COLOR_RE } from '../shared/colorPalette';

// Canonical SimulationCartridge schema (INSTRUCTIONS.md §5.3). The cartridge is the only build
// artifact an AI harness produces; the prebuilt Console Engine plays it.

export const DOMAIN_PACKS = [
  'occ-01-medical',
  'occ-02-biz-sales-hr',
  'occ-03-it-cyber-ml-net',
  'occ-04-acc-finance',
  'occ-05-mech-elec-eng',
  'occ-06-research-lab',
  'occ-07-mfg-logistics',
  'occ-08-service-humanities',
  'occ-09-nursing',
  'occ-10-management',
  'occ-11-fde',
  'custom',
] as const;

export const OS_APPS = ['mail', 'explorer', 'docs', 'sheet', 'mini_jira', 'terminal', 'phone', 'presenter'] as const;
export const OS_SKINS = ['windows', 'macos', 'ubuntu'] as const;
export const MOODS = ['neutral', 'supportive', 'urgent', 'skeptical'] as const;
export const TICKET_STATUSES = ['To Do', 'In Progress', 'In Review', 'Done'] as const;

export const GherkinTaskSchema = z.object({
  id: z.string().min(1).max(60),
  title: z.string().max(100),
  sourceIssueKey: z.string().max(32).optional(),
  dependsOn: z.array(z.string().max(60)).max(36).default([]),
  parallelSafe: z.boolean().default(false),
  gherkin: z.object({
    given: z.string().min(3),
    when: z.string().min(3),
    then: z.string().min(3),
  }),
  triggerEvent: z.string().min(1).max(120),
  completionPredicate: z.object({
    stateKey: z.string().min(1).max(200),
    operator: z.enum(['equals', 'contains', 'exists', 'gte', 'transitioned_to']),
    expectedValue: z.union([z.string().max(300), z.number(), z.boolean()]),
  }),
  failureBranch: z.object({
    condition: z.string().max(200),
    nextState: z.enum(['escalate_npc', 'retry_hint', 'debrief_fail']),
  }),
  successNextState: z.enum(['next_task', 'debrief_pass']),
  weight: z.number().min(1).max(100),
});

export const OSProfileSchema = z.object({
  skin: z.enum(OS_SKINS),
  hostname: z.string().max(40).default('workstation-01'),
  initialOpenApp: z.enum(OS_APPS).optional(),
  enabledApps: z.array(z.enum(OS_APPS)).min(1).max(8),
  vfsFiles: z.array(
    z.object({
      path: z.string().startsWith('/').max(160),
      mimeType: z.enum(['text/markdown', 'text/csv', 'application/json', 'text/plain']),
      content: z.string().max(4000),
      editable: z.boolean().default(true),
    }),
  ).max(40),
  seedEmails: z.array(
    z.object({
      id: z.string().min(1).max(60),
      from: z.string().max(160),
      subject: z.string().max(200),
      body: z.string().max(1500),
      attachmentPath: z.string().max(160).optional(),
      unread: z.boolean().default(true),
    }),
  ).max(32),
  seedMiniJiraTickets: z.array(
    z.object({
      key: z.string().min(1).max(32),
      summary: z.string().max(200),
      status: z.enum(TICKET_STATUSES),
      priority: z.enum(['Low', 'Medium', 'High', 'Critical']),
      description: z.string().max(1200),
    }),
  ).max(36),
  phoneAlerts: z.array(
    z.object({
      id: z.string().min(1).max(60),
      triggerOnEvent: z.string().max(120),
      callerAlias: z.string().max(120),
      message: z.string().max(400),
    }),
  ).max(10),
  presentationDeck: z.object({
    enabled: z.boolean(),
    title: z.string().max(120),
    embedUrl: z.string().url().max(600).optional(),
    fallbackSlides: z
      .array(
        z.object({
          heading: z.string().max(160),
          bullets: z.array(z.string().max(240)).max(5),
        }),
      )
      .max(12)
      .default([]),
    requireCameraPreview: z.boolean().default(true),
    requireMicTranscript: z.boolean().default(true),
  }),
});

export const WorldColorPaletteSchema = z.object({
  primary: z.string().regex(HEX_COLOR_RE, 'Use vivid 6-digit hex color like #2563EB'),
  secondary: z.string().regex(HEX_COLOR_RE, 'Use vivid 6-digit hex color like #059669'),
  accent: z.string().regex(HEX_COLOR_RE, 'Use vivid 6-digit hex color like #EA580C'),
  wallTint: z.string().regex(HEX_COLOR_RE, 'Use 6-digit hex room wall tint like #E0F2FE'),
  floorTint: z.string().regex(HEX_COLOR_RE, 'Use 6-digit hex room floor tint like #BAE6FD'),
  ambientTint: z.string().regex(HEX_COLOR_RE, 'Use 6-digit hex ambient tint like #DBEAFE').optional(),
});

export const InobCharacterSchema = z.object({
  id: z.string().min(1).max(60),
  aliasName: z.string().max(120),
  role: z.string().max(120),
  badgeColor: z.string().regex(HEX_COLOR_RE, 'Use vivid 6-digit hex color like #2563EB'),
  glbModelId: z.string().max(80),
  anchorId: z.string().max(80),
  /** LLM key (gemini or openai). */
  secretRef: z.string().max(41),
  /** More LLM keys, any provider, tried in order after secretRef and its built-in partner. */
  fallbackSecretRefs: z.array(z.string().max(41)).max(3).optional(),
  /** Voice key (elevenlabs). Browser speech is the last fallback. */
  ttsSecretRef: z.string().max(41).optional(),
  ttsFallbackSecretRefs: z.array(z.string().max(41)).max(2).optional(),
  systemPrompt: z
    .string()
    .min(80, 'Character systemPrompt must include substantive persona traits, domain rules, and boundaries (at least 80 characters)')
    .max(2400),
  initialMood: z.enum(MOODS),
  stateTriggers: z.array(
    z.object({
      onEvent: z.string().max(120),
      moodShift: z.enum(MOODS),
      spokenLine: z.string().max(260),
    }),
  ).max(10),
  scriptedFallbackTree: z
    .array(
      z.object({
        intentKeyword: z.string().max(60),
        reply: z.string().max(300),
      }),
    )
    .max(20)
    .optional(),
});

export const SimulationCartridgeSchema = z.object({
  schemaVersion: z.literal('2.0'),
  id: z.string().min(1).max(80),
  title: z.string().max(80),
  targetAudience: z.enum(['company_intern', 'company_onboarding', 'university', 'secondary_school']),
  domainPack: z.enum(DOMAIN_PACKS),
  sourceJiraProject: z.string().max(40),
  sourceIssueKeys: z.array(z.string().max(32)).max(50),
  world: z.object({
    roomGlbId: z.string().max(80),
    activePropIds: z.array(z.string().max(80)).max(32),
    propLayout: z.array(z.object({
      id: z.string().min(1).max(80),
      position: z.tuple([z.number().min(-30).max(30), z.number().min(0).max(6), z.number().min(-30).max(30)]),
      rotationY: z.number().min(-6.284).max(6.284).optional(),
      scale: z.number().min(0.15).max(3).optional(),
    })).max(32).optional(),
    // finalize-and-verify fills a missing value with the first active prop that has a screen.
    screenMountPropId: z.string().max(80).default('meeting_screen'),
    colorPalette: WorldColorPaletteSchema,
  }),
  osProfile: OSProfileSchema,
  inobCharacters: z.array(InobCharacterSchema).min(1).max(6),
  tasks: z.array(GherkinTaskSchema).min(2).max(36),
  evaluatorConfig: z.object({
    secretRef: z.string().max(41),
    fallbackSecretRefs: z.array(z.string().max(41)).max(3).optional(),
    gradingMode: z.enum(['STRICT', 'SUPPORTIVE_PERMISSIVE']).default('STRICT'),
    passingScore: z.number().min(50).max(95).default(70),
    competencies: z
      .array(
        z.object({
          name: z.string().max(80),
          weight: z.number(),
          rubricCriteria: z.string().max(240),
        }),
      )
      .min(3)
      .max(5),
  }),
  buildSummaryReport: z.string().max(900),
});

export type GherkinTask = z.infer<typeof GherkinTaskSchema>;
export type OSProfile = z.infer<typeof OSProfileSchema>;
export type InobCharacter = z.infer<typeof InobCharacterSchema>;
export type WorldColorPalette = z.infer<typeof WorldColorPaletteSchema>;
export type SimulationCartridge = z.infer<typeof SimulationCartridgeSchema>;
export type DomainPack = (typeof DOMAIN_PACKS)[number];
export type OsSkin = (typeof OS_SKINS)[number];
export type OsAppId = (typeof OS_APPS)[number];
export type Mood = (typeof MOODS)[number];

/** One structured verifier error. All gates use this shape so failures batch into one payload. */
export interface VerifierError {
  gate: 'SCHEMA' | 'ASSET_INTEGRITY' | 'PII_RESCAN' | 'DAG_VERIFIER' | 'BRAIN_3D_PROBE';
  path: string;
  code: string;
  fix: string;
}

/** Zod issue path -> dot path with array indices, e.g. osProfile.vfsFiles[0].path */
export function formatIssuePath(path: ReadonlyArray<PropertyKey>): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`;
    else out += out ? `.${String(part)}` : String(part);
  }
  return out || '(root)';
}
