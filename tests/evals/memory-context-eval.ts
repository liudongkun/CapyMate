import { buildMemoryContext } from "../../apps/server/src/memory/context-builder.ts";
import { extractMemoryDeterministic } from "../../apps/server/src/memory/extractor.ts";
import {
  reconcileMemory,
  resolveEffectivePreference,
} from "../../apps/server/src/memory/reconciler.ts";
import { estimateTokens } from "../../apps/server/src/memory/tokens.ts";
import type { AgentMemory, MemoryEntityRef } from "../../packages/domain/src/memory.ts";

/**
 * Reproducible holdout benchmark for Memory & Context Engineering.
 * Measures:
 * 1. Holdout scoped preference accuracy (unseen Chinese/English phrasings & conflict chains)
 * 2. Context Engineering token budget reduction, stale-memory leakage prevention, and target recall
 *
 * Offline deterministic evaluation (no live LLM/network calls).
 */

const now = Date.parse("2026-12-21T16:00:00+08:00");
const dayMs = 86_400_000;

interface HoldoutCase {
  id: string;
  description: string;
  history: string[];
  target: MemoryEntityRef;
  expectedLeadMinutes: number;
}

const holdoutCases: HoldoutCase[] = [
  {
    id: "H1",
    description: "英文长期默认偏好 (3 hours before)",
    history: ["Always remind me 3 hours before all interviews."],
    target: { kind: "interview", company: "DeepTech", round: "Round 1", reference: "DT-2026-101" },
    expectedLeadMinutes: 180,
  },
  {
    id: "H2",
    description: "中文半小时单次例外 + 长期默认并存",
    history: ["以后面试默认提前4小时提醒。", "只有字节跳动二面ZJ-2026-009这场提前半小时提醒。"],
    target: { kind: "interview", company: "字节跳动", round: "二面", reference: "ZJ-2026-009" },
    expectedLeadMinutes: 30,
  },
  {
    id: "H3",
    description: "同公司另一场面试不受一面例外影响，回退到最新长期默认",
    history: ["以后面试默认提前4小时提醒。", "只有字节跳动二面ZJ-2026-009这场提前半小时提醒。"],
    target: { kind: "interview", company: "字节跳动", round: "三面", reference: "ZJ-2026-010" },
    expectedLeadMinutes: 240,
  },
  {
    id: "H4",
    description: "长期默认连续冲突更新 (1天 -> 4小时 -> 1.5小时)",
    history: [
      "以后所有面试提前1天提醒。",
      "以后所有面试改成提前4小时提醒。",
      "以后面试统一提前一个半小时提醒。",
    ],
    target: { kind: "interview", company: "云帆智算", round: "一面", reference: "YF-2026-021" },
    expectedLeadMinutes: 90,
  },
  {
    id: "H5",
    description: "长期默认更新后，已有的单次实体例外仍然保留",
    history: [
      "以后所有面试提前1天提醒。",
      "只有云帆智算一面YF-2026-021这场提前45分钟提醒。",
      "以后所有面试改成提前3小时提醒。",
    ],
    target: { kind: "interview", company: "云帆智算", round: "一面", reference: "YF-2026-021" },
    expectedLeadMinutes: 45,
  },
  {
    id: "H6",
    description: "同一实体例外本身被二次修改 (2小时 -> 30分钟)",
    history: [
      "以后所有面试提前1天提醒。",
      "只有极光一面JG-2026-088这场提前2小时提醒。",
      "极光一面JG-2026-088这场改成提前30分钟提醒，仅此一次。",
    ],
    target: { kind: "interview", company: "极光", round: "一面", reference: "JG-2026-088" },
    expectedLeadMinutes: 30,
  },
  {
    id: "H7",
    description: "无编号时按公司+轮次匹配单次例外",
    history: ["以后面试默认提前一天提醒。", "这次腾讯终面提前1小时30分钟提醒。"],
    target: { kind: "interview", company: "腾讯", round: "终面", reference: "TX-2026-999" },
    expectedLeadMinutes: 90,
  },
  {
    id: "H8",
    description: "复合句中例外与默认并述时仅应用例外值于目标实体",
    history: [
      "以后所有面试提前一天提醒。",
      "只对阿里一面AL-2026-005这场提前1小时提醒，其他面试仍提前一天。",
    ],
    target: { kind: "interview", company: "阿里", round: "一面", reference: "AL-2026-005" },
    expectedLeadMinutes: 60,
  },
];

