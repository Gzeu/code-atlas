import {
  analyzeFiles, computeImpact, compareBaseline, shouldInclude, detectLanguage,
  renderJson, renderMarkdown, renderDot, renderMermaid, renderSarif, renderAnnotations,
} from "../src/core.js";

window.AtlasCore = {
  analyzeFiles, computeImpact, compareBaseline, shouldInclude, detectLanguage,
  renderJson, renderMarkdown, renderDot, renderMermaid, renderSarif, renderAnnotations,
};

const DEMO = {
  "package.json": JSON.stringify({ name: "atlas-demo", dependencies: { express: "^4.19.0", lodash: "^4.17.21" } }, null, 2),
  "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }, null, 2),
  "src/ui/app.ts": 'import { service } from "@/domain/service";\nimport { renderDashboard } from "./dashboard";\nexport function boot(){ return service(renderDashboard); }\n',
  "src/ui/dashboard.ts": 'import { formatMoney } from "../utils/format";\nimport type { Report } from "@/domain/report";\nexport async function renderDashboard(r: Report){\n  const chart = await import("./components/chart");\n  const id = require("uuid").v4();\n  return chart.plot(formatMoney(r.total), id);\n}\n',
  "src/ui/components/chart.ts": 'export function plot(value: string, id: string){ return { value, id }; }\n',
  "src/domain/service.ts": 'import { loadReport } from "@/data/db";\nimport { boot } from "@/ui/app";\nexport function service(render: Function){ return render(loadReport(boot)); }\n',
  "src/domain/report.ts": 'export interface Report { total: number; }\nexport function summarize(n: number): Report { return { total: n }; }\n',
  "src/domain/types.ts": 'export type Money = number;\nexport const INTERNAL_VERSION = "1.0";\n',
  "src/data/db.ts": 'import type { Money } from "@/domain/types";\nimport { cacheGet } from "./cache";\nexport function loadReport(f: Function): Money { return cacheGet(f) || 42; }\n',
  "src/data/cache.ts": 'import { driver } from "./missing-driver";\nexport function cacheGet(f: Function){ return driver(f); }\n',
  "src/utils/format.ts": 'export function formatMoney(n: number){ return "$" + n.toFixed(2); }\n',
  "src/utils/legacy.py": 'import sys\ndef legacy_helper():\n    return sys.version\n',
  ".github/workflows/ci.yml": 'jobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n',
};

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let files = { ...DEMO };
let report = null;
let selected = null;
let impact = null;
let graph = null;
let severityFilter = "all";

function layerList() {
  return ($("#layersInput").value || "").split(/[>,]/).map((s) => s.trim()).filter(Boolean);
}

function analyze() {
  const layers = layerList();
  report = analyzeFiles(files, { layers, name: "atlas-demo" });
  renderKpis();
  renderFindings();
  renderMetrics();
  renderExport();
  if (graph) graph.setData(report);
  const preferred = selected && report.nodes.some((n) => n.path === selected) ? selected : (report.nodes[0] && report.nodes[0].path);
  if (preferred) selectNode(preferred, false);
}

function renderKpis() {
  const h = report.health;
  $("#kpiRow").innerHTML = [
    kpi("Health", h.score + "/100", h.grade === "A" ? "tp-pill-ok" : h.grade === "B" ? "tp-pill-warn" : "tp-pill-danger", h.grade),
    kpi("Source files", report.nodeCount, "", ""),
    kpi("Local edges", report.edgeCount, "", ""),
    kpi("Errors", report.counts.error, report.counts.error ? "tp-pill-danger" : "tp-pill-ok", ""),
    kpi("Warnings", report.counts.warning, report.counts.warning ? "tp-pill-warn" : "tp-pill-ok", ""),
    kpi("Cycles", report.cycles.length, report.cycles.length ? "tp-pill-danger" : "tp-pill-ok", ""),
    kpi("Violations", report.violations.length, report.violations.length ? "tp-pill-danger" : "tp-pill-ok", ""),
  ].join("");
}
function kpi(label, value, pillClass, badge) {
  return '<div class="tp-card ca-kpi"><div class="tp-stat-label">' + esc(label) + '</div><div style="display:flex;align-items:center;gap:8px;margin-top:6px">' +
    '<span class="tp-stat" style="font-size:22px">' + esc(value) + '</span>' +
    (badge ? '<span class="tp-pill ' + pillClass + '">' + esc(badge) + '</span>' : "") + "</div></div>";
}

