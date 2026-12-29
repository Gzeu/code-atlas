/* Pure, environment-independent core of code-atlas.
   Shared by the Node CLI (src/cli.js) and the browser workbench (assets/app.js). */

export const SKIP_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "coverage", ".next", ".nuxt",
  "__pycache__", ".venv", "venv", "target", "vendor", ".cache", "out", ".turbo",
]);
export const SKIP_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".pdf",
  ".zip", ".gz", ".tar", ".mp3", ".mp4", ".wasm", ".woff", ".woff2", ".ttf", ".eot",
  ".pyc", ".pyo", ".class", ".o", ".so", ".dll", ".exe", ".lock",
]);
export const RESOLVE_EXTS = ["", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".py", ".json"];
export const INDEX_FILES = ["index.js", "index.mjs", "index.cjs", "index.jsx", "index.ts", "index.tsx", "__init__.py"];

export const JS_BUILTINS = new Set([
  "assert", "assert/strict", "async_hooks", "buffer", "child_process", "cluster", "console",
  "constants", "crypto", "dgram", "diagnostics_channel", "dns", "domain", "events", "fs",
  "fs/promises", "http", "http2", "https", "inspector", "module", "net", "os", "path",
  "path/posix", "path/win32", "perf_hooks", "process", "punycode", "querystring", "readline",
  "repl", "stream", "stream/promises", "string_decoder", "sys", "timers", "timers/promises",
  "tls", "trace_events", "tty", "url", "util", "v8", "vm", "wasi", "worker_threads", "zlib",
  "node:test", "node:sqlite", "node:sea",
]);
export const PY_BUILTINS = new Set([
  "abc", "argparse", "array", "asyncio", "base64", "bisect", "builtins", "calendar", "collections",
  "concurrent", "configparser", "contextlib", "copy", "csv", "dataclasses", "datetime", "decimal",
  "difflib", "email", "enum", "errno", "faulthandler", "fnmatch", "fractions", "functools",
  "gc", "getopt", "glob", "gzip", "hashlib", "heapq", "hmac", "html", "http", "importlib",
  "inspect", "io", "ipaddress", "itertools", "json", "logging", "math", "mimetypes",
  "multiprocessing", "operator", "os", "pathlib", "pickle", "platform", "pprint", "queue",
  "random", "re", "shlex", "shutil", "signal", "socket", "sqlite3", "stat", "string",
  "subprocess", "sys", "tarfile", "tempfile", "threading", "time", "timeit", "traceback",
  "typing", "unittest", "urllib", "uuid", "venv", "warnings", "weakref", "xml", "zipfile",
]);

export function normalizePath(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
}

export function detectLanguage(rel) {
  const p = normalizePath(rel);
  if (/\.(m?js|cjs|jsx)$/i.test(p)) return "js";
  if (/\.(ts|mts|cts|tsx)$/i.test(p)) return "ts";
  if (/\.py$/i.test(p)) return "py";
  return null;
}

export function isSourceFile(rel) {
  return detectLanguage(rel) !== null;
}

export function shouldInclude(rel, exclude = []) {
  const p = normalizePath(rel);
  if (!p || p.startsWith("/") || p.includes("..")) return false;
  const parts = p.split("/");
  if (parts.some((d) => SKIP_DIRS.has(d))) return false;
  const name = parts[parts.length - 1];
  if (SKIP_EXT.has((name.match(/\.[^.]+$/) || [""])[0].toLowerCase())) return false;
  for (const pattern of exclude || []) {
    if (!pattern) continue;
    const rx = new RegExp("^" + String(pattern).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
    if (rx.test(p)) return false;
  }
  return true;
}

export function parseTsconfigAliases(text) {
  const aliases = {};
  if (!text) return aliases;
  const clean = String(text).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  let baseUrl = "";
  const baseMatch = clean.match(/"baseUrl"\s*:\s*"([^"]+)"/);
  if (baseMatch) baseUrl = normalizePath(baseMatch[1]).replace(/\/$/, "");
  const pathsMatch = clean.match(/"paths"\s*:\s*\{([\s\S]*?)\n?\s*\}/);
  if (!pathsMatch) return aliases;
  const body = pathsMatch[1];
  const pairRx = /"([^"]+)"\s*:\s*\[([^\]]*)\]/g;
  let m;
  while ((m = pairRx.exec(body))) {
    const key = m[1];
    const first = (m[2].match(/"([^"]+)"/) || [])[1];
    if (!first) continue;
    const target = normalizePath(baseUrl ? (baseUrl + "/" + first) : first)
      .replace(/\/\*$/, "").replace(/\*$/, "").replace(/\/$/, "");
    const alias = key.replace(/\/\*$/, "").replace(/\*$/, "").replace(/\/$/, "");
    aliases[alias] = target;
  }
  return aliases;
}

