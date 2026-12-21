import { createHash } from "node:crypto";
import { z } from "zod";
import type { PushProactiveEventInput } from "../../domain/src/proactive.ts";

export interface DomesticMediaSource {
  id: string;
  name: string;
  category: string;
  url: string;
  description: string;
}

export const domesticMediaPresets: readonly DomesticMediaSource[] = [
  {
    id: "sspai",
    name: "少数派",
    category: "效率与数字生活",
    url: "https://sspai.com/feed",
    description: "高质量中文数字工具、效率与 AI 工作流精选",
  },
  {
    id: "ruanyifeng",
    name: "阮一峰的网络日志",
    category: "技术周刊与工程",
    url: "https://www.ruanyifeng.com/blog/atom.xml",
    description: "科技爱好者周刊与前沿工程实践文章",
  },
  {
    id: "infoq-cn",
    name: "InfoQ 中文",
    category: "架构与 AI 工程",
    url: "https://www.infoq.cn/feed",
    description: "面向软件架构师与大模型工程团队的中文深度资讯",
  },
  {
    id: "36kr-ai",
    name: "36氪科技",
    category: "科技与产业动态",
    url: "https://36kr.com/feed",
    description: "国内科技创业、AI 产品与行业快讯",
  },
];

export const domesticFeedItemSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  sourceName: z.string().min(1),
  title: z.string().min(1).max(300),
  url: z.url({ protocol: /^https?$/ }).max(4096),
  summary: z.string().max(1000),
  publishedAt: z.string(),
});
export type DomesticFeedArticle = z.infer<typeof domesticFeedItemSchema>;

const privateHostPattern =
  /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[?::1\]?|172\.(?:1[6-9]|2\d|3[01])\.)/i;

/** Block private/loopback hosts to prevent SSRF when users add custom RSS/Atom URLs. */
export function assertSafeFeedUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (!["https:", "http:"].includes(parsed.protocol)) {
    throw new Error("Only http(s) feed URLs are allowed");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Feed URL must not embed credentials");
  }
  if (privateHostPattern.test(parsed.hostname)) {
    throw new Error(`Feed host "${parsed.hostname}" is blocked by SSRF policy`);
  }
  return parsed;
}

function unescapeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function readTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = re.exec(block);
  return match ? unescapeXml(match[1]) : "";
}

function readAtomLink(block: string): string {
  const hrefMatch = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  if (hrefMatch?.[1]) return hrefMatch[1].trim();
  return readTag(block, "link");
}

/**
 * Parse RSS 2.0 (<item>) or Atom 1.0 (<entry>) XML into normalized domestic feed articles.
 */
export function parseRssOrAtomXml(
  xml: string,
  source: { id: string; name: string },
  limit = 10,
): DomesticFeedArticle[] {
  const articles: DomesticFeedArticle[] = [];
  const itemMatches = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  const entryMatches = itemMatches.length
    ? []
    : [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
  const blocks = (itemMatches.length ? itemMatches : entryMatches).slice(0, Math.max(1, limit));

  for (const match of blocks) {
    const block = match[1];
    const title = readTag(block, "title");
    const url = itemMatches.length ? readTag(block, "link") : readAtomLink(block);
    if (!title || !url) continue;
    try {
      const checkedUrl = new URL(url);
      if (!["http:", "https:"].includes(checkedUrl.protocol)) continue;
    } catch {
      continue;
    }
    const rawSummary =
      readTag(block, "description") || readTag(block, "summary") || readTag(block, "content");
    const rawDate =
      readTag(block, "pubDate") ||
      readTag(block, "published") ||
      readTag(block, "updated") ||
      readTag(block, "dc:date");
    const parsedDate = rawDate ? Date.parse(rawDate) : Number.NaN;
    const publishedAt = Number.isFinite(parsedDate)
      ? new Date(parsedDate).toISOString()
      : new Date().toISOString();
    const id = createHash("sha256").update(`${source.id}:${url}`).digest("hex").slice(0, 24);
    articles.push({
      id,
      sourceId: source.id,
      sourceName: source.name,
      title: title.slice(0, 300),
      url,
      summary: rawSummary.slice(0, 600),
      publishedAt,
    });
  }
  return articles;
}

export async function fetchDomesticFeed(
  source: { id: string; name: string; url: string },
  options: { limit?: number; fetchImpl?: typeof fetch; allowPrivateUrl?: boolean } = {},
): Promise<DomesticFeedArticle[]> {
  if (!options.allowPrivateUrl) assertSafeFeedUrl(source.url);
  const fetchFn = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchFn(source.url, {
      headers: {
        "User-Agent": "OpenFuse-Personal-Agent/0.1 (+https://github.com/liudongkun/openfuse)",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Feed HTTP ${res.status} from ${source.name}`);
    const xml = (await res.text()).slice(0, 1_000_000);
    return parseRssOrAtomXml(xml, source, options.limit ?? 10);
  } finally {
    clearTimeout(timeout);
  }
}

/** Convert parsed domestic media articles into canonical ProactiveEvent inputs. */
export function domesticArticleToProactiveEvent(
  article: DomesticFeedArticle,
): PushProactiveEventInput {
  return {
    source: "feed",
    type: "feed.discovery",
    title: article.title,
    summary: `[${article.sourceName}] ${article.summary}`,
    occurredAt: article.publishedAt,
    fingerprint: createHash("sha256")
      .update(`domestic-feed:${article.sourceId}:${article.url}`)
      .digest("hex"),
    entity: { kind: "topic", label: article.sourceName },
    payload: {
      feedItemId: article.id,
      topic: article.sourceName,
      source: article.sourceName,
      url: article.url,
      domesticSourceId: article.sourceId,
    },
  };
}