function renderFindings() {
  const list = report.findings.filter((f) => severityFilter === "all" || f.severity === severityFilter);
  $("#findingsCount").textContent = list.length + " findings";
  if (!list.length) {
    $("#findingsEl").innerHTML = '<div class="tp-pill tp-pill-ok">No findings in this category.</div>';
    return;
  }
  $("#findingsEl").innerHTML = list.map((f) => {
    const cls = f.severity === "error" ? "tp-pill-danger" : f.severity === "warning" ? "tp-pill-warn" : "tp-pill-ok";
    return '<div class="ca-finding" data-path="' + esc(f.path) + '">' +
      '<div><span class="tp-pill ' + cls + '">' + esc(f.severity.toUpperCase()) + '</span> ' +
      '<strong class="tp-mono" style="font-size:12.5px">' + esc(f.code) + '</strong></div>' +
      '<div style="font-size:13.5px;color:var(--tp-text);margin-top:6px">' + esc(f.message) + '</div>' +
      '<div class="tp-soft tp-mono" style="margin-top:4px">' + esc(f.path) + ':' + esc(f.line) + '</div></div>';
  }).join("");
  $$(".ca-finding", $("#findingsEl")).forEach((el) => el.addEventListener("click", () => {
    activateTab("graph");
    selectNode(el.dataset.path, true);
  }));
}

function renderMetrics() {
  $("#topNodesEl").innerHTML = '<table><thead><tr><th>File</th><th>Fan-in</th><th>Fan-out</th><th>PageRank</th><th>Layer</th></tr></thead><tbody>' +
    report.nodes.slice(0, 12).map((n) => '<tr data-path="' + esc(n.path) + '" style="cursor:pointer"><td><code>' + esc(n.path) + "</code></td><td>" + n.fanIn +
      "</td><td>" + n.fanOut + "</td><td>" + n.rank.toFixed(4) + "</td><td>" + (n.layer ? '<span class="tp-pill tp-pill-ok">' + esc(n.layer) + "</span>" : "—") + "</td></tr>").join("") +
    "</tbody></table>";
  $$("#topNodesEl tr[data-path]").forEach((tr) => tr.addEventListener("click", () => { activateTab("graph"); selectNode(tr.dataset.path, true); }));

  const pkgs = new Map();
  for (const e of report.externalRefs) {
    if (e.status === "builtin") continue;
    if (!pkgs.has(e.packageName)) pkgs.set(e.packageName, { name: e.packageName, dependency: e.dependency, count: 0 });
    const p = pkgs.get(e.packageName);
    p.count++;
    if (e.dependency === "unlisted") p.dependency = "unlisted";
  }
  $("#packagesEl").innerHTML = pkgs.size ? '<ul class="tp-list" style="list-style:none;padding:0">' +
    [...pkgs.values()].sort((a, b) => a.name.localeCompare(b.name)).map((p) =>
      '<li style="display:flex;justify-content:space-between;gap:12px;align-items:center">' +
      '<code>' + esc(p.name) + '</code><span><span class="tp-pill ' + (p.dependency === "unlisted" ? "tp-pill-warn" : "tp-pill-ok") + '">' +
      esc(p.dependency) + "</span> <span class=\"tp-soft\">×" + p.count + "</span></span></li>").join("") + "</ul>"
    : '<p class="tp-soft">No external packages referenced.</p>';

  $("#unresolvedEl").innerHTML = report.unresolved.length
    ? '<ul class="tp-list">' + report.unresolved.map((u) => "<li><code>" + esc(u.from) + ":" + esc(u.line) +
      '</code> → <code>' + esc(u.spec) + "</code></li>").join("") + "</ul>"
    : '<div class="tp-pill tp-pill-ok">All local imports resolve.</div>';
  $("#orphansEl").innerHTML = report.orphans.length
    ? '<ul class="tp-list">' + report.orphans.map((p) => "<li><code>" + esc(p) + "</code></li>").join("") + "</ul>"
    : '<div class="tp-pill tp-pill-ok">No orphan files.</div>';
  $("#unusedEl").innerHTML = report.unusedExports.length
    ? '<ul class="tp-list">' + report.unusedExports.slice(0, 25).map((u) => "<li><code>" + esc(u.path) + "</code> · <code>" + esc(u.name) + "</code></li>").join("") + "</ul>"
    : '<div class="tp-pill tp-pill-ok">No unused exports.</div>';
}

