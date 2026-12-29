#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzeFiles, computeImpact, compareBaseline,
  renderJson, renderMarkdown, renderDot, renderMermaid, renderSarif, renderAnnotations,
} from "./core.js";
import { collectFiles, readJsonFile } from "./fs.js";

export const FORMATS = ["md", "json", "dot", "mermaid", "sarif", "annotations"];

export function parseArgs(argv) {
  const args = {
    target: ".", format: "md", maxFiles: 300, out: null,
    cycles: false, strict: false, impact: null, layers: [],
    baseline: null, exclude: [], aliases: null, name: null, uriBase: "",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--format" || a === "-f") args.format = argv[++i];
    else if (a === "--max-files") args.maxFiles = Number(argv[++i]);
    else if (a === "--out" || a === "-o") args.out = argv[++i];
    else if (a === "--impact") args.impact = argv[++i];
    else if (a === "--layers") args.layers = String(argv[++i] || "").split(/[>,]/).map((s) => s.trim()).filter(Boolean);
    else if (a === "--baseline") args.baseline = argv[++i];
    else if (a === "--exclude") args.exclude.push(argv[++i]);
    else if (a === "--alias") {
      const raw = String(argv[++i] || "");
      const eq = raw.indexOf("=");
      if (eq > 0) { args.aliases = args.aliases || {}; args.aliases[raw.slice(0, eq)] = raw.slice(eq + 1); }
    } else if (a === "--name") args.name = argv[++i];
    else if (a === "--uri-base") args.uriBase = argv[++i];
    else if (a === "--cycles") args.cycles = true;
    else if (a === "--strict") args.strict = true;
    else if (a === "--help" || a === "-h") args.help = true;
    else if (!a.startsWith("-")) args.target = a;
    else throw new Error("Unknown option: " + a);
  }
  return args;
}

export function renderReport(report, args, diff, impact) {
  switch (args.format) {
    case "json": return renderJson(report, impact);
    case "dot": return renderDot(report);
    case "mermaid": return renderMermaid(report);
    case "sarif": return renderSarif(report, { uriBase: args.uriBase });
    case "annotations": return renderAnnotations(report);
    default: {
      let md = renderMarkdown(report, { impact });
      if (args.cycles && report.cycles.length) {
        md += "\n## Cycles\n";
        for (const c of report.cycles) md += "- " + c.path.join(" -> ") + "\n";
      }
      if (diff) {
        md += "\n## Baseline comparison\n";
        md += "Score delta: " + (diff.scoreDelta >= 0 ? "+" : "") + diff.scoreDelta +
          " · regressions: " + diff.regressions + "\n";
        md += "- New cycles: " + diff.addedCycles.length + "\n- New layer violations: " + diff.newViolations.length +
          "\n- New unresolved imports: " + diff.newUnresolved.length + "\n";
      }
      return md;
    }
  }
}

export function runCli(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log([
      "code-atlas — static dependency graph & architecture guard",
      "",
      "Usage: node src/cli.js [directory] [options]",
      "  --format md|json|dot|mermaid|sarif|annotations  Output format (default: md)",
      "  --impact <path>        Show transitive dependents of a source file",
      "  --layers a>b>c         Enforce layered architecture (high > low)",
      "  --baseline <file.json> Compare against a saved JSON report",
      "  --strict               Exit 1 on errors, regressions or score drop",
      "  --cycles               Include detailed cycle paths in Markdown",
      "  --max-files N          Maximum files to read (default: 300)",
      "  --exclude <glob>       Exclude path (repeatable)",
      "  --alias key=target     Extra path alias (repeatable)",
      "  --name <name>          Override project name",
      "  --uri-base <prefix>    URI prefix for SARIF locations",
      "  --out <file>           Write output to a file instead of stdout",
    ].join("\n"));
    return 0;
  }
  if (!FORMATS.includes(args.format)) throw new Error("Invalid --format: " + args.format);
  const fileMap = collectFiles(args.target, { maxFiles: args.maxFiles, exclude: args.exclude });
  const config = readJsonFile(path.join(path.resolve(args.target), ".codeatlas.json"));
  const report = analyzeFiles(fileMap, {
    name: args.name || (config && config.name) || undefined,
    maxFiles: args.maxFiles,
    exclude: [...(args.exclude || []), ...((config && config.exclude) || [])],
    layers: args.layers.length ? args.layers : (config && config.layers) || [],
    aliases: { ...((config && config.aliases) || {}), ...(args.aliases || {}) },
  });
  const impact = args.impact ? computeImpact(report.adjacency, args.impact) : null;
  const baseline = args.baseline ? readJsonFile(args.baseline) : null;
  const diff = baseline ? compareBaseline(report, baseline) : null;
  const out = renderReport(report, args, diff, impact);
  if (args.out) {
    const dest = path.resolve(args.out);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, out, "utf8");
  } else process.stdout.write(out);
  if (args.strict) {
    if (report.counts.error > 0 || (diff && diff.regressions > 0)) return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = runCli(process.argv.slice(2)); }
  catch (err) { console.error("Error: " + err.message); process.exitCode = 2; }
}
