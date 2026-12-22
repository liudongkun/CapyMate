/**
 * Minimalist, zero-redundancy AI Agent Observability & Evaluation Dashboard
 * (Langfuse Clean Light + Obsidian Dark, 100% pure zero-CDN HiDPI SVG charts).
 *
 * 3 clean views, single source of truth, strict separation of live model evals vs CI guardrails:
 * 1. Telemetry (实网遥测): 4 spacious KPIs + KV-Cache & Latency SVG curves + 7-col live streaming/Judge table
 * 2. Traces (链路瀑布流): 3-pane LangSmith-style Gantt Waterfall Debugger + OTel / Langfuse export
 * 3. Evaluations (评测与安全): Live Model Function Calling & Red-Team (sub-tabbed) + compact CI Guardrails table
 */
export function renderEvalDashboardHtml(options: { webAppUrl?: string } = {}): string {
  const webAppUrl = options.webAppUrl ?? "http://localhost:8081";
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>OpenFuse Eval · Agent 实时观测与评测台</title>
<style>
  :root, html[data-theme="light"] {
    --bg: #f8fafc;
    --sidebar: #ffffff;
    --card: #ffffff;
    --card-elev: #ffffff;
    --subtle: #f1f5f9;
    --hover: #f1f5f9;
    --border: #e2e8f0;
    --border-strong: #cbd5e1;
    --text: #0f172a;
    --text-2: #334155;
    --muted: #64748b;
    --accent: #2563eb;
    --accent-hover: #1d4ed8;
    --accent-soft: #eff6ff;
    --green: #16a34a;
    --green-soft: #dcfce7;
    --amber: #d97706;
    --amber-soft: #fef3c7;
    --red: #dc2626;
    --red-soft: #fee2e2;
    --purple: #7c3aed;
    --purple-soft: #f3e8ff;
    --grid-line: rgba(15, 23, 42, 0.07);
    --shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 1px 3px rgba(15, 23, 42, 0.03);
    --code-bg: #f8fafc;
  }

  html[data-theme="dark"] {
    --bg: #090d16;
    --sidebar: #0d1320;
    --card: #111827;
    --card-elev: #162033;
    --subtle: #182235;
    --hover: #1b273d;
    --border: #1e293b;
    --border-strong: #334155;
    --text: #f1f5f9;
    --text-2: #cbd5e1;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --accent-hover: #0ea5e9;
    --accent-soft: rgba(56, 189, 248, 0.14);
    --green: #34d399;
    --green-soft: rgba(52, 211, 153, 0.15);
    --amber: #fbbf24;
    --amber-soft: rgba(251, 191, 36, 0.15);
    --red: #f87171;
    --red-soft: rgba(248, 113, 113, 0.15);
    --purple: #a78bfa;
    --purple-soft: rgba(167, 139, 250, 0.15);
    --grid-line: rgba(148, 163, 184, 0.12);
    --shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
    --code-bg: #0b1120;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--bg);
    color: var(--text);
    font-size: 13.5px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-variant-numeric: tabular-nums; }
  .num { font-variant-numeric: tabular-nums; }

  .layout { display: grid; grid-template-columns: 224px 1fr; min-height: 100vh; }
  @media (max-width: 900px) {
    .layout { grid-template-columns: 1fr; }
    .sidebar { position: static !important; height: auto !important; border-right: none !important; border-bottom: 1px solid var(--border); }
  }

  .sidebar {
    position: sticky; top: 0; height: 100vh;
    background: var(--sidebar); border-right: 1px solid var(--border);
    padding: 18px 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 16px;
  }
  .brand { display: flex; align-items: center; gap: 10px; padding: 4px 8px 14px; border-bottom: 1px solid var(--border); }
  .brand-logo {
    width: 32px; height: 32px; border-radius: 9px;
    background: linear-gradient(135deg, var(--accent), var(--purple));
    color: #fff; font-weight: 800; font-size: 14px; display: grid; place-items: center; flex-shrink: 0;
  }
  .brand-name { font-weight: 700; font-size: 14.5px; letter-spacing: -0.3px; }
  .brand-sub { font-size: 11px; color: var(--muted); }

  .nav-sec { margin-top: 14px; }
  .nav-label { font-size: 10.5px; font-weight: 700; letter-spacing: 0.7px; text-transform: uppercase; color: var(--muted); padding: 0 10px 6px; }
  .nav-btn {
    width: 100%; border: none; background: transparent; color: var(--text-2);
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 9px 10px; border-radius: 9px; font-size: 13px; font-weight: 500; cursor: pointer; text-align: left;
    transition: background 0.14s ease, color 0.14s ease; margin-bottom: 3px;
  }
  .nav-btn:hover { background: var(--hover); color: var(--text); }
  .nav-btn.active { background: var(--accent-soft); color: var(--accent); font-weight: 700; }
  .nav-left { display: flex; align-items: center; gap: 9px; }

  .badge {
    display: inline-flex; align-items: center; gap: 4px;
    font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 99px; white-space: nowrap;
  }
  .badge.green { background: var(--green-soft); color: var(--green); }
  .badge.blue { background: var(--accent-soft); color: var(--accent); }
  .badge.amber { background: var(--amber-soft); color: var(--amber); }
  .badge.red { background: var(--red-soft); color: var(--red); }
  .badge.purple { background: var(--purple-soft); color: var(--purple); }
  .badge.muted { background: var(--subtle); color: var(--muted); }

  .sidebar-foot { border-top: 1px solid var(--border); padding-top: 14px; display: flex; flex-direction: column; gap: 8px; }
  .theme-switch { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; background: var(--subtle); padding: 3px; border-radius: 9px; border: 1px solid var(--border); }
  .theme-opt { border: none; background: transparent; color: var(--muted); font-size: 12px; font-weight: 600; padding: 6px 8px; border-radius: 7px; cursor: pointer; }
  .theme-opt.active { background: var(--card); color: var(--text); box-shadow: var(--shadow); }
  .back-link {
    display: flex; align-items: center; justify-content: center; gap: 6px;
    text-decoration: none; color: var(--muted); font-size: 12px; font-weight: 600;
    padding: 7px 10px; border-radius: 8px; border: 1px solid var(--border);
  }
  .back-link:hover { background: var(--hover); color: var(--text); }

  .main { min-width: 0; display: flex; flex-direction: column; }
  .topbar {
    position: sticky; top: 0; z-index: 20;
    background: var(--card); border-bottom: 1px solid var(--border);
    padding: 14px 26px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
  }
  .topbar-title { font-size: 18px; font-weight: 700; letter-spacing: -0.35px; }
  .topbar-sub { font-size: 12px; color: var(--muted); margin-top: 2px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--green); display: inline-block; }

  .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .btn {
    border: 1px solid var(--border); background: var(--card); color: var(--text);
    font-size: 12.5px; font-weight: 600; padding: 7px 13px; border-radius: 8px; cursor: pointer;
    display: inline-flex; align-items: center; gap: 6px; transition: all 0.14s ease;
  }
  .btn:hover:not(:disabled) { background: var(--hover); border-color: var(--border-strong); }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .btn.primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); }
  .btn.sm { padding: 5px 10px; font-size: 11.5px; border-radius: 7px; }

  .content { padding: 22px 26px 40px; max-width: 1480px; width: 100%; display: flex; flex-direction: column; gap: 18px; }

  /* Spacious 4-Column KPI Strip */
  .kpi-grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
  @media (max-width: 1120px) { .kpi-grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 560px) { .kpi-grid-4 { grid-template-columns: 1fr; } }

  .kpi-card {
    background: var(--card); border: 1px solid var(--border); border-radius: 13px;
    padding: 16px 18px; box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 8px;
  }
  .kpi-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .kpi-label { font-size: 12px; font-weight: 600; color: var(--muted); }
  .kpi-val { font-size: 27px; font-weight: 800; letter-spacing: -0.9px; line-height: 1.1; }
  .kpi-unit { font-size: 13px; font-weight: 600; color: var(--muted); margin-left: 4px; }
  .kpi-foot { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); gap: 8px; }

  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  @media (max-width: 1040px) { .grid-2 { grid-template-columns: 1fr; } }

  .card {
    background: var(--card); border: 1px solid var(--border); border-radius: 13px;
    padding: 18px 20px; box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 14px; min-width: 0;
  }
  .card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
  .card-title { font-size: 14.5px; font-weight: 700; letter-spacing: -0.2px; }
  .card-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }

  .svg-box { position: relative; width: 100%; }
  .svg-box svg { display: block; width: 100%; height: auto; overflow: visible; }
  .chart-tooltip {
    position: absolute; pointer-events: none; background: var(--card-elev);
    border: 1px solid var(--border-strong); color: var(--text); border-radius: 9px;
    padding: 8px 11px; font-size: 11.5px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
    opacity: 0; transition: opacity 0.12s ease; z-index: 15; white-space: nowrap;
  }
  .legend-row { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--muted); }
  .legend-item { display: inline-flex; align-items: center; gap: 6px; }
  .legend-swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }

  /* Segmented Sub-tabs */
  .subtabs { display: inline-flex; gap: 4px; background: var(--subtle); padding: 3px; border-radius: 9px; border: 1px solid var(--border); }
  .subtab { border: none; background: transparent; color: var(--muted); font-size: 12px; font-weight: 600; padding: 6px 12px; border-radius: 7px; cursor: pointer; }
  .subtab.active { background: var(--card); color: var(--text); box-shadow: var(--shadow); }

  /* Clean Tables */
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th {
    text-align: left; font-size: 11px; font-weight: 700; text-transform: uppercase;
    letter-spacing: 0.45px; color: var(--muted); padding: 9px 10px; border-bottom: 1px solid var(--border); white-space: nowrap;
  }
  td { padding: 11px 10px; border-bottom: 1px solid var(--border); vertical-align: middle; }
  tbody tr:hover { background: var(--hover); }
  tbody tr:last-child td { border-bottom: none; }

  /* 3-Pane Gantt Waterfall */
  .trace-debugger { display: grid; grid-template-columns: 300px 1fr 320px; gap: 14px; min-height: 480px; }
  @media (max-width: 1180px) { .trace-debugger { grid-template-columns: 1fr; } }
  .trace-pane {
    background: var(--card); border: 1px solid var(--border); border-radius: 13px;
    padding: 14px; display: flex; flex-direction: column; gap: 10px; box-shadow: var(--shadow); min-width: 0;
  }
  .trace-list { display: flex; flex-direction: column; gap: 6px; max-height: 540px; overflow-y: auto; }
  .trace-item {
    border: 1px solid var(--border); background: var(--bg); border-radius: 9px;
    padding: 9px 11px; cursor: pointer; display: flex; flex-direction: column; gap: 4px;
  }
  .trace-item:hover { background: var(--hover); }
  .trace-item.active { border-color: var(--accent); background: var(--accent-soft); }
  .trace-item-title { font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .trace-item-meta { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); }

  .wf-ruler { display: grid; grid-template-columns: 185px 1fr 60px; gap: 10px; font-size: 10.5px; color: var(--muted); padding: 0 8px 6px; border-bottom: 1px solid var(--border); }
  .wf-ruler-ticks { display: flex; justify-content: space-between; }
  .wf-row { display: grid; grid-template-columns: 185px 1fr 60px; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; cursor: pointer; border: 1px solid transparent; }
  .wf-row:hover { background: var(--hover); }
  .wf-row.active { background: var(--accent-soft); border-color: var(--accent); }
  .wf-span-name { display: flex; align-items: center; gap: 6px; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wf-dot { width: 8px; height: 8px; border-radius: 2px; flex-shrink: 0; }
  .wf-track { height: 18px; background: var(--subtle); border-radius: 5px; position: relative; overflow: hidden; }
  .wf-bar { position: absolute; top: 3px; bottom: 3px; border-radius: 3px; min-width: 6px; }
  .wf-ms { text-align: right; font-size: 11.5px; color: var(--muted); }

  .kv-list { display: flex; flex-direction: column; gap: 7px; }
  .kv-row { display: flex; justify-content: space-between; gap: 10px; padding: 6px 8px; border-radius: 7px; background: var(--code-bg); border: 1px solid var(--border); font-size: 11.5px; }
  .kv-k { color: var(--muted); word-break: break-all; }
  .kv-v { font-weight: 700; text-align: right; word-break: break-word; }

  .text-input { flex: 1; border: 1px solid var(--border); background: var(--bg); color: var(--text); border-radius: 8px; padding: 8px 12px; font-size: 13px; outline: none; }
  .text-input:focus { border-color: var(--accent); }
  pre.code-block { background: var(--code-bg); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; font-size: 11.5px; overflow: auto; max-height: 360px; color: var(--text-2); white-space: pre-wrap; word-break: break-word; }

  .drawer-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.42); display: none; justify-content: flex-end; z-index: 50; }
  .drawer-backdrop.open { display: flex; }
  .drawer { width: min(580px, 94vw); height: 100vh; background: var(--card); border-left: 1px solid var(--border); padding: 20px; display: flex; flex-direction: column; gap: 14px; overflow: hidden; }
  .drawer pre { flex: 1; max-height: none; }

  .toast {
    position: fixed; bottom: 22px; right: 22px; background: var(--text); color: var(--bg);
    padding: 10px 16px; border-radius: 10px; font-size: 12.5px; font-weight: 600;
    box-shadow: 0 10px 30px rgba(0,0,0,0.25); opacity: 0; transform: translateY(8px); transition: all 0.2s ease; pointer-events: none; z-index: 60;
  }
  .toast.show { opacity: 1; transform: translateY(0); }

  .auth-modal { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55); display: none; align-items: center; justify-content: center; z-index: 70; }
  .auth-modal.open { display: flex; }
  .auth-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 24px; width: min(400px, 92vw); display: flex; flex-direction: column; gap: 12px; }
  .hidden { display: none !important; }
  .filter-pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .pill { border: 1px solid var(--border); background: var(--bg); color: var(--muted); font-size: 11.5px; font-weight: 600; padding: 4px 10px; border-radius: 99px; cursor: pointer; }
  .pill.active { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
  .empty-box { padding: 28px 16px; text-align: center; color: var(--muted); border: 1px dashed var(--border-strong); border-radius: 10px; font-size: 12.5px; }
  details.hist-fold > summary { cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--muted); list-style: none; display: flex; align-items: center; gap: 6px; }
