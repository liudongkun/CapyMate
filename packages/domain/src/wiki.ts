import { z } from "zod";

export const wikiPageKindSchema = z.enum(["topic", "entity", "source", "index", "log"]);
export type WikiPageKind = z.infer<typeof wikiPageKindSchema>;

export const wikiConfigSchema = z.object({
  id: z.literal("config"),
  enabled: z.boolean(),
  updatedAt: z.string(),
});
export type WikiConfig = z.infer<typeof wikiConfigSchema>;

export const wikiIngestInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  content: z.string().trim().min(1).max(200_000),
  filename: z.string().trim().min(1).max(120).optional(),
  sourceUrl: z.string().trim().max(2048).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  useModel: z.boolean().optional(),
  createStubEntities: z.boolean().optional(),
});
export type WikiIngestInput = z.infer<typeof wikiIngestInputSchema>;

export const wikiToggleSchema = z.object({
  enabled: z.boolean(),
});

export interface WikiRawSource {
  id: string;
  filename: string;
  relativePath: string;
  title: string;
  sha256: string;
  chars: number;
  sourceUrl?: string;
  ingestedAt: string;
  compiledPages: string[];
}

export interface WikiPageSummary {
  path: string;
  title: string;
  kind: WikiPageKind;
  summary: string;
  tags: string[];
  links: string[];
  sources: string[];
  conflictCount: number;
  updatedAt: string;
}

export interface WikiPageDetail extends WikiPageSummary {
  content: string;
  truncated: boolean;
}

export interface WikiSearchHit {
  path: string;
  title: string;
  kind: WikiPageKind;
  score: number;
  snippet: string;
  links: string[];
  sources: string[];
}

export interface WikiLintReport {
  checkedAt: string;
  totalRaw: number;
  totalPages: number;
  brokenLinks: Array<{ fromPath: string; target: string }>;
  orphanPages: string[];
  conflicts: Array<{ path: string; line: string }>;
}

export interface WikiCompileStats {
  relatedPagesRead: number;
  backlinksAdded: number;
  stubsCreated: number;
  conflictsFound: number;
}

export interface WikiIngestResult {
  deduplicated: boolean;
  method: "llm" | "deterministic" | "cached";
  rawSource: WikiRawSource;
  updatedPages: WikiPageSummary[];
  compileStats?: WikiCompileStats;
  lint: WikiLintReport;
}

export interface WikiExternalSyncResult {
  configured: boolean;
  importedCount: number;
  skippedCount: number;
  pagesSynced: number;
}

export interface WikiOverview {
  enabled: boolean;
  rootDir: string;
  schemaPreview: string;
  totalRaw: number;
  totalPages: number;
  rawSources: WikiRawSource[];
  pages: WikiPageSummary[];
  logTail: string[];
  lint: WikiLintReport;
}