export function parsePackageInfo(text) {
  if (!text) return null;
  try {
    const pkg = typeof text === "string" ? JSON.parse(text) : text;
    return {
      name: pkg.name || "",
      dependencies: Object.keys(pkg.dependencies || {}),
      devDependencies: Object.keys(pkg.devDependencies || {}),
      peerDependencies: Object.keys(pkg.peerDependencies || {}),
    };
  } catch { return null; }
}

/* Returns {imports:[{spec, kind, line, names}], exports:[{name, line, kind}]}. */
export function parseSource(source, rel, lang) {
  const text = String(source || "");
  const lines = text.split(/\r?\n/);
  const imports = [];
  const exports = [];
  const addLineMatch = (rx, kind, fn) => {
    lines.forEach((line, idx) => {
      const m = line.match(rx);
      if (m) fn(m, idx + 1, line, kind);
    });
  };

  if (lang === "js" || lang === "ts") {
    const combined = text;
    const addAbs = (spec, kind, line, names = [], order = 0) => {
      if (spec) imports.push({ spec, kind, line, names, order });
    };
    let m;
    const staticRx = /(?:^|\n)[ \t]*(?:import|export)\b[^;\n]*?\bfrom\s*["']([^"']+)["']/g;
    while ((m = staticRx.exec(combined))) {
      const line = combined.slice(0, m.index).split("\n").length;
      addAbs(m[1], /^\s*export/.test(m[0]) ? "reexport" : "import", line, parseNamedBindings(m[0]), m.index);
    }
    const multiRx = /(?:^|\n)[ \t]*(import|export)\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["']/g;
    while ((m = multiRx.exec(combined))) {
      const line = combined.slice(0, m.index).split("\n").length;
      addAbs(m[3], m[1] === "export" ? "reexport" : "import", line,
        m[2].split(",").map((p) => p.trim().match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/)).filter(Boolean).map((p) => p[2] || p[1]), m.index);
    }
    const sideRx = /(?:^|\n)[ \t]*import\s*["']([^"']+)["']/g;
    while ((m = sideRx.exec(combined))) addAbs(m[1], "import", combined.slice(0, m.index).split("\n").length, [], m.index);
    const dynRx = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
    while ((m = dynRx.exec(combined))) addAbs(m[1], "dynamic", combined.slice(0, m.index).split("\n").length, [], m.index);
    const reqRx = /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;
    while ((m = reqRx.exec(combined))) addAbs(m[1], "require", combined.slice(0, m.index).split("\n").length, [], m.index);
    const expFromRx = /(?:^|\n)[ \t]*export\s*\*\s*from\s*["']([^"']+)["']/g;
    while ((m = expFromRx.exec(combined))) addAbs(m[1], "reexport", combined.slice(0, m.index).split("\n").length, ["*"], m.index);

    lines.forEach((line, idx) => {
      const ln = idx + 1;
      let e;
      if ((e = line.match(/^\s*export\s+(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/))) {
        exports.push({ name: e[1], line: ln, kind: "named" });
      } else if ((e = line.match(/^\s*export\s*\{([^}]+)\}/))) {
        e[1].split(",").forEach((p) => {
          const alias = p.trim().match(/^(\w+)(?:\s+as\s+(\w+))?$/);
          if (alias) exports.push({ name: alias[2] || alias[1], line: ln, kind: "named" });
        });
      } else if (/^\s*export\s+default\b/.test(line)) {
        exports.push({ name: "default", line: ln, kind: "default" });
      } else if ((e = line.match(/^\s*(?:module\.exports\s*=\s*|exports\.)([A-Za-z_$][\w$]*)/))) {
        exports.push({ name: e[1], line: ln, kind: "cjs" });
      }
    });
  } else if (lang === "py") {
    lines.forEach((line, idx) => {
      const ln = idx + 1;
      let m;
      if ((m = line.match(/^\s*import\s+([A-Za-z_][\w.]*(?:\s+as\s+\w+)?(?:\s*,\s*[A-Za-z_][\w.]*(?:\s+as\s+\w+)?)*)/))) {
        m[1].split(",").forEach((s) => imports.push({ spec: s.trim().split(/\s+as\s+/)[0], kind: "import", line: ln, names: ["*"], order: idx }));
      } else if ((m = line.match(/^\s*from\s+([\w.]*)\s+import\s+(.+)/))) {
        const mod = m[1] || ".";
        const names = m[2].replace(/\s*#.*$/, "").replace(/[()]/g, " ").split(",").map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
        imports.push({ spec: mod, kind: "import", line: ln, names, order: idx });
      }
      if ((m = line.match(/^\s*(?:async\s+)?(?:def|class)\s+([A-Za-z_][\w]*)/))) {
        if (!m[1].startsWith("_")) exports.push({ name: m[1], line: ln, kind: "named" });
      }
      if ((m = line.match(/^\s*__all__\s*=\s*\[([^\]]*)\]/))) {
        (m[1].match(/["']([^"']+)["']/g) || []).forEach((s) =>
          exports.push({ name: s.slice(1, -1), line: ln, kind: "all" }));
      }
    });
  }
  const seenImp = new Set();
  const uniqueImports = imports.sort((a, b) => (a.order || 0) - (b.order || 0)).filter((i) => {
    const key = i.spec + "|" + i.kind + "|" + i.line + "|" + i.names.join(",");
    if (seenImp.has(key)) return false;
    seenImp.add(key);
    return true;
  });
  return { imports: uniqueImports, exports };
}

