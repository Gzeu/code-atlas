import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  analyzeFiles, parseSource, parseTsconfigAliases, parsePackageInfo, resolveSpecifier,
  detectCycles, computeImpact, computeHealth, compareBaseline,
  renderJson, renderMarkdown, renderDot, renderMermaid, renderSarif, renderAnnotations,
} from "../src/core.js";
import { collectFiles } from "../src/fs.js";

const CLI = path.resolve("src/cli.js");
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-atlas-"));
  const write = (p, s) => { const f = path.join(dir, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  write("package.json", JSON.stringify({ name: "atlas-demo", dependencies: { lodash: "^4.17.21" } }));
  write("src/ui/app.js", 'import { service } from "../domain/service.js";\nexport function boot(){ return service(); }\n');
  write("src/domain/service.js", 'import { db } from "../data/db.js";\nimport { boot } from "../ui/app.js";\nexport const service = () => db(boot);\n');
  write("src/data/db.js", 'import _ from "lodash";\nexport const db = (x) => x;\n');
  return dir;
}
function cleanup(dir) { fs.rmSync(dir, { recursive: true, force: true }); }

test("parseSource extracts JS static, dynamic, require and re-export statements", () => {
  const src = [
    'import { a, b as c } from "./a";',
    'import * as ns from "./ns";',
    'import {\n  multi\n} from "./multi";',
    'export { x, y as z } from "./re";',
    'const lazy = () => import("./lazy");',
    'const fs = require("node:fs");',
    'export function run(){}',
    'export default 42;',
  ].join("\n");
  const r = parseSource(src, "src/index.js", "js");
  assert.deepEqual(r.imports.map((i) => i.spec), ["./a", "./ns", "./multi", "./re", "./lazy", "node:fs"]);
  assert.equal(r.imports[4].kind, "dynamic");
  assert.equal(r.imports[5].kind, "require");
  assert.ok(r.exports.some((e) => e.name === "run"));
  assert.ok(r.exports.some((e) => e.name === "default"));
});

test("parseSource extracts Python imports, definitions and __all__", () => {
  const src = 'import os, sys\nfrom .helpers import load as l\nfrom pkg.mod import *\n\nclass Service:\n    pass\n\ndef run():\n    pass\n\n__all__ = ["Service", "run"]\n';
  const r = parseSource(src, "src/app.py", "py");
  assert.deepEqual(r.imports.map((i) => i.spec), ["os", "sys", ".helpers", "pkg.mod"]);
  assert.ok(r.exports.some((e) => e.name === "Service"));
  assert.equal(r.exports.filter((e) => e.name === "run").length, 2);
});

test("parseTsconfigAliases resolves baseUrl and wildcard paths", () => {
  const aliases = parseTsconfigAliases('{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"],"@app":["src/app"]}}}');
  assert.equal(aliases["@"], "src");
  assert.equal(aliases["@app"], "src/app");
});

test("resolveSpecifier handles relative, index, builtin, external and unresolved", () => {
  const pkg = parsePackageInfo('{"dependencies":{"lodash":"^4"}}');
  const set = new Set(["src/util/index.ts", "src/a.js"]);
  const r1 = resolveSpecifier("./util", "src/a.js", set, { packageInfo: pkg });
  assert.equal(r1.status, "local");
  assert.equal(r1.target, "src/util/index.ts");
  assert.equal(resolveSpecifier("node:fs", "src/a.js", set, { packageInfo: pkg }).status, "builtin");
  assert.equal(resolveSpecifier("lodash/fp", "src/a.js", set, { packageInfo: pkg }).dependency, "prod");
  assert.equal(resolveSpecifier("unlisted-pkg", "src/a.js", set, { packageInfo: pkg }).dependency, "unlisted");
  assert.equal(resolveSpecifier("./missing", "src/a.js", set, { packageInfo: pkg }).status, "unresolved");
});

test("analyzeFiles builds a weighted graph with fan-in, fan-out and PageRank", () => {
  const files = {
    "src/ui/app.js": 'import { service } from "../domain/service.js";\nexport const boot = () => service();\n',
    "src/domain/service.js": 'import { db } from "../data/db.js";\nexport const service = () => db();\n',
    "src/data/db.js": 'export const db = () => 1;\n',
  };
  const r = analyzeFiles(files);
  assert.equal(r.nodeCount, 3);
  assert.equal(r.edgeCount, 2);
  assert.ok(r.health.score >= 90);
  const db = r.nodes.find((n) => n.path === "src/data/db.js");
  assert.equal(db.fanIn, 1);
  assert.ok(db.rank > 0);
});

test("detectCycles finds exact cycles including self-loops", () => {
  const nodes = [{ path: "a.js" }, { path: "b.js" }, { path: "c.js" }, { path: "d.js" }];
  const edges = [
    { from: "a.js", to: "b.js", status: "local" },
    { from: "b.js", to: "c.js", status: "local" },
    { from: "c.js", to: "a.js", status: "local" },
    { from: "c.js", to: "c.js", status: "local" },
    { from: "d.js", to: "d.js", status: "local" },
  ];
  const cycles = detectCycles(nodes, edges);
  assert.equal(cycles.length, 2);
  assert.ok(cycles.some((c) => c.path.join("->") === "a.js->b.js->c.js->a.js"));
  assert.ok(cycles.some((c) => c.path.join("->") === "d.js->d.js"));
});

test("computeImpact returns transitive dependents with BFS depth", () => {
  const adjacency = { a: ["b"], b: ["c"], c: [], d: ["b"] };
  const impact = computeImpact(adjacency, "c");
  assert.equal(impact.maxDepth, 2);
  assert.deepEqual(impact.impacted.map((i) => i.path), ["b", "a", "d"]);
});

test("layer rules flag imports from lower layers into higher layers", () => {
  const files = {
    "src/ui/app.js": 'import { svc } from "../domain/service.js";\nexport const boot = svc;\n',
    "src/domain/service.js": 'import { db } from "../data/db.js";\nimport { boot } from "../ui/app.js";\nexport const svc = () => db(boot);\n',
    "src/data/db.js": 'export const db = () => 1;\n',
  };
  const r = analyzeFiles(files, { layers: ["ui", "domain", "data"] });
  assert.equal(r.violations.length, 1);
  assert.equal(r.violations[0].from, "src/domain/service.js");
  assert.equal(r.violations[0].to, "src/ui/app.js");
  assert.ok(r.findings.some((f) => f.code === "LAYER_VIOLATION"));
});

test("unused exports and orphan files are reported", () => {
  const files = {
    "src/index.js": 'import { used } from "./lib.js";\nexport const main = used;\n',
    "src/lib.js": 'export const used = 1;\nexport const unused = 2;\n',
    "src/loose.js": 'export const lonely = 3;\n',
  };
  const r = analyzeFiles(files);
  assert.deepEqual(r.orphans, ["src/loose.js"]);
  assert.ok(r.unusedExports.some((u) => u.path === "src/lib.js" && u.name === "unused"));
  assert.ok(!r.unusedExports.some((u) => u.name === "used"));
});

test("computeHealth lowers the score with penalties", () => {
  const clean = analyzeFiles({ "src/a.js": "export const a = 1;\n", "src/b.js": 'import { a } from "./a.js";\nexport const c = a;\n' });
  const messy = analyzeFiles({ "src/a.js": 'import { b } from "./b.js";\nexport const a = b;\n', "src/b.js": 'import { a } from "./a.js";\nexport const b = a;\n' });
  assert.ok(clean.health.score >= 90);
  assert.ok(messy.health.score < 100);
  assert.ok(messy.health.score < clean.health.score);
  assert.ok(messy.health.penalties.cycles > 0);
});

test("compareBaseline detects new cycles and score regressions", () => {
  const base = analyzeFiles({ "src/a.js": "console.log(1);\n" });
  const now = analyzeFiles({ "src/a.js": 'import { b } from "./b.js";\nexport const a = b;\n', "src/b.js": 'import { a } from "./a.js";\nexport const b = a;\n' });
  const diff = compareBaseline(now, base);
  assert.equal(diff.addedCycles.length, 1);
  assert.ok(diff.scoreDelta < 0);
  assert.ok(diff.regressions >= 2);
});

test("all output formats are valid", () => {
  const r = analyzeFiles({ "src/a.js": 'import { b } from "./b.js";\nexport const a = b;\n', "src/b.js": 'import { a } from "./a.js";\nexport const b = a;\n' });
  assert.equal(JSON.parse(renderJson(r)).nodeCount, 2);
  assert.ok(renderMarkdown(r).includes("DEPENDENCY_CYCLE"));
  assert.ok(renderDot(r).startsWith("digraph"));
  assert.ok(renderMermaid(r).startsWith("flowchart LR"));
  const sarif = JSON.parse(renderSarif(r));
  assert.equal(sarif.version, "2.1.0");
  assert.ok(sarif.runs[0].results.length > 0);
  assert.ok(renderAnnotations(r).includes("::error"));
});

test("collectFiles skips generated directories and binary files", () => {
  const dir = fixture();
  fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "x.js"), "export const x = 1;");
  fs.writeFileSync(path.join(dir, "logo.png"), Buffer.from([137, 80, 78, 71]));
  const files = collectFiles(dir);
  assert.ok(files["src/ui/app.js"]);
  assert.ok(!Object.keys(files).some((p) => p.includes("node_modules") || p.endsWith(".png")));
  cleanup(dir);
});