function renderExport() {
  const fmt = $("#formatSel").value;
  const fns = { md: renderMarkdown, json: renderJson, dot: renderDot, mermaid: renderMermaid, sarif: renderSarif, annotations: renderAnnotations };
  $("#exportEl").value = (fns[fmt] || renderMarkdown)(report, impact ? { impact } : undefined);
}

function renderInspector() {
  const node = report.nodes.find((n) => n.path === selected);
  if (!node) { $("#inspectorEl").innerHTML = ""; return; }
  const inc = report.edges.filter((e) => e.to === node.path);
  const out = report.edges.filter((e) => e.from === node.path);
  $("#inspectorEl").innerHTML =
    '<div class="ca-insp-head"><div><div class="tp-eyebrow">Selected node</div><h3 class="tp-mono" style="font-size:14px">' + esc(node.path) + "</h3></div>" +
    '<button class="tp-btn tp-btn-sm tp-btn-teal" type="button" id="traceBtn">Trace impact</button></div>' +
    '<div class="ca-insp-grid">' +
    stat("Fan-in", node.fanIn) + stat("Fan-out", node.fanOut) + stat("PageRank", node.rank.toFixed(4)) + stat("Lines", node.lines) +
    "</div>" +
    '<div class="ca-insp-tags">' + (node.inCycle ? '<span class="tp-pill tp-pill-danger">In cycle</span>' : "") +
    (node.layer ? '<span class="tp-pill tp-pill-ok">Layer: ' + esc(node.layer) + "</span>" : "") +
    '<span class="tp-pill">' + esc(node.lang.toUpperCase()) + "</span></div>" +
    '<div class="ca-insp-lists"><div><div class="tp-stat-label">Imported by (' + inc.length + ")</div>" +
    (inc.length ? inc.map((e) => '<div class="tp-mono ca-rel">← ' + esc(e.from) + ":" + esc(e.line) + "</div>").join("") : '<div class="tp-soft">None</div>') +
    '</div><div><div class="tp-stat-label">Imports (' + out.length + ")</div>" +
    (out.length ? out.map((e) => '<div class="tp-mono ca-rel">→ ' + esc(e.to) + " <span class=\"tp-soft\">(" + esc(e.spec) + ")</span></div>").join("") : '<div class="tp-soft">None</div>') +
    "</div></div>" +
    (node.exports.length ? '<div style="margin-top:12px"><div class="tp-stat-label">Exports (' + node.exports.length + ')</div><div class="ca-insp-tags">' +
      node.exports.slice(0, 12).map((e) => '<span class="tp-pill">' + esc(e.name) + "</span>").join("") + "</div></div>" : "");
  $("#traceBtn").addEventListener("click", () => activateTab("impact"));
}
function stat(label, val) {
  return '<div class="ca-stat"><div class="tp-stat-label">' + esc(label) + '</div><strong>' + esc(val) + "</strong></div>";
}

function renderImpact() {
  if (!selected || !impact) { $("#impactEl").innerHTML = '<p class="tp-soft">Select a file in the graph to trace its dependents.</p>'; return; }
  $("#impactEl").innerHTML =
    '<div class="ca-impact-head"><span class="tp-eyebrow">Blast radius</span><h3 class="tp-mono">' + esc(selected) + "</h3>" +
    '<div class="tp-badges" style="margin:12px 0">' +
    '<span class="tp-pill tp-pill-warn">' + impact.direct.length + " direct dependents</span>" +
    '<span class="tp-pill tp-pill-danger">' + impact.impacted.length + " transitive dependents</span>" +
    '<span class="tp-pill">Max depth ' + impact.maxDepth + "</span></div></div>" +
    (impact.impacted.length ? '<div class="ca-depth-list">' + impact.impacted.map((i) =>
      '<div class="ca-depth" style="padding-left:' + (i.depth * 18) + 'px"><span class="tp-pill">depth ' + i.depth +
      '</span> <code>' + esc(i.path) + "</code></div>").join("") + "</div>" :
      '<div class="tp-pill tp-pill-ok">Nothing depends on this file.</div>');
}