function parseNamedBindings(stmt) {
  const names = [];
  const brace = stmt.match(/\{([^}]*)\}/);
  if (brace) {
    brace[1].split(",").forEach((p) => {
      const m = p.trim().match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/);
      if (m) names.push(m[2] || m[1]);
    });
  }
  const def = stmt.match(/^[^=]*?\bimport\s+([A-Za-z_$][\w$]*)/);
  if (def) names.push(def[1]);
  const star = stmt.match(/\bimport\s+\*\s+as\s+([A-Za-z_$][\w$]*)/);
  if (star) names.push("*");
  return names.length ? names : ["*"];
}

export function resolveSpecifier(spec, fromRel, fileSet, opts = {}) {
  const aliases = opts.aliases || {};
  const pkg = opts.packageInfo;
  const lang = detectLanguage(fromRel);
  const bare = String(spec || "").trim();
  const base = bare.replace(/^node:/, "");
  if (bare.startsWith("node:") || (lang === "py" && PY_BUILTINS.has(base.split(".")[0])) ||
      ((lang === "js" || lang === "ts") && JS_BUILTINS.has(base))) {
    return { status: "builtin", target: bare, packageName: base, dependency: "builtin" };
  }
  let localBase = null;
  if (bare.startsWith(".") || (lang === "py" && bare.startsWith("."))) {
    const fromDir = normalizePath(fromRel).split("/").slice(0, -1);
    const parts = [...fromDir];
    for (const seg of bare.split("/")) {
      if (seg === ".") continue;
      if (seg === "..") parts.pop();
      else parts.push(seg);
    }
    localBase = parts.join("/");
  } else {
    const aliasKeys = Object.keys(aliases).sort((a, b) => b.length - a.length);
    for (const key of aliasKeys) {
      if (key === "" || bare === key || bare.startsWith(key + "/")) {
        const suffix = key === "" ? "/" + bare : bare.slice(key.length);
        localBase = normalizePath((aliases[key] || "") + suffix).replace(/^\/+/, "");
        break;
      }
    }
  }
  if (localBase !== null) {
    for (const ext of RESOLVE_EXTS) {
      const cand = localBase + ext;
      if (fileSet.has(cand)) return { status: "local", target: cand };
    }
    for (const idx of INDEX_FILES) {
      const cand = (localBase ? localBase + "/" : "") + idx;
      if (fileSet.has(cand)) return { status: "local", target: cand };
    }
    return { status: "unresolved", target: localBase, spec: bare };
  }
  const pkgName = bare.startsWith("@") ? bare.split("/").slice(0, 2).join("/") : bare.split("/")[0];
  let dependency = "unlisted";
  if (pkg) {
    if (pkg.dependencies.includes(pkgName)) dependency = "prod";
    else if (pkg.devDependencies.includes(pkgName)) dependency = "dev";
    else if (pkg.peerDependencies.includes(pkgName)) dependency = "peer";
  }
  return { status: "external", target: bare, packageName: pkgName, dependency };
}

