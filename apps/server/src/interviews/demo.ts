import type { Mail } from "../../../../packages/domain/src/index.ts";

export const interviewDemoScenarios = [
  "invite",
  "reschedule",
  "duplicate",
  "late",
  "second_round",
  "cancel",
] as const;
export type InterviewDemoScenario = (typeof interviewDemoScenarios)[number];

export function interviewDemoMail(scenario: InterviewDemoScenario): Mail {
  const second = scenario === "second_round";
  const action =
    scenario === "cancel"
      ? "取消"
      : scenario === "reschedule" || scenario === "duplicate"
        ? "改期"
        : "邀请";
  const changed = action === "改期";
  const id = scenario === "duplicate" ? "reschedule" : scenario;
  const date =
    scenario === "cancel"
      ? "2026-11-23T11:00:00+08:00"
      : second
        ? "2026-11-23T10:00:00+08:00"
        : changed
          ? "2026-11-23T09:00:00+08:00"
          : "2026-11-23T08:00:00+08:00";
  const start = second
    ? "2026-11-26T17:00:00+08:00"
    : changed
      ? "2026-11-26T16:00:00+08:00"
      : "2026-11-25T15:00:00+08:00";
  const end = second
    ? "2026-11-26T18:00:00+08:00"
    : changed
      ? "2026-11-26T17:00:00+08:00"
      : "2026-11-25T16:00:00+08:00";
  return {
    id: `interview-demo-${id}`,
    threadId: "interview-demo-xinghe",
    from: "hr@xinghe.example",
    sender: "星河科技招聘组",
    to: ["candidate@example.com"],
    subject: `面试${action} · 星河科技 · ${second ? "二面" : "一面"}`,
    date,
    unread: true,
    label: "Interview demo",
    attachments: [],
    body: [
      "您好，这是一封用于本地演示的模拟面试邮件。",
      "公司：星河科技",
      `轮次：${second ? "二面" : "一面"}`,
      `面试编号：${second ? "XH-2026-002" : "XH-2026-001"}`,
      `操作：${action}`,
      ...(action === "取消"
        ? ["本轮面试已取消，请取消相关提醒。"]
        : [
            changed
              ? "原定周三下午三点的面试改为周四下午四点，请以本邮件为准。"
              : second
                ? "邀请您参加二面。"
                : "邀请您于周三下午三点参加一面。",
            `开始：${start}`,
            `结束：${end}`,
            "时区：Asia/Shanghai",
            "地点：线上会议",
          ]),
      "此邮件使用虚构公司和邮箱，仅用于本地验收。",
    ].join("\n"),
  };
}
