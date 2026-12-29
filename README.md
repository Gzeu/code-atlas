# code-atlas

[![CI](https://github.com/Gzeu/code-atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/Gzeu/code-atlas/actions)
[![Node 20+](https://img.shields.io/badge/Node-20%2B-339933)](https://nodejs.org/)
[![Runtime: Browser + Node](https://img.shields.io/badge/Runtime-Browser%20%2B%20Node-4f46e5)](#pure-api)
[![Dependencies: zero](https://img.shields.io/badge/Dependencies-zero-059669)](#quick-start)
[![License: MIT](https://img.shields.io/badge/License-MIT-4f46e5)](LICENSE)

**See the real shape of your codebase.** A zero-dependency static dependency-graph and architecture guard for JavaScript, TypeScript and Python. It parses real import/export statements, resolves relative paths and TypeScript aliases, then runs actual graph algorithms to expose cycles, blast radius, layer violations and architectural decay — in an interactive browser workbench and in CI.

![Interactive dependency graph](assets/screenshot-desktop.png)

## Features

- **Real import graph**: static ESM imports, re-exports, dynamic `import()`, CommonJS `require()`, Python `import` / `from … import`, `tsconfig.json` path aliases, barrel `index.*` resolution, builtin and external package classification.
- **Tarjan SCC cycle detection**: every strongly connected component is reduced to its shortest concrete cycle path (`a → b → c → a`), not just a count.
- **Blast-radius analysis**: reverse BFS from any file returns all direct and transitive dependents with exact hop depth; iterative PageRank ranks architectural hotspots.
- **Architecture rules**: enforce layered boundaries (`ui > domain > data` by default via `.codeatlas.json` or `--layers`) and get line-numbered violation findings.
- **Health score (0–100)** with a transparent penalty breakdown: cycles, layer violations, unresolved imports, unlisted packages, orphans and unused exports.
- **CI-ready outputs**: Markdown, JSON, Graphviz DOT, Mermaid, **SARIF 2.1.0** and GitHub Actions annotations, plus `--baseline` regression diffs and `--strict` exit codes.
- **One pure core**: `src/core.js` has no filesystem dependency and is shared by the Node CLI and the browser workbench.
- **Private by design**: the browser workbench reads files in memory with the File API; nothing is uploaded.

## Quick start

```bash
npm test
node src/cli.js . --format md --cycles
node src/cli.js . --layers ui>domain>data --strict
node src/cli.js . --impact src/core.js
node src/cli.js . --format json > atlas-baseline.json
node src/cli.js . --baseline atlas-baseline.json --strict
node src/cli.js . --format sarif --out atlas.sarif
```

Open `index.html` locally (or enable GitHub Pages on `main`) for the interactive canvas workbench: load the demo project, upload files or a folder, click nodes to trace impact, filter findings and export reports.

## Screenshots

Captured from the interactive workbench with the built-in demo project loaded.

| Desktop | Mobile |
| --- | --- |
| ![Desktop graph workbench](assets/screenshot-desktop.png) | ![Mobile graph workbench](assets/screenshot-mobile.png) |

## CLI reference

| Flag | Description |
| --- | --- |
| `--format md\|json\|dot\|mermaid\|sarif\|annotations` | Output format (default `md`) |
| `--cycles` | Include detailed cycle paths in Markdown |
| `--impact <path>` | Show transitive dependents of a source file |
| `--layers a>b>c` | Enforce layer order (high → low); config default in `.codeatlas.json` |
| `--baseline <file.json>` | Compare against a saved JSON report |
| `--strict` | Exit 1 on error findings or baseline regressions |
| `--max-files N` | Maximum files to read (default 300) |
| `--exclude <glob>` | Exclude a path (repeatable) |
| `--alias key=target` | Extra path alias (repeatable) |
| `--name <name>` | Override project name |
| `--uri-base <prefix>` | URI prefix for SARIF locations |
| `--out <file>` | Write output to a file |

Dependency rules: `src/core.js` (pure) → `src/fs.js` / `src/cli.js` (Node) and `assets/app.js` (browser). The CLI does not import browser modules, which keeps the analyzer's own graph acyclic.

### GitHub Actions example

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with:
    node-version: "20"
- run: node src/cli.js . --format json > atlas-baseline.json
- run: node src/cli.js . --baseline atlas-baseline.json --strict
- run: node src/cli.js . --format sarif --out atlas.sarif
```

Upload `atlas.sarif` with `github/codeql-action/upload-sarif@v3` to see findings as code-scanning annotations.

## Pure API

`src/core.js` is a pure ESM module with no `node:fs` import. Pass a `{ relativePath: sourceText }` map from any environment:

```js
import {
  analyzeFiles, computeImpact, compareBaseline,
  renderMarkdown, renderJson, renderSarif,
} from "./src/core.js";

const report = analyzeFiles({
  "package.json": '{"name":"app","dependencies":{"express":"^4"}}',
  "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["src/*"]}}}',
  "src/ui/app.js": 'import { service } from "@/domain/service"; export const boot = service;',
  "src/domain/service.js": 'export const service = () => 1;',
}, { layers: ["ui", "domain", "data"] });

console.log(report.health);          // { score, grade, penalties }
console.log(report.cycles);          // [{ id, members, path, ... }]
console.log(report.violations);      // forbidden layer edges
console.log(computeImpact(report.adjacency, "src/domain/service.js"));
console.log(renderMarkdown(report));
```

`analyzeFiles` returns `nodes`, `edges`, `adjacency`, `externalRefs`, `unresolved`, `cycles`, `violations`, `orphans`, `unusedExports`, `findings`, `counts` and `health`. `compareBaseline(current, baseline)` reports added cycles, new violations, new unresolved imports and the score delta.

## Parsing scope

Static regex-based parsing with line tracking is intentionally dependency-free, so it runs instantly in the browser and in CI without installing TypeScript or Python tooling. It handles standard import/export forms, multiline named imports, Python relative imports and `__all__`; it does not evaluate computed `require(expr)` or `import(expr)` dynamic string expressions. Files in `.git`, `node_modules`, `dist`, `build`, `coverage`, `.venv`, `target` and binary extensions are skipped automatically.

## Testing

```bash
npm test
node src/cli.js . --format md
```

15 tests cover parsing, alias resolution, Tarjan cycles, impact depth, layer rules, health scoring, baseline diffs, all six output formats, filesystem collection and CLI strict mode. CI runs the full suite plus every output format on each push.

## Privacy

Both the CLI and the browser workbench are completely local. The browser page makes no network requests, stores nothing and sends no file contents anywhere.

## License

MIT — see [LICENSE](LICENSE).