/* Tarjan strongly connected components → canonical cycle paths. */
export function detectCycles(nodes, edges) {
  const ids = nodes.map((n) => n.path);
  const adj = new Map(ids.map((id) => [id, []]));
  for (const e of edges) {
    if (e.status === "local" && adj.has(e.from) && adj.has(e.to)) adj.get(e.from).push(e.to);
  }
  let index = 0;
  const idx = new Map(), low = new Map(), onStack = new Set(), stack = [];
  const sccs = [];
  const strong = (v) => {
    idx.set(v, index); low.set(v, index); index++;
    stack.push(v); onStack.add(v);
    for (const w of adj.get(v) || []) {
      if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
      sccs.push(comp.sort());
    }
  };
  for (const id of ids) if (!idx.has(id)) strong(id);

  const cycles = [];
  for (const comp of sccs) {
    if (comp.length === 1 && !(adj.get(comp[0]) || []).includes(comp[0])) continue;
    const set = new Set(comp);
    const start = comp[0];
    let best = null;
    const dfs = (cur, path, seen) => {
      if (best && path.length >= best.length) return;
      for (const next of adj.get(cur) || []) {
        if (!set.has(next)) continue;
        if (next === start) {
          const candidate = [...path, start];
          if (!best || candidate.length < best.length) best = candidate;
        } else if (!seen.has(next)) {
          seen.add(next); dfs(next, [...path, next], seen); seen.delete(next);
        }
      }
    };
    dfs(start, [start], new Set([start]));
    cycles.push({
      id: "cycle:" + comp.join("|"),
      members: comp,
      path: best || [start, start],
      edgeCount: (best ? best.length - 1 : 1),
      severity: "error",
    });
  }
  return cycles.sort((a, b) => b.members.length - a.members.length || a.members.join().localeCompare(b.members.join()));
}

/* Reverse BFS: which files are transitively affected when `from` changes? */
export function computeImpact(adjacency, from) {
  const reverse = new Map(Object.keys(adjacency).map((k) => [k, []]));
  for (const [src, targets] of Object.entries(adjacency)) {
    for (const t of targets) if (reverse.has(t)) reverse.get(t).push(src);
  }
  const depth = new Map([[from, 0]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift();
    for (const next of reverse.get(cur) || []) {
      if (!depth.has(next)) { depth.set(next, depth.get(cur) + 1); queue.push(next); }
    }
  }
  return {
    file: from,
    direct: (reverse.get(from) || []).sort(),
    impacted: [...depth.entries()].filter(([k]) => k !== from)
      .map(([path, d]) => ({ path, depth: d }))
      .sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)),
    maxDepth: Math.max(0, ...[...depth.values()]),
  };
}