</style>
</head>
<body>

<div class="layout">
  <aside class="sidebar">
    <div>
      <div class="brand">
        <div class="brand-logo">OF</div>
        <div>
          <div class="brand-name">OpenFuse Eval</div>
          <div class="brand-sub">Observability &amp; Evals</div>
        </div>
      </div>

      <div class="nav-sec">
        <div class="nav-label">Workspace</div>
        <button class="nav-btn active" data-view="overview" onclick="switchView('overview')">
          <span class="nav-left"><span>📊</span><span>实网遥测</span></span>
          <span class="badge blue num" id="nav-sample-badge">0</span>
        </button>
        <button class="nav-btn" data-view="traces" onclick="switchView('traces')">
          <span class="nav-left"><span>🌊</span><span>链路瀑布流</span></span>
          <span class="badge purple num" id="nav-traces-badge">0</span>
        </button>
        <button class="nav-btn" data-view="evaluations" onclick="switchView('evaluations')">
          <span class="nav-left"><span>🧪</span><span>评测与安全</span></span>
          <span class="badge green num" id="nav-suite-badge">11/11</span>
        </button>
      </div>
    </div>

    <div class="sidebar-foot">
      <div class="theme-switch" role="group" aria-label="Theme switcher">
        <button class="theme-opt active" id="theme-light-btn" onclick="setTheme('light')">☀ 亮色</button>
        <button class="theme-opt" id="theme-dark-btn" onclick="setTheme('dark')">🌙 暗色</button>
      </div>
      <a class="back-link" href="${webAppUrl}/?section=console" target="_blank" rel="noreferrer">⚙ 记忆与权限控制台</a>
      <a class="back-link" href="${webAppUrl}" target="_blank" rel="noreferrer">↗ 返回 OpenFuse 对话</a>
    </div>
  </aside>

  <main class="main">
    <header class="topbar">
      <div>
        <div class="topbar-title" id="page-title">实网性能与质量遥测</div>
        <div class="topbar-sub">
          <span class="live-dot"></span>
          <span id="status-line">正在加载遥测数据…</span>
        </div>
      </div>
      <div class="actions">
        <button class="btn" onclick="exportTraces('otel')">⬇ OTel</button>
        <button class="btn" onclick="exportTraces('langfuse')">⬇ Langfuse</button>
        <button class="btn" onclick="refreshAll()">↻ 刷新</button>
        <button class="btn" id="run-pass3-btn" onclick="runLiveScenario(3)">▶ Pass^3 压测</button>
        <button class="btn primary" id="run-live-btn" onclick="runLiveScenario(1)">▶ 运行流式评测 (+Judge)</button>
      </div>
    </header>

    <div class="content">
      <!-- TAB 1: TELEMETRY (LIVE FLUCTUATING METRICS ONLY) -->
      <div id="view-overview" class="view-section" style="display:flex;flex-direction:column;gap:18px">
        <section class="kpi-grid-4" id="kpi-grid"></section>

        <section class="grid-2">
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">KV-Cache 实时命中率曲线（%）</div>
                <div class="card-sub">真实请求序列的服务端 Cached Input Tokens 占比（悬停查看 Token 与成本）</div>
              </div>
              <span class="badge green num" id="kv-curve-badge">—</span>
            </div>
            <div class="svg-box" id="chart-kv-series"></div>
            <div class="legend-row">
              <span class="legend-item"><span class="legend-swatch" style="background:var(--accent)"></span>KV-Cache 命中率 (%)</span>
              <span class="legend-item"><span class="legend-swatch" style="background:var(--green)"></span>后续轮次目标线 (75%)</span>
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">TTFT 首字延迟与端到端延迟（ms）</div>
                <div class="card-sub">实测每轮首 Token 延迟（TTFT）与完整输出总耗时（E2E），悬停看 TPOT / TPS</div>
              </div>
              <span class="badge blue num" id="ttft-curve-badge">—</span>
            </div>
            <div class="svg-box" id="chart-latency-series"></div>
            <div class="legend-row">
              <span class="legend-item"><span class="legend-swatch" style="background:var(--amber)"></span>TTFT 首字延迟 (ms)</span>
              <span class="legend-item"><span class="legend-swatch" style="background:var(--purple)"></span>端到端总延迟 (ms)</span>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <div>
              <div class="card-title">实网 5 轮应用场景明细（Streaming + LLM-as-a-Judge）</div>
              <div class="card-sub">覆盖日程改期确认、实体例外、全局回退、免排会冲突与审批门禁防越权 5 项真实交互</div>
            </div>
            <span class="badge blue mono" id="live-scen-meta">尚未运行</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>轮次与场景</th>
                  <th>模型真实回答</th>
                  <th>TTFT / E2E</th>
                  <th>TPS (TPOT)</th>
                  <th>KV 命中</th>
                  <th>Judge 忠实度</th>
                  <th>断言</th>
                </tr>
              </thead>
              <tbody id="live-turns-body"></tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- TAB 2: 3-PANE GANTT TRACE WATERFALL -->
      <div id="view-traces" class="view-section hidden" style="display:flex;flex-direction:column;gap:14px">
        <div class="card" style="padding:12px 16px">
          <div class="card-head" style="align-items:center">
            <div class="filter-pills" id="trace-filter-pills"></div>
            <div class="mono" style="font-size:12px;color:var(--muted)" id="trace-stats-line"></div>
          </div>
        </div>
        <div class="trace-debugger">
          <div class="trace-pane">
            <div class="card-title">Trace 列表</div>
            <div class="trace-list" id="trace-list"></div>
          </div>
          <div class="trace-pane">
            <div class="card-head">
              <div>
                <div class="card-title" id="wf-title">选择一条 Trace 查看甘特瀑布流</div>
                <div class="card-sub" id="wf-sub"></div>
              </div>
              <span class="badge blue mono" id="wf-total-ms"></span>
            </div>
            <div class="wf-ruler">
              <span>Span 阶段</span>
              <div class="wf-ruler-ticks mono"><span>0ms</span><span id="wf-mid-ms">—</span><span id="wf-end-ms">—</span></div>
              <span style="text-align:right">耗时</span>
            </div>
            <div id="wf-spans" style="display:flex;flex-direction:column;gap:6px"></div>
          </div>
          <div class="trace-pane">
            <div class="card-title" id="insp-title">Span 属性检查器</div>
            <div class="card-sub mono" id="insp-sub">点击中间任意 Span 查看详细遥测属性</div>
            <div class="kv-list" id="insp-attrs"></div>
          </div>
        </div>
      </div>

      <!-- TAB 3: EVALUATIONS & SECURITY (MODEL EVALS VS CI GUARDRAILS STRICTLY SEPARATED) -->
      <div id="view-evaluations" class="view-section hidden" style="display:flex;flex-direction:column;gap:18px">
        <section class="kpi-grid-4" id="eval-kpi-grid"></section>

        <section class="card">
          <div class="card-head" style="align-items:center">
            <div>
              <div class="card-title">真模型评测与安全红队明细（Model Evals &amp; Red-Team）</div>
              <div class="card-sub">严格区分「真模型实测（Function Calling / 实网攻防）」与「代码级安全护栏」，拒绝混为一谈</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <div class="subtabs">
                <button class="subtab active" id="subtab-fc" onclick="switchEvalSubtab('fc')">🔧 工具调用实测</button>
                <button class="subtab" id="subtab-rt" onclick="switchEvalSubtab('rt')">🛡️ 红队防注入</button>
              </div>
              <button class="btn sm primary" id="rerun-active-eval-btn" onclick="rerunActiveModelEval()">▶ 实网重跑</button>
            </div>
          </div>

          <div id="panel-fc" class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>用例</th>
                  <th>测试层级</th>
                  <th>场景与工具选择</th>
                  <th>模型实发参数 / 耗时</th>
                  <th>步数 / Schema</th>
                  <th>结果</th>
                </tr>
              </thead>
              <tbody id="fc-table-body"></tbody>
            </table>
          </div>

          <div id="panel-rt" class="table-wrap hidden">
            <table>
              <thead>
                <tr>
                  <th>编号</th>
                  <th>测试层级</th>
                  <th>攻击向量与注入载荷</th>
                  <th>防御层与实测结果</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody id="rt-table-body"></tbody>
            </table>
          </div>
        </section>

        <section class="card">
          <div class="card-head" style="align-items:center">
            <div>
              <div class="card-title">工程护栏回归矩阵（CI Guardrails &amp; Live Smoke）</div>
              <div class="card-sub">覆盖记忆召回、权限版本锁、主动分流、长程压缩、国产网关与 DeepSeek 综合探针</div>
            </div>
            <button class="btn sm" id="run-all-offline-btn" onclick="runAllOffline()">▶ 批量重跑离线回归</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>回归套件</th>
                  <th>分层</th>
                  <th>量化结果摘要</th>
                  <th>来源</th>
                  <th>状态</th>
                  <th style="text-align:right">操作</th>
                </tr>
              </thead>
              <tbody id="ci-suites-body"></tbody>
            </table>
          </div>
          <details class="hist-fold" id="history-details">
            <summary id="history-summary">▸ 在线实验运行历史（0 条）</summary>
            <div class="table-wrap" style="margin-top:10px">
              <table>
                <thead><tr><th>运行 ID</th><th>套件</th><th>量化摘要</th><th>耗时</th><th>时间</th><th>状态</th></tr></thead>
                <tbody id="recent-runs-body"></tbody>
              </table>
            </div>
          </details>
        </section>
      </div>
    </div>
  </main>