test("CLI strict mode enforces layer rules and baseline regressions", () => {
  const dir = fixture();
  let code = 0;
  try { execFileSync(process.execPath, [CLI, dir, "--strict", "--layers", "data>domain>ui"], { stdio: "pipe" }); }
  catch (e) { code = e.status; }
  assert.equal(code, 1);
  cleanup(dir);

  const clean = fs.mkdtempSync(path.join(os.tmpdir(), "code-atlas-clean-"));
  fs.mkdirSync(path.join(clean, "src"), { recursive: true });
  fs.writeFileSync(path.join(clean, "src/index.js"), 'import { lib } from "./lib.js";\nexport const main = lib;\n');
  fs.writeFileSync(path.join(clean, "src/lib.js"), "export const lib = 1;\n");
  const json = execFileSync(process.execPath, [CLI, clean, "--format", "json"], { encoding: "utf8" });
  const baseline = path.join(clean, "baseline.json");
  fs.writeFileSync(baseline, json);
  assert.ok(execFileSync(process.execPath, [CLI, clean, "--strict", "--baseline", baseline], { encoding: "utf8" }).includes("Health:"));
  fs.writeFileSync(path.join(clean, "src/index.js"), 'import { lib } from "./lib.js";\nexport const main = lib;\n');
  fs.writeFileSync(path.join(clean, "src/lib.js"), 'import { main } from "./index.js";\nexport const lib = main;\n');
  code = 0;
  try { execFileSync(process.execPath, [CLI, clean, "--strict", "--baseline", baseline], { stdio: "pipe" }); }
  catch (e) { code = e.status; }
  assert.equal(code, 1);
  cleanup(clean);
});

test("CLI writes SARIF, DOT and Mermaid reports to disk", () => {
  const dir = fixture();
  const out = path.join(dir, "report.sarif");
  execFileSync(process.execPath, [CLI, dir, "--format", "sarif", "--out", out]);
  const sarif = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(sarif.runs[0].tool.driver.name, "code-atlas");
  const dot = execFileSync(process.execPath, [CLI, dir, "--format", "dot"], { encoding: "utf8" });
  assert.ok(dot.includes("digraph code_atlas"));
  cleanup(dir);
});