export function computePageRank(ids, edges, iterations = 24) {
  const n = ids.length;
  if (!n) return {};
  const rank = Object.fromEntries(ids.map((id) => [id, 1 / n]));
  const out = new Map(ids.map((id) => [id, []]));
  for (const e of edges) if (e.status === "local" && out.has(e.from) && ids.includes(e.to)) out.get(e.from).push(e.to);
  for (let k = 0; k < iterations; k++) {
    const next = Object.fromEntries(ids.map((id) => [id, 0.15 / n]));
    for (const id of ids) {
      const targets = out.get(id) || [];
      if (!targets.length) continue;
      const share = 0.85 * rank[id] / targets.length;
      for (const t of targets) if (t in next) next[t] += share;
    }
    Object.assign(rank, next);
  }
  return rank;
}

function matchLayer(rel, layers) {
  const p = normalizePath(rel).toLowerCase();
  for (let i = 0; i < layers.length; i++) {
    const l = String(layers[i]).toLowerCase().trim();
    if (!l) continue;
    if (l.includes("*") || l.includes("/")) {
      const rx = new RegExp("^" + l.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
      const dir = p.split("/").slice(0, -1).join("/");
      if (rx.test(p) || rx.test(dir)) return i;
    } else if (p.split("/").includes(l)) return i;
  }
  return -1;
}

export function computeHealth(report) {
  const r = report;
  const n = Math.max(1, r.nodeCount);
  const cycles = Math.min(30, r.cycles.length * 8);
  const violations = Math.min(25, r.violations.length * 6);
  const unresolved = Math.min(20, r.unresolved.length * 5);
  const unlisted = Math.min(10, r.externalRefs.filter((e) => e.dependency === "unlisted").length * 2);
  const orphans = Math.round(Math.min(10, (r.orphans.length / n) * 20));
  const unused = Math.round(Math.min(5, (r.unusedExports.length / Math.max(1, r.exportCount)) * 10));
  const penalties = { cycles, violations, unresolved, unlisted, orphans, unused };
  const score = Math.max(0, 100 - Object.values(penalties).reduce((a, b) => a + b, 0));
  return { score, penalties, grade: score >= 90 ? "A" : score >= 75 ? "B" : score >= 55 ? "C" : score >= 35 ? "D" : "F" };
}

export function analyzeFiles(fileMap, opts = {}) {
  const raw = fileMap || {};
  const exclude = opts.exclude || [];
  const maxFiles = Math.max(1, parseInt(opts.maxFiles, 10) || 300);
  const entries = Object.keys(raw).filter((p) => shouldInclude(p, exclude)).sort();
  const included = entries.slice(0, maxFiles);
  const includedSet = new Set(included);
  const allSet = new Set(entries);
  const aliases = opts.aliases || parseTsconfigAliases(raw["tsconfig.json"] || opts.tsconfig || "");
  const packageInfo = opts.packageInfo || parsePackageInfo(raw["package.json"] || opts.packageJson || "");
  const layers = Array.isArray(opts.layers) && opts.layers.length ? opts.layers : [];

  const nodes = [];
  const localEdges = [];
  const externalRefs = [];
  const unresolved = [];
  const importedNames = new Map();
  let exportCount = 0;

  for (const rel of included) {
    const lang = detectLanguage(rel);
    if (!lang) continue;
    const content = String(raw[rel] || "");
    const parsed = parseSource(content, rel, lang);
    exportCount += parsed.exports.length;
    const node = {
      path: rel,
      lang,
      lines: content.split(/\r?\n/).length,
      bytes: new TextEncoder().encode(content).length,
      fanIn: 0,
      fanOut: 0,
      exports: parsed.exports,
      layer: layers.length ? (matchLayer(rel, layers) >= 0 ? layers[matchLayer(rel, layers)] : null) : null,
      layerIndex: matchLayer(rel, layers),
      rank: 0,
    };
    nodes.push(node);
    for (const imp of parsed.imports) {
      const res = resolveSpecifier(imp.spec, rel, allSet, { aliases, packageInfo });
      if (res.status === "local") {
        localEdges.push({ from: rel, to: res.target, spec: imp.spec, kind: imp.kind, line: imp.line, status: "local" });
        if (!importedNames.has(res.target)) importedNames.set(res.target, new Set());
        for (const nm of imp.names) importedNames.get(res.target).add(nm);
      } else if (res.status === "unresolved") {
        unresolved.push({ from: rel, spec: imp.spec, target: res.target, line: imp.line, kind: imp.kind });
      } else {
        externalRefs.push({ from: rel, spec: imp.spec, packageName: res.packageName, dependency: res.dependency, status: res.status, line: imp.line, kind: imp.kind });
      }
    }
  }

  const ids = new Set(nodes.map((n) => n.path));
  localEdges.sort((a, b) => a.from.localeCompare(b.from) || a.line - b.line);
  const adjacency = Object.fromEntries([...ids].map((id) => [id, []]));
  for (const e of localEdges) {
    if (adjacency[e.from]) adjacency[e.from].push(e.to);
    const target = nodes.find((n) => n.path === e.to);
    const source = nodes.find((n) => n.path === e.from);
    if (target) target.fanIn++;
    if (source) source.fanOut++;
  }

  const rank = computePageRank([...ids], localEdges);
  for (const n of nodes) n.rank = Number((rank[n.path] || 0).toFixed(5));

  const cycles = detectCycles(nodes, localEdges);
  const cycleMembers = new Set(cycles.flatMap((c) => c.members));
  for (const n of nodes) n.inCycle = cycleMembers.has(n.path);

  const violations = [];
  if (layers.length) {
    for (const e of localEdges) {
      const a = nodes.find((n) => n.path === e.from);
      const b = nodes.find((n) => n.path === e.to);
      if (!a || !b || a.layerIndex < 0 || b.layerIndex < 0) continue;
      if (a.layerIndex > b.layerIndex) {
        violations.push({ from: e.from, to: e.to, fromLayer: a.layer, toLayer: b.layer, spec: e.spec, line: e.line, severity: "error" });
      }
    }
  }

  const entryNames = /^(index|main|cli|app|server|__main__)\./i;
  const orphans = nodes.length > 1
    ? nodes.filter((n) => n.fanIn === 0 && n.fanOut === 0 && !entryNames.test(n.path.split("/").pop())).map((n) => n.path)
    : [];
  const unusedExports = [];
  for (const n of nodes) {
    const used = importedNames.get(n.path) || new Set();
    for (const exp of n.exports) {
      if (exp.name.startsWith("_")) continue;
      if (!used.has("*") && !used.has(exp.name)) unusedExports.push({ path: n.path, name: exp.name, line: exp.line });
    }
  }

  const findings = [];
  for (const c of cycles) {
    findings.push({ id: c.id, severity: c.severity, code: "DEPENDENCY_CYCLE", title: "Dependency cycle",
      message: "Cycle of " + c.members.length + " files: " + c.path.join(" -> "), path: c.members[0], line: 1, pathList: c.members });
  }
  for (const v of violations) {
    findings.push({ id: "layer:" + v.from + ":" + v.to + ":" + v.line, severity: "error", code: "LAYER_VIOLATION",
      title: "Forbidden layer dependency", message: v.fromLayer + " must not import " + v.toLayer, path: v.from, line: v.line });
  }
  for (const u of unresolved) {
    findings.push({ id: "unresolved:" + u.from + ":" + u.line + ":" + u.spec, severity: "error", code: "UNRESOLVED_IMPORT",
      title: "Unresolved local import", message: "Cannot resolve '" + u.spec + "' from " + u.from, path: u.from, line: u.line });
  }
  for (const e of externalRefs.filter((r) => r.dependency === "unlisted")) {
    findings.push({ id: "unlisted:" + e.from + ":" + e.line + ":" + e.packageName, severity: "warning", code: "UNLISTED_DEPENDENCY",
      title: "Unlisted package", message: "'" + e.packageName + "' is not declared in package.json", path: e.from, line: e.line });
  }
  for (const p of orphans) {
    findings.push({ id: "orphan:" + p, severity: "info", code: "ORPHAN_FILE", title: "Orphan file",
      message: "No incoming or outgoing local imports: " + p, path: p, line: 1 });
  }
  for (const u of unusedExports) {
    findings.push({ id: "unused:" + u.path + ":" + u.name, severity: "info", code: "UNUSED_EXPORT",
      title: "Unused export", message: "'" + u.name + "' is exported but not imported locally", path: u.path, line: u.line });
  }
  const rankOrder = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => rankOrder[a.severity] - rankOrder[b.severity] || a.code.localeCompare(b.code) || a.path.localeCompare(b.path));

  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;

  const report = {
    name: opts.name || (packageInfo && packageInfo.name) || "repo",
    generatedAt: new Date().toISOString(),
    version: 1,
    layers,
    aliases,
    packageInfo,
    nodeCount: nodes.length,
    edgeCount: localEdges.length,
    exportCount,
    fileCount: included.length,
    truncated: entries.length > maxFiles,
    counts,
    nodes: nodes.sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path)),
    edges: localEdges,
    adjacency,
    externalRefs,
    unresolved,
    cycles,
    violations,
    orphans,
    unusedExports,
    findings,
  };
  report.health = computeHealth(report);
  return report;
}