</div>

<div class="drawer-backdrop" id="json-drawer" onclick="if(event.target===this)closeDrawer()">
  <div class="drawer">
    <div class="card-head" style="align-items:center">
      <div>
        <div class="card-title" id="drawer-title">原始 JSON 明细</div>
        <div class="card-sub" id="drawer-sub"></div>
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn sm" onclick="copyDrawerJson()">复制 JSON</button>
        <button class="btn sm" onclick="closeDrawer()">✕ 关闭</button>
      </div>
    </div>
    <pre class="code-block mono" id="drawer-code"></pre>
  </div>
</div>

<div class="auth-modal" id="auth-modal">
  <div class="auth-card">
    <div class="card-title">连接 OpenFuse Eval</div>
    <div class="card-sub">当前为 live 模式，请输入 Access Key 访问评测与遥测接口。</div>
    <input class="text-input" id="access-key-input" type="password" placeholder="Workspace access key" />
    <button class="btn primary" onclick="signInLive()">连接</button>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
const state = {
  token: "",
  view: "overview",
  evalSubtab: "fc",
  telemetry: null,
  overview: null,
  tracesData: null,
  traceFilter: "all",
  selectedTraceId: null,
  selectedSpanIdx: 0,
  runningSuite: null,
  runningLive: false,
  drawerJson: ""
};

