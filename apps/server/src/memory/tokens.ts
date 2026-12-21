const cjkChar = /\p{Script=Han}/u;
const latinWord = /[a-z0-9]+(?:[-_.][a-z0-9]+)*/gi;

const synonymGroups: readonly (readonly string[])[] = [
  ["面试", "interview", "一面", "二面", "三面", "终面", "round"],
  ["提醒", "通知", "闹钟", "reminder", "remind", "alert", "notify"],
  ["改期", "延期", "调整时间", "reschedule", "postpone", "move"],
  ["取消", "cancel", "cancelled"],
  ["日历", "日程", "会议", "calendar", "schedule", "meeting", "event"],
  ["邮件", "邮箱", "mail", "email", "inbox", "hr"],
  ["偏好", "习惯", "默认", "preference", "default", "always"],
  ["例外", "这次", "这场", "临时", "exception", "only", "once"],
  ["任务", "进度", "待办", "task", "progress", "todo", "blocked"],
  ["预算", "消费", "支出", "账单", "finance", "budget", "spending"],
];

const synonymExpansion = new Map<string, string[]>();
for (const group of synonymGroups) {
  for (const term of group) {
    synonymExpansion.set(term, [...group]);
  }
}

/**
 * Conservative bilingual token estimator:
 * - CJK characters count as ~0.85 tokens each (rounded up)
 * - ASCII / Latin text counts as ~1 token per 4 chars
 * Avoids external tokenizer binaries while keeping budget enforcement reliable.
 */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of trimmed) {
    if (cjkChar.test(ch)) cjk++;
    else other++;
  }
  return Math.max(1, Math.ceil(cjk * 0.85 + other / 4));
}

export function normalizeText(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Extract bilingual lexical features: Latin words + CJK unigrams/bigrams + light domain synonyms. */
export function extractTerms(text: string, expandSynonyms = false): Set<string> {
  const normalized = normalizeText(text);
  const terms = new Set<string>();
  for (const match of normalized.match(latinWord) ?? []) {
    if (match.length >= 2) terms.add(match);
  }
  const hanRuns = normalized.match(/\p{Script=Han}+/gu) ?? [];
  for (const run of hanRuns) {
    if (run.length === 1) {
      terms.add(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i++) {
      terms.add(run.slice(i, i + 2));
    }
    if (run.length <= 4) terms.add(run);
  }
  if (expandSynonyms) {
    for (const term of [...terms]) {
      const group = synonymExpansion.get(term);
      if (group) {
        for (const alias of group) terms.add(alias);
      }
    }
  }
  return terms;
}

/** Symmetric-tilted overlap score in [0, 1] favoring high query coverage. */
export function lexicalSimilarity(query: string, document: string): number {
  const qNorm = normalizeText(query);
  const dNorm = normalizeText(document);
  if (!qNorm || !dNorm) return 0;
  if (qNorm === dNorm) return 1;

  const qTerms = extractTerms(qNorm, true);
  const dTerms = extractTerms(dNorm, true);
  if (!qTerms.size || !dTerms.size) return 0;

  let overlap = 0;
  for (const term of qTerms) {
    if (dTerms.has(term)) overlap++;
  }
  if (overlap === 0) return 0;
  const queryCoverage = overlap / qTerms.size;
  const dice = (2 * overlap) / (qTerms.size + dTerms.size);
  return Math.min(1, 0.7 * queryCoverage + 0.3 * dice);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA <= 0 || normB <= 0) return 0;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  // Clamp cosine into [0, 1] for relevance blending.
  return Math.max(0, Math.min(1, raw));
}

export interface EmbeddingConfig {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  fetchImpl?: typeof fetch;
}

export function embeddingConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): EmbeddingConfig | null {
  const model = env.MEMORY_EMBEDDING_MODEL?.trim() || env.OPENAI_EMBEDDING_MODEL?.trim();
  const explicitKey = env.MEMORY_EMBEDDING_API_KEY?.trim() || env.OPENAI_API_KEY?.trim();
  if (model && explicitKey) {
    const baseUrl = (
      env.MEMORY_EMBEDDING_BASE_URL?.trim() ||
      env.OPENAI_BASE_URL?.trim() ||
      "https://api.openai.com/v1"
    ).replace(/\/+$/, "");
    return { apiKey: explicitKey, baseUrl, model };
  }
  // Auto-resolve domestic embedding gateways when opted in via MEMORY_EMBEDDING_AUTO=true.
  if (env.MEMORY_EMBEDDING_AUTO === "true") {
    const domesticCandidates: Array<{
      keyEnv: string;
      baseEnv: string;
      baseUrl: string;
      model: string;
    }> = [
      {
        keyEnv: "DASHSCOPE_API_KEY",
        baseEnv: "DASHSCOPE_BASE_URL",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        model: "text-embedding-v3",
      },
      {
        keyEnv: "ZHIPU_API_KEY",
        baseEnv: "ZHIPU_BASE_URL",
        baseUrl: "https://open.bigmodel.cn/api/paas/v4",
        model: "embedding-3",
      },
      {
        keyEnv: "SILICONFLOW_API_KEY",
        baseEnv: "SILICONFLOW_BASE_URL",
        baseUrl: "https://api.siliconflow.cn/v1",
        model: "BAAI/bge-m3",
      },
    ];
    for (const candidate of domesticCandidates) {
      const key = env[candidate.keyEnv]?.trim();
      if (!key) continue;
      return {
        apiKey: key,
        baseUrl: (env[candidate.baseEnv]?.trim() || candidate.baseUrl).replace(/\/+$/, ""),
        model: model || candidate.model,
      };
    }
  }
  return null;
}

/** Optional OpenAI-compatible embeddings client. Returns null on network/config unavailability. */
export async function fetchEmbedding(
  text: string,
  config: EmbeddingConfig | null,
): Promise<{ vector: number[]; model: string } | null> {
  if (!config?.apiKey || !config.model || !text.trim()) return null;
  const fetchFn = config.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchFn(`${config.baseUrl ?? "https://api.openai.com/v1"}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        input: text.slice(0, 4000),
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      data?: Array<{ embedding?: unknown }>;
    };
    const vector = payload.data?.[0]?.embedding;
    if (
      !Array.isArray(vector) ||
      !vector.length ||
      !vector.every((value) => typeof value === "number" && Number.isFinite(value))
    )
      return null;
    return { vector, model: config.model };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