function selectNode(path, focus) {
  if (!report || !report.nodes.some((n) => n.path === path)) return;
  selected = path;
  impact = computeImpact(report.adjacency, path);
  graph.setSelected(path, impact.impacted.map((i) => i.path));
  if (focus !== false) graph.focusNode(path);
  renderInspector();
  renderImpact();
  renderExport();
}

function activateTab(name) {
  const tab = $('[data-tp-tab="' + name + '"]');
  if (tab) tab.click();
  if (name === "graph" && graph) setTimeout(() => graph.fit(), 30);
}

function readUploads(fileList, stripRoot) {
  const jobs = Array.from(fileList).filter((f) => f.size < 2_000_000).map(async (f) => {
    const rel = (stripRoot && f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name);
    if (!shouldInclude(rel)) return null;
    return [rel, await f.text()];
  });
  return Promise.all(jobs).then((pairs) => {
    const next = {};
    for (const p of pairs) if (p) next[p[0]] = p[1];
    return next;
  });
}

function download(text, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function boot() {
  TP.init(document.body, "code-atlas");
  graph = new AtlasGraph($("#graphCanvas"), {
    onSelect: (path) => selectNode(path, false),
    onHover: (path) => {
      const tip = $("#tooltipEl");
      if (!path) { tip.hidden = true; return; }
      const n = report && report.nodes.find((x) => x.path === path);
      if (!n) return;
      tip.textContent = n.path + " · " + n.fanIn + " in / " + n.fanOut + " out" + (n.layer ? " · " + n.layer : "");
      tip.hidden = false;
    },
  });

  $("#demoBtn").addEventListener("click", () => { files = { ...DEMO }; selected = null; analyze(); TP.toast(document.body, "Demo project loaded"); });
  $("#layersInput").addEventListener("input", analyze);
  $("#formatSel").addEventListener("change", renderExport);
  $("#uploadBtn").addEventListener("click", () => { $("#fileInput").removeAttribute("webkitdirectory"); $("#fileInput").click(); });
  $("#folderBtn").addEventListener("click", () => { $("#fileInput").setAttribute("webkitdirectory", ""); $("#fileInput").click(); });
  $("#clearBtn").addEventListener("click", () => { files = {}; selected = null; analyze(); TP.toast(document.body, "Workspace cleared"); });
  $("#fileInput").addEventListener("change", async (e) => {
    const stripRoot = e.target.hasAttribute("webkitdirectory");
    const next = await readUploads(e.target.files, stripRoot);
    files = { ...files, ...next };
    analyze();
    TP.toast(document.body, Object.keys(next).length + " files added");
    e.target.value = "";
  });
  $$("[data-sev]").forEach((btn) => btn.addEventListener("click", () => {
    severityFilter = btn.dataset.sev;
    $$("[data-sev]").forEach((b) => b.classList.toggle("tp-active", b === btn));
    renderFindings();
  }));
  $("#searchInput").addEventListener("input", (e) => graph.setSearch(e.target.value));
  $("#zoomInBtn").addEventListener("click", () => graph.zoom(1.2));
  $("#zoomOutBtn").addEventListener("click", () => graph.zoom(0.83));
  $("#fitBtn").addEventListener("click", () => graph.fit());
  $("#copyExportBtn").addEventListener("click", async () => { await TP.copyText($("#exportEl").value); TP.toast(document.body, "Report copied"); });
  $("#downloadExportBtn").addEventListener("click", () => download($("#exportEl").value, "code-atlas-report." + $("#formatSel").value));
  analyze();
  window.addEventListener("resize", () => graph.fit());
}

if (document.readyState !== "loading") boot();
else document.addEventListener("DOMContentLoaded", boot);
