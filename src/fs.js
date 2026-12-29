#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { shouldInclude } from "./core.js";

export function collectFiles(rootDir = ".", opts = {}) {
  const root = path.resolve(rootDir);
  const maxFiles = Math.max(1, parseInt(opts.maxFiles, 10) || 300);
  const exclude = opts.exclude || [];
  const files = {};
  const stack = [root];
  while (stack.length && Object.keys(files).length < maxFiles * 2) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join("/");
      if (e.isDirectory()) {
        if (shouldInclude(rel + "/", exclude)) stack.push(abs);
      } else if (e.isFile() && shouldInclude(rel, exclude)) {
        try {
          const stat = fs.statSync(abs);
          if (stat.size > 2_000_000) continue;
          files[rel] = fs.readFileSync(abs, "utf8");
        } catch { /* skip unreadable or binary */ }
      }
    }
  }
  return files;
}

export function readJsonFile(filePath) {
  if (!filePath) return null;
  try { return JSON.parse(fs.readFileSync(path.resolve(filePath), "utf8")); }
  catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Error("Cannot read " + filePath + ": " + err.message);
  }
}