function runHoldoutPreferenceEval() {
  let naiveCorrect = 0;
  let layeredCorrect = 0;
  const details = holdoutCases.map((item) => {
    // Naive baseline: fixed 24h (1440 min) without preference scope resolution.
    const naiveMinutes = 1440;
    if (naiveMinutes === item.expectedLeadMinutes) naiveCorrect++;

    let store: AgentMemory[] = [];
    item.history.forEach((text, index) => {
      const candidate = extractMemoryDeterministic(text);
      const outcome = reconcileMemory(store, candidate, {
        source: "You",
        now: now - (item.history.length - index) * 60_000,
      });
      const supersededIds = new Set(outcome.superseded.map((m) => m.id));
      store = [
        ...store.filter((m) => !supersededIds.has(m.id) && m.id !== outcome.record.id),
        ...outcome.superseded,
        outcome.record,
      ];
    });
    const resolved = resolveEffectivePreference(
      store,
      "interview.reminder_lead_minutes",
      item.target,
      now,
    );
    const layeredMinutes = typeof resolved?.value === "number" ? resolved.value : 1440;
    if (layeredMinutes === item.expectedLeadMinutes) layeredCorrect++;

    return {
      id: item.id,
      description: item.description,
      expected: item.expectedLeadMinutes,
      naive: naiveMinutes,
      layered: layeredMinutes,
      pass: layeredMinutes === item.expectedLeadMinutes,
    };
  });

  return {
    total: holdoutCases.length,
    naiveCorrect,
    layeredCorrect,
    naiveAccuracy: Number(((naiveCorrect / holdoutCases.length) * 100).toFixed(1)),
    layeredAccuracy: Number(((layeredCorrect / holdoutCases.length) * 100).toFixed(1)),
    details,
  };
}

