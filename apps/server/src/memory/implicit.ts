const chitchatOrPureQuery =
  /^(?:你好|hi|hello|谢谢|好的|ok|收到|继续|continue|帮我查|查一下|看看|有没有|几点了|什么时候)[！!？?。\s]*$/i;

const implicitPreferenceCue =
  /(?:以后|之后|今后|默认|平时|一般|总是|习惯|喜欢|偏好|更倾向|尽量|不要安排|别安排|不排|忌口|过敏|只有|仅对|只对|这次|这场|仅此一次|提前\s*[零一二两兩三四五六七八九十\d半]|(?:请用|保持)[^。！？\n]{0,12}(?:简洁|简短|直接|详细|英文|中文)|(?:回复|沟通|表达)(?:风格|语气)|我日常关注|我关注|我在准备|always|prefer|normally|from now on|don't schedule|do not schedule|remind me|only for|this interview|keep\s+(?:replies|responses)?\s*(?:concise|brief))/i;

/**
 * Low-cost deterministic gate deciding whether a user utterance contains durable
 * preferences, constraints, profile facts, or entity exceptions worth mining into memory.
 * Prevents burning tokens or polluting durable memory on greetings and pure lookup queries.
 */
export function hasImplicitMemoryCue(text: string): boolean {
  const cleaned = text
    .replace(/^\[Sent:[^\]]+\]\s*/i, "")
    .replace(/<turn_context[\s\S]*?<\/turn_context>/g, "")
    .trim();
  if (cleaned.length < 6 || cleaned.length > 2000) return false;
  if (chitchatOrPureQuery.test(cleaned)) return false;
  // Pure questions without a declarative preference statement should not auto-write memory.
  const isPureQuestion =
    /[？?]$/.test(cleaned) &&
    !/^(?:以后|默认|只有|仅对|只对|我平时|我喜欢|我习惯|工作日)/.test(cleaned) &&
    !/(?:改成|改为|调整为|提前.+提醒|不要安排)/.test(cleaned);
  if (isPureQuestion) return false;
  return implicitPreferenceCue.test(cleaned);
}

export function stripTurnDecorations(text: string): string {
  return text
    .replace(/^\[Sent:[^\]]+\]\s*/i, "")
    .replace(/<turn_context[\s\S]*?<\/turn_context>/g, "")
    .trim();
}
