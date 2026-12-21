export interface DomesticLlmPreset {
  id: string;
  aliases: readonly string[];
  displayName: string;
  defaultBaseUrl: string;
  apiKeyEnv: string;
  baseUrlEnv: string;
  defaultModel: string;
  defaultEmbeddingModel?: string;
  wireFormat: "chat_completions" | "responses";
}

/**
 * First-class registry for mainstream Chinese LLM gateways using OpenAI-compatible APIs.
 * Allows users to configure e.g. `MODEL=deepseek/deepseek-chat` with `DEEPSEEK_API_KEY`
 * without manually juggling `OPENAI_BASE_URL` and `OPENAI_CHAT_COMPLETIONS=true`.
 */
export const domesticLlmPresets: readonly DomesticLlmPreset[] = [
  {
    id: "deepseek",
    aliases: ["deepseek"],
    displayName: "DeepSeek 深度求索",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    baseUrlEnv: "DEEPSEEK_BASE_URL",
    defaultModel: "deepseek-chat",
    wireFormat: "chat_completions",
  },
  {
    id: "qwen",
    aliases: ["qwen", "dashscope", "aliyun"],
    displayName: "阿里通义千问 (DashScope)",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiKeyEnv: "DASHSCOPE_API_KEY",
    baseUrlEnv: "DASHSCOPE_BASE_URL",
    defaultModel: "qwen-plus",
    defaultEmbeddingModel: "text-embedding-v3",
    wireFormat: "chat_completions",
  },
  {
    id: "doubao",
    aliases: ["doubao", "ark", "volcengine"],
    displayName: "火山方舟豆包 (Volcengine Ark)",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    apiKeyEnv: "ARK_API_KEY",
    baseUrlEnv: "ARK_BASE_URL",
    defaultModel: "doubao-1-5-pro-32k-250115",
    wireFormat: "chat_completions",
  },
  {
    id: "zhipu",
    aliases: ["zhipu", "glm", "bigmodel"],
    displayName: "智谱清言 (BigModel GLM)",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    apiKeyEnv: "ZHIPU_API_KEY",
    baseUrlEnv: "ZHIPU_BASE_URL",
    defaultModel: "glm-4-plus",
    defaultEmbeddingModel: "embedding-3",
    wireFormat: "chat_completions",
  },
  {
    id: "moonshot",
    aliases: ["moonshot", "kimi"],
    displayName: "月之暗面 Kimi (Moonshot)",
    defaultBaseUrl: "https://api.moonshot.cn/v1",
    apiKeyEnv: "MOONSHOT_API_KEY",
    baseUrlEnv: "MOONSHOT_BASE_URL",
    defaultModel: "kimi-k2-0711-preview",
    wireFormat: "chat_completions",
  },
  {
    id: "siliconflow",
    aliases: ["siliconflow"],
    displayName: "硅基流动 (SiliconFlow)",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    apiKeyEnv: "SILICONFLOW_API_KEY",
    baseUrlEnv: "SILICONFLOW_BASE_URL",
    defaultModel: "deepseek-ai/DeepSeek-V3",
    defaultEmbeddingModel: "BAAI/bge-m3",
    wireFormat: "chat_completions",
  },
];

const presetByAlias = new Map<string, DomesticLlmPreset>();
for (const preset of domesticLlmPresets) {
  for (const alias of preset.aliases) {
    presetByAlias.set(alias.toLowerCase(), preset);
  }
}

export function findDomesticLlmPreset(provider: string): DomesticLlmPreset | undefined {
  return presetByAlias.get(provider.trim().toLowerCase());
}

export interface ResolvedDomesticLlm {
  preset: DomesticLlmPreset;
  modelId: string;
  baseURL: string;
  apiKey?: string;
}

export function resolveDomesticLlm(
  provider: string,
  modelId: string,
  env: Record<string, string | undefined> = process.env,
): ResolvedDomesticLlm | null {
  const preset = findDomesticLlmPreset(provider);
  if (!preset) return null;
  const baseURL = (env[preset.baseUrlEnv]?.trim() || preset.defaultBaseUrl).replace(/\/+$/, "");
  const apiKey = env[preset.apiKeyEnv]?.trim() || env.OPENAI_API_KEY?.trim();
  return {
    preset,
    modelId: modelId.trim() || preset.defaultModel,
    baseURL,
    apiKey,
  };
}

export function hasAnyDomesticLlmKey(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return domesticLlmPresets.some((preset) => Boolean(env[preset.apiKeyEnv]?.trim()));
}

export function domesticLlmStatusList(env: Record<string, string | undefined> = process.env) {
  return domesticLlmPresets.map((preset) => ({
    id: preset.id,
    aliases: preset.aliases,
    displayName: preset.displayName,
    defaultBaseUrl: preset.defaultBaseUrl,
    defaultModel: preset.defaultModel,
    defaultEmbeddingModel: preset.defaultEmbeddingModel ?? null,
    apiKeyEnv: preset.apiKeyEnv,
    configured: Boolean(env[preset.apiKeyEnv]?.trim()),
  }));
}