export function compareBaseline(current, baseline) {
  if (!baseline || typeof baseline !== "object") return null;
  const key = (arr, fn) => new Set((arr || []).map(fn));
  const curCycles = key(current.cycles, (c) => c.id);
  const baseCycles = key(baseline.cycles, (c) => c.id);
  const curViol = key(current.violations, (v) => v.from + "->" + v.to + ":" + v.line);
  const baseViol = key(baseline.violations, (v) => v.from + "->" + v.to + ":" + v.line);
  const curUnres = key(current.unresolved, (u) => u.from + ":" + u.line + ":" + u.spec);
  const baseUnres = key(baseline.unresolved, (u) => u.from + ":" + u.line + ":" + u.spec);
  const diff = {
    addedCycles: [...curCycles].filter((x) => !baseCycles.has(x)),
    removedCycles: [...baseCycles].filter((x) => !curCycles.has(x)),
    newViolations: [...curViol].filter((x) => !baseViol.has(x)),
    resolvedViolations: [...baseViol].filter((x) => !curViol.has(x)),
    newUnresolved: [...curUnres].filter((x) => !baseUnres.has(x)),
    resolvedUnresolved: [...baseUnres].filter((x) => !curUnres.has(x)),
    scoreDelta: (current.health?.score || 0) - (baseline.health?.score || 0),
  };
  diff.regressions = diff.addedCycles.length + diff.newViolations.length + diff.newUnresolved.length + (diff.scoreDelta < 0 ? 1 : 0);
  return diff;
}