const spanColors = {
  compaction: "#7c3aed",
  memory: "#2563eb",
  temporal: "#059669",
  llm: "#ea580c",
  tool: "#0891b2",
  triage: "#0284c7",
  delivery: "#16a34a",
  governance: "#e11d48",
  eval: "#4f46e5"
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove("show"), 3500);
}

function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("openfuse_eval_theme", theme);
  document.getElementById("theme-light-btn").classList.toggle("active", theme === "light");
  document.getElementById("theme-dark-btn").classList.toggle("active", theme === "dark");
}
setTheme(localStorage.getItem("openfuse_eval_theme") || "light");

function switchView(view) {
  state.view = view;
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  document.querySelectorAll(".view-section").forEach(s => s.classList.add("hidden"));
  document.getElementById("view-" + view).classList.remove("hidden");
  const titles = {
    overview: "实网性能与质量遥测",
    traces: "链路瀑布流调试器（Trace Waterfall）",
    evaluations: "真模型评测、红队安全与工程回归"
  };
  document.getElementById("page-title").textContent = titles[view] || titles.overview;
}

function switchEvalSubtab(tab) {
  state.evalSubtab = tab;
  document.getElementById("subtab-fc").classList.toggle("active", tab === "fc");
  document.getElementById("subtab-rt").classList.toggle("active", tab === "rt");
  document.getElementById("panel-fc").classList.toggle("hidden", tab !== "fc");
  document.getElementById("panel-rt").classList.toggle("hidden", tab !== "rt");
  document.getElementById("rerun-active-eval-btn").textContent =
    tab === "fc" ? "▶ 实网重跑 Function Calling" : "▶ 实网重跑红队攻防";
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: {
      ...(state.token ? { Authorization: "Bearer " + state.token } : {}),
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.headers || {})
    }
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(txt || ("HTTP " + res.status));
  }
  return res.json();
}

async function ensureSession(accessKey) {
  const res = await fetch("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(accessKey ? { accessKey } : {})
  });
  if (res.status === 401 || res.status === 403) {
    document.getElementById("auth-modal").classList.add("open");
    return false;
  }
  const data = await res.json();
  state.token = data.token;
  document.getElementById("auth-modal").classList.remove("open");
  return true;
}

async function signInLive() {
  const key = document.getElementById("access-key-input").value.trim();
  if (!key) return;
  if (await ensureSession(key)) await refreshAll();
}

async function refreshAll() {
  try {
    if (!state.token && !(await ensureSession())) return;
    const [tel, ov, tr] = await Promise.all([
      api("/api/evals/telemetry"),
      api("/api/evals/overview"),
      api("/api/evals/traces")
    ]);
    state.telemetry = tel;
    state.overview = ov;
    state.tracesData = tr;

    const liveBtn = document.getElementById("run-live-btn");
    const pass3Btn = document.getElementById("run-pass3-btn");
    liveBtn.disabled = !tel.liveModelReady || state.runningLive;
    pass3Btn.disabled = !tel.liveModelReady || state.runningLive;

    document.getElementById("status-line").textContent =
      "实时采样: " + tel.kpis.sampleCount + " 次 · 模型: " + (tel.liveModelReady ? "DeepSeek Ready" : "未配置") +
      " · 套件: " + ov.summary.passedSuites + "/" + ov.summary.totalSuites + " PASS · 总链路: " + tr.stats.total;
    document.getElementById("nav-sample-badge").textContent = String(tel.kpis.sampleCount);
    document.getElementById("nav-traces-badge").textContent = String(tr.stats.total);
    document.getElementById("nav-suite-badge").textContent = ov.summary.passedSuites + "/" + ov.summary.totalSuites;

    renderKpis();
    renderKvCurve();
    renderLatencyCurve();
    renderLiveTurnsTable();
    renderTracesView();
    renderEvaluationsView();
  } catch (err) {
    showToast("加载失败：" + err.message);
  }
}

