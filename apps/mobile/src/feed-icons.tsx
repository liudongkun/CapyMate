import {
  BookOpen,
  Boxes,
  Code2,
  FlaskConical,
  Globe2,
  GraduationCap,
  Route,
  Wrench,
} from "lucide-react-native";
import { View } from "react-native";
import type { FeedItem } from "../../../packages/domain/src/feed";

const categories = [
  {
    pattern: /IELTS|雅思|备考|口语|托福|language learning/i,
    icon: GraduationCap,
    tint: "#F8EBDC",
    ink: "#8D5933",
  },
  { pattern: /\brout(?:e|er|ing)\b|路由|模型选择/i, icon: Route, tint: "#E1F0EA", ink: "#2D6657" },
  {
    pattern: /\bbenchmark\b|\bevaluation\b|评测|基准测试/i,
    icon: FlaskConical,
    tint: "#ECE9F8",
    ink: "#624F96",
  },
  {
    pattern: /\brelease\b|\bv\d+\.\d+|版本|更新日志/i,
    icon: Boxes,
    tint: "#E6EEF9",
    ink: "#375C8A",
  },
  {
    pattern: /\btutorial\b|\bhow.to\b|教程|实践指南/i,
    icon: Wrench,
    tint: "#F8EBDD",
    ink: "#86592E",
  },
];

export function FeedSourceIcon({ item }: { item: FeedItem }) {
  const match = categories.find(({ pattern }) => pattern.test(item.title));
  const fallback =
    item.source === "arxiv.org"
      ? { icon: BookOpen, tint: "#ECE9F8", ink: "#624F96" }
      : item.source === "github.com"
        ? { icon: Code2, tint: "#E6EEF9", ink: "#375C8A" }
        : { icon: Globe2, tint: "#E5EFEB", ink: "#326254" };
  const { icon: Icon, tint, ink } = match ?? fallback;
  return (
    <View
      accessible={false}
      style={{
        width: 39,
        height: 39,
        borderRadius: 12,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tint,
        borderColor: `${ink}18`,
        borderWidth: 1,
      }}
    >
      <Icon size={20} strokeWidth={1.8} color={ink} />
    </View>
  );
}