export function renderJson(report, impact = null) {
  const out = {
    name: report.name, generatedAt: report.generatedAt, version: report.version,
    health: report.health, counts: report.counts,
    nodeCount: report.nodeCount, edgeCount: report.edgeCount, exportCount: report.exportCount,
    layers: report.layers, aliases: report.aliases,
    nodes: report.nodes.map(({ path, lang, lines, bytes, fanIn, fanOut, rank, layer, inCycle, exports }) =>
      ({ path, lang, lines, bytes, fanIn, fanOut, rank, layer, inCycle, exports: exports.map((e) => e.name) })),
    edges: report.edges, externalRefs: report.externalRefs, unresolved: report.unresolved,
    cycles: report.cycles, violations: report.violations, orphans: report.orphans,
    unusedExports: report.unusedExports, findings: report.findings,
  };
  if (impact) out.impact = impact;
  return JSON.stringify(out, null, 2) + "\n";
}

export function renderMarkdown(report, opts = {}) {
  const out = [];
  out.push("# Code Atlas: " + report.name);
  out.push("");
  out.push("Health: **" + report.health.score + "/100 (" + report.health.grade + ")** · " +
    report.nodeCount + " source files · " + report.edgeCount + " local edges · " +
    report.counts.error + " errors, " + report.counts.warning + " warnings, " + report.counts.info + " info");
  out.push("");
  if (report.layers.length) out.push("Layers (high → low): " + report.layers.join(" > ") + "");
  out.push("## Findings");
  if (!report.findings.length) out.push("No findings.");
  else for (const f of report.findings.slice(0, opts.maxFindings || 100)) {
    out.push("- **[" + f.severity.toUpperCase() + "] " + f.code + "** " + f.message + " (`" + f.path + ":" + f.line + "`)");
  }
  out.push("");
  out.push("## Most depended-upon files");
  out.push("| File | Fan-in | Fan-out | Rank | Layer |");
  out.push("| --- | ---: | ---: | ---: | --- |");
  for (const n of report.nodes.slice(0, 12)) {
    out.push("| `" + n.path + "` | " + n.fanIn + " | " + n.fanOut + " | " + n.rank.toFixed(4) + " | " + (n.layer || "—") + " |");
  }
  if (opts.impact) {
    out.push("");
    out.push("## Impact: `" + opts.impact.file + "`");
    out.push("Direct dependents: " + (opts.impact.direct.length || 0) + " · Transitive: " + opts.impact.impacted.length);
    for (const i of opts.impact.impacted) out.push("- depth " + i.depth + ": `" + i.path + "`");
  }
  return out.join("\n") + "\n";
}