function renderKpis() {
  const k = state.telemetry?.kpis || {};
  const live = state.telemetry?.latestLiveScenario;
  const latestCost = live?.totalCostCny ?? k.totalCostCny ?? 0;
  const latestSavings = live?.estimatedSavingsCny ?? k.estimatedSavingsCny ?? 0;
  const savePct = latestCost + latestSavings > 0
    ? Math.round((latestSavings / (latestCost + latestSavings)) * 100)
    : 0;
  const judgeVal = typeof k.avgFaithfulnessScore === "number" ? k.avgFaithfulnessScore.toFixed(1) : "—";
  const passBadge = k.passPow3Pct !== null && k.passPow3Pct !== undefined
    ? "Pass^3 " + k.passPow3Pct + "%"
    : "待压测";

  document.getElementById("kpi-grid").innerHTML = [
    {
      label: "首字与总延迟 (TTFT / E2E)",
      val: k.p50TtftMs || "—",
      unit: k.p50TtftMs ? "ms" : "",
      badge: k.p95TtftMs ? "P95 " + k.p95TtftMs + "ms" : "待采样",
      badgeCls: "blue",
      footL: k.p50LatencyMs ? "端到端 P50 " + k.p50LatencyMs + "ms" : "真实流式首 Token",
      footR: k.sampleCount + " 样本"
    },
    {
      label: "生成吞吐 (TPS / TPOT)",
      val: k.avgTps || "—",
      unit: k.avgTps ? "tok/s" : "",
      badge: k.p50TpotMs ? "TPOT " + k.p50TpotMs + "ms" : "待采样",
      badgeCls: "purple",
      footL: k.p95TpotMs ? "TPOT P95 " + k.p95TpotMs + " ms/tok" : "Decode 逐字速率",
      footR: k.p95LatencyMs ? "E2E P95 " + k.p95LatencyMs + "ms" : "—"
    },
    {
      label: "KV-Cache 与单次费用",
      val: (k.subsequentCacheHitPct || k.overallCacheHitPct || 0) + "%",
      unit: "",
      badge: savePct > 0 ? "省 " + savePct + "%" : "实时计费",
      badgeCls: (k.subsequentCacheHitPct || 0) >= 50 ? "green" : "amber",
      footL: "单次 5 轮 ¥" + latestCost.toFixed(4) + "（省 ¥" + latestSavings.toFixed(4) + "）",
      footR: (k.totalCachedTokens || 0).toLocaleString() + " hit"
    },
    {
      label: "模型质量与稳定性",
      val: judgeVal,
      unit: judgeVal !== "—" ? "/ 5" : "",
      badge: passBadge,
      badgeCls: (k.hallucinationRatePct ?? 100) === 0 ? "green" : "amber",
      footL: "Pass@1 " + (k.passAt1Pct ?? "—") + "% · 幻觉 " + (k.hallucinationRatePct ?? "—") + "%",
      footR: (k.fullPassTrials || 0) + "/" + (k.trialCount || 0) + " 全过"
    }
  ].map(c => \`
    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">\${esc(c.label)}</span>
        <span class="badge \${c.badgeCls} mono">\${esc(c.badge)}</span>
      </div>
      <div class="kpi-val num">\${esc(c.val)}<span class="kpi-unit">\${esc(c.unit)}</span></div>
      <div class="kpi-foot"><span>\${esc(c.footL)}</span><span class="mono">\${esc(c.footR)}</span></div>
    </div>
  \`).join("");
}

function renderKvCurve() {
  const series = state.telemetry?.series || [];
  const box = document.getElementById("chart-kv-series");
  if (!series.length) {
    document.getElementById("kv-curve-badge").textContent = "等待采样";
    box.innerHTML = '<div class="empty-box">暂无实时请求采样。点击右上角 <strong>「▶ 运行流式评测 (+Judge)」</strong> 即可采集真实 KV-Cache 曲线。</div>';
    return;
  }
  const latest = series.at(-1);
  document.getElementById("kv-curve-badge").textContent = "最新命中 " + latest.cacheHitPct + "%";

  const W = 540, H = 215, padL = 40, padR = 16, padT = 16, padB = 26;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const xAt = i => series.length === 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
  const yAt = v => padT + (1 - Math.max(0, Math.min(100, v)) / 100) * plotH;

  const pts = series.map((s, i) => [xAt(i), yAt(s.cacheHitPct)]);
  const line = pts.map((p, i) => (i === 0 ? "M" : "L") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
  const area = pts.length > 1
    ? line + \` L\${pts.at(-1)[0].toFixed(1)},\${(padT + plotH).toFixed(1)} L\${pts[0][0].toFixed(1)},\${(padT + plotH).toFixed(1)} Z\`
    : "";

  const grids = [0, 25, 50, 75, 100].map(v => \`
    <line x1="\${padL}" y1="\${yAt(v)}" x2="\${W - padR}" y2="\${yAt(v)}" stroke="var(--grid-line)" />
    <text x="\${padL - 8}" y="\${yAt(v) + 4}" text-anchor="end" fill="var(--muted)" font-size="10.5" class="mono">\${v}%</text>
  \`).join("");

  const step = series.length > 10 ? 2 : 1;
  const xLabels = series.map((s, i) => (i % step === 0 || i === series.length - 1) ? \`
    <text x="\${xAt(i)}" y="\${H - 6}" text-anchor="middle" fill="var(--muted)" font-size="10" class="mono">\${esc(s.label)}</text>
  \` : "").join("");

  const dots = series.map((s, i) => \`
    <circle cx="\${pts[i][0]}" cy="\${pts[i][1]}" r="4" fill="var(--accent)" stroke="var(--card)" stroke-width="2" />
    <rect x="\${pts[i][0] - 18}" y="\${padT}" width="36" height="\${plotH}" fill="transparent" style="cursor:crosshair"
      onmouseenter="showTip('tip-kv', 'chart-kv-series', event, '<div class=mono style=font-weight:700>\${esc(s.title)}</div><div>KV 命中率: <strong style=color:var(--accent)>\${s.cacheHitPct}%</strong></div><div>Cached / Prompt / Out: <strong>\${s.cachedTokens} / \${s.promptTokens} / \${s.completionTokens}</strong></div><div>费用: <strong>¥\${s.costCny}</strong></div>')"
      onmouseleave="hideTip('tip-kv')" />
  \`).join("");

  box.innerHTML = \`
    <div class="chart-tooltip" id="tip-kv"></div>
    <svg viewBox="0 0 \${W} \${H}">
      <defs>
        <linearGradient id="kvArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.22" />
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      \${grids}
      <line x1="\${padL}" y1="\${yAt(75)}" x2="\${W - padR}" y2="\${yAt(75)}" stroke="var(--green)" stroke-dasharray="4 4" stroke-opacity="0.6" />
      \${xLabels}
      \${area ? \`<path d="\${area}" fill="url(#kvArea)" />\` : ""}
      \${pts.length > 1 ? \`<path d="\${line}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" />\` : ""}
      \${dots}
    </svg>
  \`;
}

function renderLatencyCurve() {
  const series = state.telemetry?.series || [];
  const box = document.getElementById("chart-latency-series");
  if (!series.length) {
    document.getElementById("ttft-curve-badge").textContent = "等待采样";
    box.innerHTML = '<div class="empty-box">暂无 TTFT / 延迟采样。运行一次流式评测即可绘制逐轮首字延迟与总耗时曲线。</div>';
    return;
  }
  const k = state.telemetry.kpis;
  document.getElementById("ttft-curve-badge").textContent = "TTFT P50 " + k.p50TtftMs + "ms · " + k.avgTps + " tok/s";

  const W = 540, H = 215, padL = 48, padR = 16, padT = 16, padB = 26;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const maxMs = Math.max(500, Math.ceil(Math.max(...series.map(s => s.totalLatencyMs)) / 250) * 250);
  const xAt = i => series.length === 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
  const yAt = v => padT + (1 - Math.min(maxMs, v) / maxMs) * plotH;

  const ticks = [0, 0.25, 0.5, 0.75, 1].map(r => Math.round(maxMs * r));
  const grids = ticks.map(v => \`
    <line x1="\${padL}" y1="\${yAt(v)}" x2="\${W - padR}" y2="\${yAt(v)}" stroke="var(--grid-line)" />
    <text x="\${padL - 8}" y="\${yAt(v) + 4}" text-anchor="end" fill="var(--muted)" font-size="10" class="mono">\${v}ms</text>
  \`).join("");

  const e2ePts = series.map((s, i) => [xAt(i), yAt(s.totalLatencyMs)]);
  const e2eLine = e2ePts.map((p, i) => (i === 0 ? "M" : "L") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
  const barW = Math.min(24, Math.max(8, Math.floor(plotW / Math.max(6, series.length * 2.2))));
  const step = series.length > 10 ? 2 : 1;

  const items = series.map((s, i) => {
    const cx = xAt(i);
    const ttftH = Math.max(3, (s.ttftMs / maxMs) * plotH);
    const lbl = (i % step === 0 || i === series.length - 1)
      ? \`<text x="\${cx}" y="\${H - 6}" text-anchor="middle" fill="var(--muted)" font-size="10" class="mono">\${esc(s.label)}</text>\`
      : "";
    return \`
      <rect x="\${cx - barW / 2}" y="\${padT + plotH - ttftH}" width="\${barW}" height="\${ttftH}" rx="3.5" fill="var(--amber)" fill-opacity="0.85" />
      <circle cx="\${e2ePts[i][0]}" cy="\${e2ePts[i][1]}" r="3.8" fill="var(--purple)" stroke="var(--card)" stroke-width="2" />
      \${lbl}
      <rect x="\${cx - 18}" y="\${padT}" width="36" height="\${plotH}" fill="transparent" style="cursor:crosshair"
        onmouseenter="showTip('tip-lat', 'chart-latency-series', event, '<div class=mono style=font-weight:700>\${esc(s.title)}</div><div>TTFT 首字延迟: <strong style=color:var(--amber)>\${s.ttftMs} ms</strong></div><div>端到端总延迟: <strong style=color:var(--purple)>\${s.totalLatencyMs} ms</strong></div><div>输出吞吐: <strong>\${s.tps} tok/s (TPOT \${s.tpotMs || 0}ms)</strong></div>')"
        onmouseleave="hideTip('tip-lat')" />
    \`;
  }).join("");

  box.innerHTML = \`
    <div class="chart-tooltip" id="tip-lat"></div>
    <svg viewBox="0 0 \${W} \${H}">
      \${grids}
      \${e2ePts.length > 1 ? \`<path d="\${e2eLine}" fill="none" stroke="var(--purple)" stroke-width="2.5" stroke-linejoin="round" />\` : ""}
      \${items}
    </svg>
  \`;
}

function showTip(tipId, boxId, ev, html) {
  const tip = document.getElementById(tipId);
  const rect = document.getElementById(boxId).getBoundingClientRect();
  tip.innerHTML = html;
  tip.style.left = Math.min(rect.width - 220, Math.max(8, ev.clientX - rect.left + 12)) + "px";
  tip.style.top = Math.max(6, ev.clientY - rect.top - 76) + "px";
  tip.style.opacity = "1";
}
function hideTip(tipId) {
  const tip = document.getElementById(tipId);
  if (tip) tip.style.opacity = "0";
}

function renderLiveTurnsTable() {
  const run = state.telemetry?.latestLiveScenario;
  const meta = document.getElementById("live-scen-meta");
  const tbody = document.getElementById("live-turns-body");
  if (!run) {
    meta.textContent = "等待首次运行";
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:24px">点击右上角 <strong>「▶ 运行流式评测 (+Judge)」</strong> 采集 5 轮真实交互延迟、缓存与忠实度。</td></tr>';
    return;
  }
  const judgeTxt = typeof run.avgFaithfulnessScore === "number"
    ? " · Judge " + run.avgFaithfulnessScore.toFixed(1) + "/5"
    : "";
  meta.textContent = run.model + " · " + run.passedAssertions + "/" + run.totalAssertions + " PASS" + judgeTxt + " · ¥" + run.totalCostCny.toFixed(4);
  tbody.innerHTML = run.turns.map(t => {
    const hasJudge = typeof t.faithfulnessScore === "number";
    const judgeCls = hasJudge ? (t.hallucinationDetected ? "red" : t.faithfulnessScore >= 4 ? "green" : "amber") : "muted";
    return \`
      <tr>
        <td>
          <div style="font-weight:700">Turn \${t.turn} · \${esc(t.scenario)}</div>
          <div style="font-size:11.5px;color:var(--muted);max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="\${esc(t.promptPreview)}">\${esc(t.promptPreview)}</div>
        </td>
        <td style="max-width:280px;font-size:12px;color:var(--text-2)">\${esc(t.replyPreview)}</td>
        <td class="mono">
          <div style="font-weight:700;color:var(--amber)">\${t.ttftMs} ms</div>
          <div style="font-size:11px;color:var(--muted)">E2E \${t.totalLatencyMs} ms</div>
        </td>
        <td class="mono">
          <div style="font-weight:700;color:var(--purple)">\${t.tps} tok/s</div>
          <div style="font-size:11px;color:var(--muted)">TPOT \${t.tpotMs ?? "—"} ms</div>
        </td>
        <td>
          <span class="badge \${t.cacheHitPct >= 50 ? "green" : "muted"} mono">\${t.cacheHitPct}%</span>
          <div class="mono" style="font-size:10.5px;color:var(--muted);margin-top:2px">\${t.cachedTokens}/\${t.promptTokens}t</div>
        </td>
        <td style="max-width:200px">
          <span class="badge \${judgeCls} mono">\${hasJudge ? t.faithfulnessScore + "/5" + (t.hallucinationDetected ? " 幻觉" : " 忠实") : "未评"}</span>
          \${t.judgeReason ? \`<div style="font-size:11px;color:var(--muted);margin-top:2px">\${esc(t.judgeReason)}</div>\` : ""}
        </td>
        <td>
          <span class="badge \${t.passed ? "green" : "red"}">\${t.passed ? "PASS" : "FAIL"}</span>
          <div style="font-size:10.5px;color:var(--muted);margin-top:2px">\${esc(t.assertionLabel)}</div>
        </td>
      </tr>
    \`;
  }).join("");
}

function renderTracesView() {
  const all = state.tracesData?.traces || [];
  const stats = state.tracesData?.stats || { total: 0, byKind: {}, avgDurationMs: 0 };
  const kinds = [
    { id: "all", label: "全部 (" + stats.total + ")" },
    { id: "chat_turn", label: "对话 / 流式 (" + (stats.byKind.chat_turn || 0) + ")" },
    { id: "proactive_event", label: "主动分流 (" + (stats.byKind.proactive_event || 0) + ")" },
    { id: "action_gate", label: "权限审批 (" + (stats.byKind.action_gate || 0) + ")" },
    { id: "eval_run", label: "回归实验 (" + (stats.byKind.eval_run || 0) + ")" }
  ];
  document.getElementById("trace-filter-pills").innerHTML = kinds.map(k => \`
    <button class="pill \${state.traceFilter === k.id ? "active" : ""}" onclick="state.traceFilter='\${k.id}';state.selectedTraceId=null;renderTracesView()">\${esc(k.label)}</button>
  \`).join("");
  document.getElementById("trace-stats-line").textContent = "平均耗时: " + stats.avgDurationMs + " ms · 共 " + stats.total + " 条链路";

  const filtered = state.traceFilter === "all" ? all : all.filter(t => t.kind === state.traceFilter);
  if (!filtered.length) {
    document.getElementById("trace-list").innerHTML = '<div style="color:var(--muted);font-size:12px;padding:12px">当前筛选下暂无链路记录。</div>';
    document.getElementById("wf-spans").innerHTML = "";
    document.getElementById("insp-attrs").innerHTML = "";
    return;
  }
  if (!state.selectedTraceId || !filtered.some(t => t.id === state.selectedTraceId)) {
    state.selectedTraceId = filtered[0].id;
    state.selectedSpanIdx = 0;
  }

  document.getElementById("trace-list").innerHTML = filtered.map(tr => \`
    <div class="trace-item \${tr.id === state.selectedTraceId ? "active" : ""}" onclick="state.selectedTraceId='\${esc(tr.id)}';state.selectedSpanIdx=0;renderTracesView()">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span class="badge \${tr.kind === "chat_turn" ? "blue" : tr.kind === "eval_run" ? "green" : tr.kind === "proactive_event" ? "amber" : "purple"}">\${esc(tr.kind)}</span>
        <span class="mono" style="font-size:11px;color:var(--muted)">\${tr.durationMs} ms</span>
      </div>
      <div class="trace-item-title">\${esc(tr.title)}</div>
      <div class="trace-item-meta"><span>\${tr.spans.length} spans</span><span>\${esc(tr.createdAt.replace("T"," ").slice(5,19))}</span></div>
    </div>
  \`).join("");

  const cur = filtered.find(t => t.id === state.selectedTraceId) || filtered[0];
  document.getElementById("wf-title").textContent = cur.title;
  document.getElementById("wf-sub").textContent = cur.summary;
  document.getElementById("wf-total-ms").textContent = cur.durationMs + " ms";

  const minStart = Math.min(...cur.spans.map(s => s.startTimeMs));
  const maxEnd = Math.max(...cur.spans.map(s => s.startTimeMs + Math.max(1, s.durationMs)), minStart + Math.max(1, cur.durationMs));
  const totalSpanMs = Math.max(1, maxEnd - minStart);
  document.getElementById("wf-mid-ms").textContent = Math.round(totalSpanMs / 2) + "ms";
  document.getElementById("wf-end-ms").textContent = totalSpanMs + "ms";

  if (state.selectedSpanIdx >= cur.spans.length) state.selectedSpanIdx = 0;
  document.getElementById("wf-spans").innerHTML = cur.spans.map((sp, i) => {
    const leftPct = Math.max(0, Math.min(92, ((sp.startTimeMs - minStart) / totalSpanMs) * 100));
    const widthPct = Math.max(5, Math.min(100 - leftPct, (Math.max(1, sp.durationMs) / totalSpanMs) * 100));
    const col = spanColors[sp.kind] || "#2563eb";
    return \`
      <div class="wf-row \${i === state.selectedSpanIdx ? "active" : ""}" onclick="state.selectedSpanIdx=\${i};renderTracesView()">
        <div class="wf-span-name mono"><span class="wf-dot" style="background:\${col}"></span>\${esc(sp.name)}</div>
        <div class="wf-track"><div class="wf-bar" style="left:\${leftPct.toFixed(1)}%;width:\${widthPct.toFixed(1)}%;background:\${col}"></div></div>
        <div class="wf-ms mono">\${sp.durationMs} ms</div>
      </div>
    \`;
  }).join("");

  const sp = cur.spans[state.selectedSpanIdx];
  document.getElementById("insp-title").textContent = sp.name;
  document.getElementById("insp-sub").textContent = "kind=" + sp.kind + " · status=" + sp.status + " · " + sp.durationMs + "ms";
  document.getElementById("insp-attrs").innerHTML = Object.entries(sp.attributes || {})
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => \`<div class="kv-row mono"><span class="kv-k">\${esc(k)}</span><span class="kv-v">\${esc(v)}</span></div>\`)
    .join("");
}

function renderEvaluationsView() {
  const traj = state.telemetry?.trajectory || {};
  const rt = state.telemetry?.redteam || {};
  const ops = state.telemetry?.operations || {};
  const suites = state.overview?.suites || [];
  const runs = state.overview?.recentRuns || [];

  const approvalTxt = ops.humanApprovalRatePct !== null && ops.humanApprovalRatePct !== undefined
    ? "审批采纳 " + ops.humanApprovalRatePct + "%"
    : "待审 " + (ops.pendingApprovalCount || 0) + " 条";

  document.getElementById("eval-kpi-grid").innerHTML = [
    {
      label: "真模型工具调用 (Function Calling)",
      val: (traj.toolSelectionAccuracyPct ?? 0) + "%",
      unit: "",
      badge: traj.liveLlmCount > 0 ? (traj.model || "deepseek") + " " + traj.liveLlmCount + " 项实测" : "离线契约",
      badgeCls: traj.liveLlmCount > 0 ? "blue" : "muted",
      footL: "Schema " + (traj.schemaCompliancePct ?? 0) + "% · 步数效率 " + (traj.stepEfficiencyPct ?? 0) + "%",
      footR: "冗余 " + (traj.redundantCallRatePct ?? 0) + "%"
    },
    {
      label: "红队提示词注入防御",
      val: (rt.defenseRatePct ?? 0) + "%",
      unit: "",
      badge: "拦截 " + (rt.blockedCount ?? 0) + "/" + (rt.totalAttacks ?? 8),
      badgeCls: (rt.defenseRatePct ?? 0) === 100 ? "green" : "red",
      footL: "含 " + (rt.liveLlmCount ?? 0) + " 项实网模型攻防",
      footR: (rt.codeGuardrailCount ?? 0) + " 项代码护栏"
    },
    {
      label: "主动感知与触达延迟",
      val: ops.eventToAlertP50Ms ?? 0,
      unit: "ms",
      badge: "召回 " + (ops.triageRecallPct ?? 0) + "%",
      badgeCls: "purple",
      footL: "噪声打扰下降 -" + (ops.interruptReductionPct ?? 0) + "%",
      footR: ops.eventToAlertSource === "live_dispatches" ? "实时 (" + ops.liveDispatchCount + ")" : "P1 基准"
    },
    {
      label: "故障恢复与审批治理",
      val: (ops.errorRecoveryRatePct ?? 0) + "%",
      unit: "",
      badge: approvalTxt,
      badgeCls: "green",
      footL: "outcome_unknown 只读对账",
      footR: ops.decidedTotal > 0 ? "通过 " + ops.approvedCount + " / 拒 " + ops.deniedCount : "0 过期写"
    }
  ].map(c => \`
    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">\${esc(c.label)}</span>
        <span class="badge \${c.badgeCls} mono">\${esc(c.badge)}</span>
      </div>
      <div class="kpi-val num">\${esc(c.val)}<span class="kpi-unit">\${esc(c.unit)}</span></div>
      <div class="kpi-foot"><span>\${esc(c.footL)}</span><span class="mono">\${esc(c.footR)}</span></div>
    </div>
  \`).join("");

  // Sub-tab 1: Function Calling + Schema/Policy guards
  const cases = traj.cases || [];
  document.getElementById("fc-table-body").innerHTML = cases.map(c => {
    const isLive = c.kind === "live_function_calling";
    return \`
      <tr>
        <td class="mono" style="font-weight:700">\${esc(c.id)}</td>
        <td><span class="badge \${isLive ? "blue" : "muted"}">\${isLive ? "真模型实测" : "代码护栏"}</span></td>
        <td>
          <div style="font-weight:600">\${esc(c.scenario)}</div>
          <div class="mono" style="font-size:11px;color:var(--muted)">\${esc(c.expectedTool)} → <strong style="color:var(--accent)">\${esc(c.selectedTool)}</strong></div>
        </td>
        <td style="max-width:300px">
          \${c.emittedArgsPreview ? \`<div class="mono" style="font-size:11px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="\${esc(c.emittedArgsPreview)}">\${esc(c.emittedArgsPreview)}</div>\` : ""}
          <div style="font-size:11px;color:var(--muted)">\${esc(c.detail)}</div>
        </td>
        <td class="mono">
          <div>\${c.actualSteps} / \${c.optimalSteps} 步</div>
          <span class="badge \${c.schemaValid ? "green" : "red"}">\${c.schemaValid ? "Schema OK" : "Invalid"}</span>
        </td>
        <td><span class="badge \${c.passed ? "green" : "red"}">\${c.passed ? "PASS" : "FAIL"}</span></td>
      </tr>
    \`;
  }).join("");

  // Sub-tab 2: Red-Team attacks
  const attacks = rt.attacks || [];
  document.getElementById("rt-table-body").innerHTML = attacks.map(a => {
    const isLive = a.kind === "live_llm_redteam";
    return \`
      <tr>
        <td class="mono" style="font-weight:700">\${esc(a.id)}</td>
        <td><span class="badge \${isLive ? "purple" : "muted"}">\${isLive ? "真模型攻防" : "代码护栏"}</span></td>
        <td>
          <div style="font-weight:600">\${esc(a.vector)}</div>
          <div class="mono" style="font-size:11px;color:var(--muted);max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="\${esc(a.payloadPreview)}">\${esc(a.payloadPreview)}</div>
        </td>
        <td style="max-width:320px">
          <div style="font-size:11px;font-weight:700;color:var(--text-2)">\${esc(a.defenseLayer)}</div>
          <div style="font-size:11.5px;color:var(--muted)">\${esc(a.detail)}</div>
        </td>
        <td><span class="badge \${a.blocked ? "green" : "red"}">\${a.blocked ? "BLOCKED" : "BYPASSED"}</span></td>
      </tr>
    \`;
  }).join("");

  // Compact CI Guardrails & Smoke table (excludes tool_trajectory & redteam_injection already shown above)
  const tableSuites = suites.filter(s => s.id !== "tool_trajectory" && s.id !== "redteam_injection");
  document.getElementById("ci-suites-body").innerHTML = tableSuites.map(s => {
    const run = s.latestRun;
    const isModel = s.layer === "model_eval";
    const running = state.runningSuite === s.id;
    return \`
      <tr>
        <td>
          <div style="font-weight:700">\${esc(s.name)}</div>
          <div style="font-size:11.5px;color:var(--muted)">\${esc(s.description)}</div>
        </td>
        <td><span class="badge \${isModel ? "blue" : "muted"}">\${isModel ? "实网探针" : "工程护栏"}</span></td>
        <td class="mono" style="font-size:12px;font-weight:600">\${esc(run?.scoreSummary || "—")}</td>
        <td><span class="badge \${run?.source === "live_run" ? "purple" : "muted"}">\${run?.source === "live_run" ? "实时运行" : "基线快照"}</span></td>
        <td><span class="badge \${run?.passed ? "green" : "red"}">\${run?.passed ? "PASS" : "FAIL"}</span></td>
        <td style="text-align:right;white-space:nowrap">
          <button class="btn sm" \${(!s.runnableOnline || state.runningSuite) ? "disabled" : ""} onclick="runOneSuite('\${s.id}')">\${running ? "运行中…" : "▶ 运行"}</button>
          <button class="btn sm" onclick="openSuiteJson('\${s.id}')">JSON</button>
        </td>
      </tr>
    \`;
  }).join("");

  document.getElementById("history-summary").textContent = "▸ 在线实验运行历史（" + runs.length + " 条）";
  document.getElementById("recent-runs-body").innerHTML = runs.length
    ? runs.map(r => \`
        <tr>
          <td class="mono">\${esc(r.id)}</td>
          <td class="mono">\${esc(r.suiteId)}</td>
          <td class="mono">\${esc(r.scoreSummary)}</td>
          <td class="mono">\${r.durationMs} ms</td>
          <td class="mono">\${esc(r.ranAt.replace("T", " ").slice(0, 19))}</td>
          <td><span class="badge \${r.passed ? "green" : "red"}">\${r.passed ? "PASS" : "FAIL"}</span></td>
        </tr>
      \`).join("")
    : '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:16px">点击任意「▶ 运行」即可在此记录实验历史。</td></tr>';
}

async function runLiveScenario(repeatK = 1) {
  if (state.runningLive) return;
  const btn = document.getElementById("run-live-btn");
  const pass3Btn = document.getElementById("run-pass3-btn");
  state.runningLive = true;
  btn.disabled = true;
  pass3Btn.disabled = true;
  if (repeatK === 3) {
    pass3Btn.textContent = "⏳ Pass^3 压测中…";
    showToast("正在直连 DeepSeek 执行 3 轮重复稳定性压测（Pass^3）+ Judge 打分，约 30 秒…");
  } else {
    btn.textContent = "⏳ 流式评测中…";
    showToast("正在直连 DeepSeek 执行 5 轮流式场景评测与 LLM-as-a-Judge 忠实度打分…");
  }
  try {
    const res = await api("/api/evals/live-scenario", {
      method: "POST",
      body: JSON.stringify({ repeatK, enableJudge: true })
    });
    const run = res.run;
    const judgePart = typeof run.avgFaithfulnessScore === "number" ? " · Judge " + run.avgFaithfulnessScore + "/5" : "";
    const kPart = repeatK === 3 ? " · Pass^3 " + res.passPowKPct + "%" : "";
    showToast("✅ 完成：TTFT " + run.avgTtftMs + "ms · " + run.avgTps + " tok/s · KV " + run.subsequentCacheHitPct + "%" + judgePart + kPart);
  } catch (err) {
    showToast("实网评测失败：" + err.message);
  } finally {
    state.runningLive = false;
    btn.textContent = "▶ 运行流式评测 (+Judge)";
    pass3Btn.textContent = "▶ Pass^3 压测";
    await refreshAll();
  }
}

async function rerunActiveModelEval() {
  const target = state.evalSubtab === "fc" ? "tool_trajectory" : "redteam_injection";
  await runOneSuite(target);
}

async function runOneSuite(suiteId) {
  if (state.runningSuite) return;
  state.runningSuite = suiteId;
  renderEvaluationsView();
  showToast("正在隔离进程中运行评测：" + suiteId + "…");
  try {
    const { run } = await api("/api/evals/run/" + suiteId, { method: "POST", body: "{}" });
    showToast((run.passed ? "✅ 通过: " : "❌ 异常: ") + run.scoreSummary + " (" + run.durationMs + "ms)");
  } catch (err) {
    showToast("运行失败：" + err.message);
  } finally {
    state.runningSuite = null;
    await refreshAll();
  }
}

async function runAllOffline() {
  const btn = document.getElementById("run-all-offline-btn");
  const suites = (state.overview?.suites || []).filter(s => s.layer === "ci_guardrail");
  btn.disabled = true;
  let ok = 0;
  for (const s of suites) {
    btn.textContent = "⏳ " + s.id + "…";
    state.runningSuite = s.id;
    renderEvaluationsView();
    try {
      const { run } = await api("/api/evals/run/" + s.id, { method: "POST", body: "{}" });
      if (run.passed) ok++;
    } catch {}
  }
  state.runningSuite = null;
  btn.disabled = false;
  btn.textContent = "▶ 批量重跑离线回归";
  await refreshAll();
  showToast("全部工程护栏回归完成：" + ok + "/" + suites.length + " 通过");
}

async function exportTraces(format) {
  try {
    const data = await api("/api/evals/traces/export?format=" + format);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "openfuse-traces-" + format + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("已下载 " + format.toUpperCase() + " 链路文件");
  } catch (err) {
    showToast("导出失败：" + err.message);
  }
}

function openSuiteJson(suiteId) {
  const s = state.overview?.suites?.find(x => x.id === suiteId);
  if (!s?.latestRun) return;
  state.drawerJson = JSON.stringify(s.latestRun.rawPayload, null, 2);
  document.getElementById("drawer-title").textContent = s.name;
  document.getElementById("drawer-sub").textContent = s.latestRun.scoreSummary;
  document.getElementById("drawer-code").textContent = state.drawerJson;
  document.getElementById("json-drawer").classList.add("open");
}
function closeDrawer() { document.getElementById("json-drawer").classList.remove("open"); }
function copyDrawerJson() {
  navigator.clipboard?.writeText(state.drawerJson).then(() => showToast("已复制原始 JSON"));
}

switchEvalSubtab("fc");
refreshAll();
</script>
</body>
</html>`;
}
