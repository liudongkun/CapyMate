import { z } from "zod";

export const feedSettingsSchema = z.object({
  topics: z.array(z.string().trim().min(2).max(120)).min(1).max(5),
  sources: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/),
    )
    .max(8),
  intervalHours: z.number().int().min(6).max(168),
  enabled: z.boolean(),
});
export type FeedSettings = z.infer<typeof feedSettingsSchema>;
export const feedFeedbackSchema = z.enum(["like", "save", "read", "hide"]);

export type FeedTranslation = { title: string; summary: string };

export type FeedItem = {
  id: string;
  title: string;
  url: string;
  source: string;
  topic: string;
  excerpt: string;
  publishedAt?: string;
  foundAt: string;
  action: boolean;
  liked?: boolean;
  saved?: boolean;
  read?: boolean;
  hidden?: boolean;
};

export type FeedStatus = {
  settings: FeedSettings;
  items: FeedItem[];
  lastRun?: { at: string; added: number; outcome: "ok" | "partial" | "failed" };
  nextRunAt?: string | null;
  refreshing: boolean;
  searchEnabled: boolean;
};