export function renderDot(report) {
  const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const out = ["digraph code_atlas {", '  rankdir="LR";', '  node [shape=box, style="rounded,filled", fillcolor="#f8fafc", color="#cbd5e1", fontname="monospace", fontsize=10];'];
  for (const n of report.nodes) {
    const color = n.inCycle ? '#fee2e2' : n.layer === "ui" ? "#eef2ff" : n.layer === "domain" ? "#ecfeff" : n.layer === "data" ? "#f0fdf4" : "#f8fafc";
    out.push('  "' + esc(n.path) + '" [fillcolor="' + color + '", label="' + esc(n.path + "\n" + n.fanIn + " in / " + n.fanOut + " out") + '"];');
  }
  for (const e of report.edges) out.push('  "' + esc(e.from) + '" -> "' + esc(e.to) + '" [color="' + (e.kind === "dynamic" ? '#f59e0b' : '#64748b') + '"];');
  out.push("}");
  return out.join("\n") + "\n";
}

export function renderMermaid(report) {
  const esc = (s) => String(s).replace(/["\[\]{}<>|]/g, "_");
  const out = ["flowchart LR"];
  for (const n of report.nodes) {
    const cls = n.inCycle ? ":::cycle" : n.layer ? ":::" + esc(n.layer) : "";
    out.push('  "' + esc(n.path) + '"' + cls);
  }
  for (const e of report.edges) out.push('  "' + esc(e.from) + '" --> "' + esc(e.to) + '"');
  if (report.cycles.length) out.push("  classDef cycle fill:#fee2e2,stroke:#dc2626;");
  for (const l of report.layers || []) out.push("  classDef " + esc(l) + " fill:#eef2ff,stroke:#6366f1;");
  return out.join("\n") + "\n";
}

export function renderSarif(report, opts = {}) {
  const rules = {};
  for (const f of report.findings) {
    if (!rules[f.code]) rules[f.code] = { id: f.code, name: f.title, shortDescription: { text: f.title },
      defaultConfiguration: { level: f.severity === "error" ? "error" : f.severity === "warning" ? "warning" : "note" } };
  }
  return JSON.stringify({
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "code-atlas", version: "1.0.0", rules: Object.values(rules) } },
      results: report.findings.map((f) => ({
        ruleId: f.code, level: f.severity === "error" ? "error" : f.severity === "warning" ? "warning" : "note",
        message: { text: f.message },
        locations: [{ physicalLocation: { artifactLocation: { uri: opts.uriBase ? opts.uriBase + f.path : f.path },
          region: { startLine: Math.max(1, f.line || 1) } } }],
      })),
    }],
  }, null, 2) + "\n";
}

export function renderAnnotations(report) {
  const level = { error: "error", warning: "warning", info: "notice" };
  return report.findings.map((f) =>
    "::" + (level[f.severity] || "notice") + " file=" + f.path + ",line=" + Math.max(1, f.line || 1) + "::" + f.code + ": " + f.message.replace(/[\r\n]/g, " ")
  ).join("\n") + (report.findings.length ? "\n" : "");
}