function runContextBudgetEval() {
  // Seed a realistic 50-memory workspace:
  // - 8 superseded stale preferences (conflict history)
  // - 10 active profile rules
  // - 4 active entity-scoped interview exceptions
  // - 28 background episodic notes of varying ages (1..90 days old)
  const records: AgentMemory[] = [];
  const pushReconciled = (text: string, ageDays: number, id?: string) => {
    const outcome = reconcileMemory(records, extractMemoryDeterministic(text), {
      id,
      source: "You",
      now: now - ageDays * dayMs,
    });
    const supersededIds = new Set(outcome.superseded.map((m) => m.id));
    for (let i = records.length - 1; i >= 0; i--) {
      if (supersededIds.has(records[i].id) || records[i].id === outcome.record.id) {
        records.splice(i, 1);
      }
    }
    records.push(...outcome.superseded, outcome.record);
  };

  // Conflict chain generating superseded stale preferences
  pushReconciled("以后所有面试提前2天提醒我。", 90, "stale-1");
  pushReconciled("以后所有面试提前1天提醒我。", 60, "stale-2");
  pushReconciled("以后所有面试提前6小时提醒我。", 30, "stale-3");
  pushReconciled("以后所有面试提前3小时提醒我。", 15, "stale-4");
  pushReconciled("以后所有面试提前两小时提醒我。", 2, "active-interview-default");

  pushReconciled("工作日早上9点前不要安排会议。", 80, "stale-sched-1");
  pushReconciled("工作日早上10点前不要安排会议。", 20, "active-no-morning-meeting");

  pushReconciled("请保持简洁直接的回复风格，不要过度寒暄。", 40, "active-tone");
  pushReconciled("我平时偏好线上视频面试，尽量避免跨城线下奔波。", 35, "active-remote");
  pushReconciled(
    "我日常关注 LLM Agent、上下文工程和分布式系统方向的技术动态。",
    25,
    "active-topics",
  );
  pushReconciled(
    "财务月度支出统计默认按人民币结算，重点标记餐饮和订阅类开销。",
    18,
    "active-finance",
  );

  // Scoped exceptions
  pushReconciled("只有星河科技一面XH-2026-001这场提前30分钟提醒。", 1, "exc-xinghe-r1");
  pushReconciled("只有字节跳动二面ZJ-2026-009这场提前1小时提醒。", 3, "exc-byte-r2");
  pushReconciled("这次云帆智算终面需要准备系统设计白板和过往项目架构图。", 2, "exc-yunfan");
  pushReconciled("本周五下午2点到4点要参加组会汇报，不能排其他外部日程。", 1, "exc-friday");

  // 35 episodic notes with realistic length and recency spread
  for (let i = 0; i < 35; i++) {
    records.push({
      id: `ep-noise-${i}`,
      text: `历史记录 #${i + 1}：上周整理过一份关于日常购物清单、周末咖啡馆打卡地点和旅行打包物品的备忘，暂时不需要采取进一步操作。`,
      source: "User confirmed in chat",
      createdAt: new Date(now - (12 + i * 2) * dayMs).toISOString(),
      updatedAt: new Date(now - (12 + i * 2) * dayMs).toISOString(),
      lastAccessedAt: new Date(now - (12 + i * 2) * dayMs).toISOString(),
      layer: "episodic",
      scope: "session",
      status: "active",
      importance: 0.45,
      confidence: 0.8,
      reinforcementCount: 1,
      tags: ["misc", "errands"],
    });
  }

  const naiveDump = JSON.stringify(records.map((m) => ({ text: m.text, source: m.source })));
  const naiveTokens = estimateTokens(naiveDump);
  const totalStaleCount = records.filter((m) => m.status === "superseded").length;

  const queries: Array<{
    id: string;
    query: string;
    entity?: MemoryEntityRef;
    expectedIds: string[];
    maxTokens: number;
  }> = [
    {
      id: "Q1",
      query: "帮我确认星河科技一面XH-2026-001的面试提醒和上午日程安排",
      entity: { kind: "interview", company: "星河科技", round: "一面", reference: "XH-2026-001" },
      expectedIds: ["exc-xinghe-r1", "active-interview-default", "active-no-morning-meeting"],
      maxTokens: 320,
    },
    {
      id: "Q2",
      query: "准备云帆智算终面的架构图和白板内容",
      expectedIds: ["exc-yunfan", "active-interview-default"],
      maxTokens: 280,
    },
    {
      id: "Q3",
      query: "汇总本月财务支出账单里的餐饮和订阅开销",
      expectedIds: ["active-finance"],
      maxTokens: 240,
    },
    {
      id: "Q4",
      query: "周五下午能不能约一场字节跳动二面ZJ-2026-009？",
      entity: { kind: "interview", company: "字节跳动", round: "二面", reference: "ZJ-2026-009" },
      expectedIds: ["exc-byte-r2", "exc-friday"],
      maxTokens: 300,
    },
  ];

  let totalBudgetedTokens = 0;
  let totalTargetHits = 0;
  let totalTargetCount = 0;
  let totalStaleLeaked = 0;

  const queryResults = queries.map((item) => {
    const bundle = buildMemoryContext(records, {
      query: item.query,
      entity: item.entity,
      maxTokens: item.maxTokens,
      now,
    });
    const includedIds = new Set([
      ...bundle.profile.map((m) => m.memory.id),
      ...bundle.episodic.map((m) => m.memory.id),
      ...bundle.taskState.map((m) => m.memory.id),
    ]);
    const hits = item.expectedIds.filter((id) => includedIds.has(id)).length;
    const staleLeaked = [...includedIds].filter((id) => id.startsWith("stale-")).length;

    totalBudgetedTokens += bundle.trace.usedTokens;
    totalTargetHits += hits;
    totalTargetCount += item.expectedIds.length;
    totalStaleLeaked += staleLeaked;

    return {
      id: item.id,
      naiveTokens,
      budgetedTokens: bundle.trace.usedTokens,
      tokenSavedPct: Number(
        (((naiveTokens - bundle.trace.usedTokens) / naiveTokens) * 100).toFixed(1),
      ),
      targetRecall: `${hits}/${item.expectedIds.length}`,
      staleLeaked,
      includedCount: bundle.trace.includedCount,
      droppedCount: bundle.trace.droppedCount,
    };
  });

  const avgBudgetedTokens = Math.round(totalBudgetedTokens / queries.length);
  return {
    totalMemoriesInStore: records.length,
    supersededInStore: totalStaleCount,
    naiveDumpTokens: naiveTokens,
    avgBudgetedTokens,
    avgTokenReductionPct: Number(
      (((naiveTokens - avgBudgetedTokens) / naiveTokens) * 100).toFixed(1),
    ),
    naiveStaleLeakedPerQuery: totalStaleCount,
    layeredStaleLeakedTotal: totalStaleLeaked,
    targetRecallRate: Number(((totalTargetHits / totalTargetCount) * 100).toFixed(1)),
    queries: queryResults,
  };
}

const report = {
  evaluation: "Memory & Context Engineering 离线留出集与上下文预算对照评测",
  clock: new Date(now).toISOString(),
  holdoutPreferences: runHoldoutPreferenceEval(),
  contextEngineering: runContextBudgetEval(),
};

console.log(JSON.stringify(report, null, 2));
