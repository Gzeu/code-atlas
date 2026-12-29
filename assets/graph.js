/* Interactive Canvas 2D dependency graph renderer for code-atlas.
   Deterministic seeded layout, pan/zoom, hit-testing, impact and cycle highlights. */
(function (root) {
  "use strict";

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let s = seed || 1;
    return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }

  class AtlasGraph {
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.opts = opts || {};
      this.nodes = [];
      this.edges = [];
      this.nodeMap = new Map();
      this.scale = 1;
      this.offset = { x: 0, y: 0 };
      this.selected = null;
      this.hovered = null;
      this.impacted = new Set();
      this.highlight = new Set();
      this.search = "";
      this.alpha = 1;
      this.energy = 0;
      this.raf = null;
      this._bind();
    }

    _bind() {
      const c = this.canvas;
      let drag = null;
      c.addEventListener("pointerdown", (e) => {
        const p = this._point(e);
        const hit = this._hit(p);
        drag = { x: e.clientX, y: e.clientY, ox: this.offset.x, oy: this.offset.y, hit, moved: false };
        c.setPointerCapture(e.pointerId);
      });
      c.addEventListener("pointermove", (e) => {
        const p = this._point(e);
        if (drag) {
          const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
          if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
          if (drag.moved) {
            this.offset.x = drag.ox + dx; this.offset.y = drag.oy + dy;
            this._draw(); return;
          }
        }
        const hit = this._hit(p);
        if (hit && hit.path !== this.hovered) {
          this.hovered = hit.path; c.style.cursor = "pointer"; this._draw();
          if (this.opts.onHover) this.opts.onHover(hit.path);
        } else if (!hit && this.hovered) {
          this.hovered = null; c.style.cursor = "grab"; this._draw();
          if (this.opts.onHover) this.opts.onHover(null);
        }
      });
      c.addEventListener("pointerup", (e) => {
        if (drag && !drag.moved && drag.hit && this.opts.onSelect) this.opts.onSelect(drag.hit.path);
        drag = null;
      });
      c.addEventListener("pointerleave", () => { this.hovered = null; this._draw(); });
      c.addEventListener("wheel", (e) => {
        e.preventDefault();
        const p = this._point(e);
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        const next = Math.max(0.35, Math.min(3, this.scale * factor));
        this.offset.x = p.x - (p.x - this.offset.x) * (next / this.scale);
        this.offset.y = p.y - (p.y - this.offset.y) * (next / this.scale);
        this.scale = next;
        this._draw();
      }, { passive: false });
    }

    _point(e) {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    _world(p) {
      return { x: (p.x - this.offset.x) / this.scale, y: (p.y - this.offset.y) / this.scale };
    }
    _hit(p) {
      const w = this._world(p);
      for (let i = this.nodes.length - 1; i >= 0; i--) {
        const n = this.nodes[i];
        if (w.x >= n.x - n.w / 2 && w.x <= n.x + n.w / 2 && w.y >= n.y - n.h / 2 && w.y <= n.y + n.h / 2) return n;
      }
      return null;
    }

    setData(report) {
      const rand = rng(1337 + report.nodeCount * 31);
      const cx = 560, cy = 320;
      const layerOrder = report.layers || [];
      const layered = layerOrder.length >= 2 && report.nodes.some((n) => n.layer);
      const columnOf = (n) => {
        const i = n.layer ? layerOrder.indexOf(n.layer) : -1;
        return i >= 0 ? 200 + i * 340 : cx;
      };
      const columns = new Map();
      this.nodeMap = new Map();
      this.nodes = (report.nodes || []).map((n, i) => {
        const angle = (i / Math.max(1, report.nodeCount)) * Math.PI * 2 + rand() * 0.4;
        const radius = 90 + Math.sqrt(i + 1) * 44;
        const label = n.path.split("/").pop();
        const w = Math.max(96, Math.min(210, label.length * 7 + 26));
        const tx = layered ? columnOf(n) : cx + Math.cos(angle) * radius;
        const colKey = layered ? String(tx) : "free";
        if (!columns.has(colKey)) columns.set(colKey, []);
        const idx = columns.get(colKey).length;
        columns.get(colKey).push(1);
        const node = {
          path: n.path, label, layer: n.layer, inCycle: n.inCycle,
          fanIn: n.fanIn, fanOut: n.fanOut, rank: n.rank,
          x: tx, y: layered ? 90 + idx * 74 : cy + Math.sin(angle) * radius,
          targetX: tx,
          vx: 0, vy: 0, w, h: 34,
        };
        this.nodeMap.set(n.path, node);
        return node;
      });
      this.layered = layered;
      this.edges = (report.edges || []).filter((e) => this.nodeMap.has(e.from) && this.nodeMap.has(e.to));
      this.selected = null;
      this.impacted = new Set();
      this.highlight = new Set((report.cycles || []).flatMap((c) => c.members));
      this.fit();
      this._relax(140);
      this.fit();
      this._draw();
    }

    _relax(steps) {
      const n = this.nodes.length;
      if (!n) return;
      const layered = this.layered;
      for (let k = 0; k < steps; k++) {
        for (const a of this.nodes) {
          for (const b of this.nodes) {
            if (a === b) continue;
            const dx = a.x - b.x, dy = a.y - b.y;
            const d2 = Math.max(400, dx * dx + dy * dy);
            const force = (layered && Math.abs(a.targetX - b.targetX) < 1 ? 60000 : 26000) / d2;
            a.vx += dx * force * 0.001; a.vy += dy * force * 0.001;
          }
        }
        for (const e of this.edges) {
          const a = this.nodeMap.get(e.from), b = this.nodeMap.get(e.to);
          const dx = b.x - a.x, dy = b.y - a.y;
          const d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
          const force = (d - (layered ? 260 : 200)) * 0.01;
          a.vx += (dx / d) * force; a.vy += (dy / d) * force;
          b.vx -= (dx / d) * force; b.vy -= (dy / d) * force;
        }
        for (const a of this.nodes) {
          if (layered) {
            a.vx += (a.targetX - a.x) * 0.09;
            a.vy += (320 - a.y) * 0.004;
          } else {
            a.vx += (560 - a.x) * 0.0016; a.vy += (320 - a.y) * 0.0016;
          }
          a.x += Math.max(-14, Math.min(14, a.vx)); a.y += Math.max(-14, Math.min(14, a.vy));
          a.vx *= 0.72; a.vy *= 0.72;
        }
      }
    }

    fit() {
      if (!this.nodes.length) return;
      const xs = this.nodes.map((n) => n.x), ys = this.nodes.map((n) => n.y);
      const minX = Math.min(...xs) - 100, maxX = Math.max(...xs) + 100;
      const minY = Math.min(...ys) - 55, maxY = Math.max(...ys) + 55;
      const rect = this.canvas.getBoundingClientRect();
      const w = rect.width || 760, h = rect.height || 500;
      this.scale = Math.max(0.35, Math.min(2.1, Math.min(w / (maxX - minX), h / (maxY - minY))));
      this.offset.x = w / 2 - ((minX + maxX) / 2) * this.scale;
      this.offset.y = h / 2 - ((minY + maxY) / 2) * this.scale;
      this._draw();
    }
    zoom(factor) {
      const rect = this.canvas.getBoundingClientRect();
      const p = { x: rect.width / 2, y: rect.height / 2 };
      const next = Math.max(0.35, Math.min(3, this.scale * factor));
      this.offset.x = p.x - (p.x - this.offset.x) * (next / this.scale);
      this.offset.y = p.y - (p.y - this.offset.y) * (next / this.scale);
      this.scale = next;
      this._draw();
    }
    setSelected(path, impacted) {
      this.selected = path;
      this.impacted = new Set(impacted || []);
      this._draw();
    }
    setSearch(text) { this.search = String(text || "").toLowerCase(); this._draw(); }
    focusNode(path) {
      const n = this.nodeMap.get(path);
      if (!n) return;
      const rect = this.canvas.getBoundingClientRect();
      this.offset.x = rect.width / 2 - n.x * this.scale;
      this.offset.y = rect.height / 2 - n.y * this.scale;
      this._draw();
    }

    _colors() {
      const cs = getComputedStyle(document.body);
      const get = (k, fallback) => (cs.getPropertyValue(k) || "").trim() || fallback;
      return {
        bg: get("--tp-surface", "#ffffff"),
        border: get("--tp-border", "#e2e8f0"),
        text: get("--tp-text", "#0f172a"),
        muted: get("--tp-muted", "#475569"),
        accent: get("--tp-accent", "#4f46e5"),
        teal: get("--tp-teal", "#0d9488"),
        danger: get("--tp-danger", "#dc2626"),
      };
    }

    _draw() {
      const c = this.canvas, ctx = this.ctx;
      const rect = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.floor(rect.width)), h = Math.max(1, Math.floor(rect.height));
      if (c.width !== Math.floor(w * dpr) || c.height !== Math.floor(h * dpr)) {
        c.width = Math.floor(w * dpr); c.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const col = this._colors();
      ctx.fillStyle = col.bg;
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.translate(this.offset.x, this.offset.y);
      ctx.scale(this.scale, this.scale);

      for (const e of this.edges) {
        const a = this.nodeMap.get(e.from), b = this.nodeMap.get(e.to);
        const active = this.selected && (e.from === this.selected || e.to === this.selected);
        const highlighted = this.highlight.has(e.from) && this.highlight.has(e.to) && e.from !== e.to;
        ctx.strokeStyle = active ? col.accent : highlighted ? col.danger : col.border;
        ctx.lineWidth = active ? 2.2 : highlighted ? 1.8 : 1.15;
        ctx.globalAlpha = this.selected && !active && !highlighted ? 0.32 : 0.9;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.max(1, Math.hypot(dx, dy));
        const sx = a.x + (dx / d) * (a.w / 2 + 2), sy = a.y + (dy / d) * (a.h / 2 + 2);
        const ex = b.x - (dx / d) * (b.w / 2 + 6), ey = b.y - (dy / d) * (b.h / 2 + 6);
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
        const ang = Math.atan2(dy, dx);
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - 7 * Math.cos(ang - 0.42), ey - 7 * Math.sin(ang - 0.42));
        ctx.lineTo(ex - 7 * Math.cos(ang + 0.42), ey - 7 * Math.sin(ang + 0.42));
        ctx.closePath(); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
      }
      ctx.globalAlpha = 1;

      for (const n of this.nodes) {
        const isSel = n.path === this.selected;
        const isImp = this.impacted.has(n.path);
        const isMatch = this.search && n.path.toLowerCase().includes(this.search);
        const isCy = this.highlight.has(n.path);
        const fill = isSel ? col.accent : isImp ? "#f59e0b" : isCy ? "#fee2e2" :
          n.layer === "ui" ? "#eef2ff" : n.layer === "domain" ? "#ecfeff" : n.layer === "data" ? "#f0fdf4" : col.bg;
        const stroke = isSel ? col.accent : isImp ? "#d97706" : isCy ? col.danger : isMatch ? col.teal : col.border;
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = isSel || isImp ? 2.4 : 1.2;
        const x = n.x - n.w / 2, y = n.y - n.h / 2;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, n.w, n.h, 7);
        else ctx.rect(x, y, n.w, n.h);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = isSel ? "#ffffff" : col.text;
        ctx.font = "600 11.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        const label = n.label.length > 24 ? n.label.slice(0, 22) + "…" : n.label;
        ctx.fillText(label, n.x, n.y);
      }
      ctx.restore();
    }
  }

  root.AtlasGraph = AtlasGraph;
})(window);
