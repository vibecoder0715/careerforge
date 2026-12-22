// UI-side type imports. All are `import type` so no backend code (Forge SDK, zod) is bundled.
export type { SimulationCartridge, InobCharacter, WorldColorPalette, GherkinTask, OSProfile, OsSkin, OsAppId, Mood, VerifierError } from '@cf/types/cartridge';
export type { Scorecard } from '@cf/jira/debriefPoster';
export type { ScrubResult, WorkflowIR, ScrubTelemetry } from '@cf/privacy/piiScrubber';
export type { FeedEvent } from '@cf/mcp/feed';
export type { CartridgeIndexEntry, GateStatus, FinalizeResult } from '@cf/verifier/finalizeAndVerify';
export type { ProbeSummary } from '@cf/verifier/brain3dProbe';
export type { SecretMetadata, ElementBinding } from '@cf/vault/secretVault';
export type { NpcTurnOutput } from '@cf/runtime/npcBridge';

export interface ScrubView {
  draftId: string;
  workflowIR: import('@cf/privacy/piiScrubber').WorkflowIR;
  telemetry: import('@cf/privacy/piiScrubber').ScrubTelemetry;
  aliasPreviewDiff: Array<{ type: string; alias: string; maskedPreview: string }>;
  scrubbedExcerpt: string;
  rawExcerptForOwner: string;
  teamworkGraph: { status: string; linkedItems: number; note?: string };
  source: string;
}

export interface WorkspaceState {
  module: string;
  issueKey: string | null;
  projectKey: string | null;
  mcp: { appId: string | null; url: string };
  vault: { availableKeys: import('@cf/vault/secretVault').SecretMetadata[]; elements?: import('@cf/vault/secretVault').ElementBinding[]; rule: string };
  cartridges: import('@cf/verifier/finalizeAndVerify').CartridgeIndexEntry[];
  feed: import('@cf/mcp/feed').FeedEvent[];
  latestVerification: LatestVerification | null;
  latestDraftId: string | null;
  domains: Array<{ id: string; label: string; grading: string }>;
}

export interface LatestVerification {
  at: number;
  status: 'PASS' | 'FAILED';
  gates: import('@cf/verifier/finalizeAndVerify').GateStatus[];
  errors: import('@cf/types/cartridge').VerifierError[];
  probe?: import('@cf/verifier/brain3dProbe').ProbeSummary;
  draftId?: string;
  cartridgeId?: string;
}
