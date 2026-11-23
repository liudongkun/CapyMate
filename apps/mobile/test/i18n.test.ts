import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import ts from "typescript";
import { browserConsole } from "../../server/src/browser-console.ts";
import { browserConsoleLanguage } from "../src/browser-console-language.ts";
import { getLanguage, getLocale, subscribeLanguage, t, updateLanguage } from "../src/i18n-core.ts";
import { zhCN } from "../src/locales/zh-CN.ts";
import { relativeDate } from "../src/relative-date.ts";

afterEach(() => updateLanguage("en"));

test("language changes notify mounted views and English can be restored", () => {
  let updates = 0;
  const stop = subscribeLanguage(() => updates++);
  updateLanguage("zh-CN");
  assert.equal(getLanguage(), "zh-CN");
  assert.equal(getLocale(), "zh-CN");
  assert.equal(t("Apps & settings"), "应用与设置");
  updateLanguage("zh-CN");
  assert.equal(updates, 1);
  updateLanguage("en");
  assert.equal(t("Apps & settings"), "Apps & settings");
  stop();
  updateLanguage("zh-CN");
  assert.equal(updates, 2);
});

test("interpolation preserves source data, zero and unknown values", () => {
  updateLanguage("zh-CN");
  assert.equal(t("Every {0} min · {1} checks", { 0: 15, 1: 0 }), "每 15 分钟一次 · 已检查 0 次");
  assert.equal(t("Watch for “{0}”", { 0: "Calendar" }), "监测是否出现「Calendar」");
  assert.equal(t("I wrote my own note in English."), "I wrote my own note in English.");
  assert.equal(t(null), null);
  assert.equal(t(0), 0);
  assert.equal(t("View {0}"), "查看{0}");
});

test("saved system notifications translate without changing stored text", () => {
  updateLanguage("zh-CN");
  const original =
    "Enter the form values you want to use. Supported fields: full_name, consent. The original PDF will stay intact.";
  assert.equal(t(original), "请输入表单内容。支持的字段：full_name, consent。原始 PDF 会保留。");
  assert.equal(original.startsWith("Enter"), true);
  assert.equal(t("4 transactions · 110.99 spent"), "4 条交易 · 支出 110.99");
});

test("dates follow language while retaining the instant", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  updateLanguage("zh-CN");
  assert.equal(relativeDate(new Date(now - 120000).toISOString(), now), "2 分钟前");
  updateLanguage("en");
  assert.equal(relativeDate(new Date(now - 120000).toISOString(), now), "2m ago");
});

test("browser console language preserves signed parameters and external desktop URLs", () => {
  const url =
    "http://localhost:8787/api/browsers/abc/console?owner=owner&expires=123&signature=abc";
  const localized = new URL(browserConsoleLanguage(url, "zh-CN"));
  assert.equal(localized.searchParams.get("lang"), "zh-CN");
  assert.equal(localized.searchParams.get("signature"), "abc");
  assert.equal(localized.searchParams.get("owner"), "owner");
  assert.equal(
    browserConsoleLanguage("https://desktop.example/view?token=Browser", "zh-CN"),
    "https://desktop.example/view?token=Browser",
  );
  const preview = "http://Browser.example/preview?signature=Browser";
  const html = browserConsole(preview, "zh-CN");
  assert.ok(html.includes('<html lang="zh-CN">'));
  assert.ok(html.includes("输入到当前选中的字段"));
  assert.ok(html.includes("实时连接"));
  assert.ok(html.includes(preview));
  assert.ok(browserConsole(preview).includes("Type into the selected field"));
});

test("all explicitly rendered application copy has Chinese translations", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const source = join(root, "src");
  const files = [
    join(root, "App.tsx"),
    ...readdirSync(source)
      .filter((file) => file.endsWith(".tsx"))
      .map((file) => join(source, file)),
  ];
  const unchanged = new Set([
    "OpenFuse",
    "OpenBot",
    "PDF",
    "Gmail",
    "CopilotKit Intelligence",
    "America/Los_Angeles",
    "pwd",
  ]);
  const missing = new Set<string>();
  for (const file of files) {
    const ast = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && node.expression.getText(ast) === "t") {
        const argument = node.arguments[0];
        if (argument && ts.isStringLiteral(argument)) {
          const key = argument.text;
          const technical = /^(https?:|\w+@|date,description,amount,category|\{")/.test(key);
          const hasCopy = /[A-Za-z]{2,}/.test(key.replace(/\{\w+\}/g, "").replace(/KB/g, ""));
          if (hasCopy && !technical && !unchanged.has(key) && !Object.hasOwn(zhCN, key))
            missing.add(key);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  assert.deepEqual([...missing], []);
  for (const [english, chinese] of Object.entries(zhCN)) {
    const expected = new Set(english.match(/\{\w+\}/g));
    for (const variable of chinese.match(/\{\w+\}/g) ?? [])
      assert.ok(expected.has(variable), english);
  }
});
