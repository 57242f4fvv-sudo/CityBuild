import { GameRegistry, TILE_SIZE_PX } from './registry.js';
import { generateDeposits } from './worldgen.js';

export const PLOT_BASE_PRICE = 200000;
export const PLOT_PRICE_STEP = 20000;
export const PLOT_SIZE = 32;

function normalizeBuildingDef(def) {
  if (!def) return null;

  let width = Number(def.width) || 1;
  let height = Number(def.height) || 1;

  if ((!def.width || !def.height) && typeof def.size === 'string') {
    const parts = def.size.toLowerCase().split('x').map(Number);
    if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
      width = parts[0];
      height = parts[1];
    }
  }

  let cells = Array.isArray(def.cells) && def.cells.length > 0
    ? def.cells.map(c => ({ x: Number(c.x) || 0, y: Number(c.y) || 0 }))
    : null;

  if (!cells) {
    cells = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        cells.push({ x, y });
      }
    }
  }

  return {
    ...def,
    width,
    height,
    cells
  };
}

export class GameMap {
  constructor(width = 64, height = 64, options = {}) {
    this.width = width;
    this.height = height;
    this.tileSize = options.tileSize || TILE_SIZE_PX;
    this.buildings = [];
    this.nextUid = 1;

    this.grid = new Array(width * height).fill(null);
    this.deposits = options.deposits || generateDeposits(width, height, options.seed || 42);
    this.cellPlotId = new Int32Array(width * height).fill(-1);
    this.plots = [];
    this.boughtPlotsCount = 0;

    this.initPlots(options.plotSizeX || PLOT_SIZE, options.plotSizeY || PLOT_SIZE);

    this.camera = {
      x: 0,
      y: 0,
      zoom: options.initialZoom || (width >= 256 ? 1.2 : 2),
      minZoom: 0.35,
      maxZoom: 6
    };

    this.pointers = new Map();
    this.gesture = {
      mode: 'none',
      lastCenterX: 0,
      lastCenterY: 0,
      lastDist: 0,
      movedDistance: 0,
      wasTwoFingerGesture: false
    };

    this._boundCanvasHandlers = null;

    this.onSelectBuilding = options.onSelectBuilding || null;
    this.onPlaceBuilding = options.onPlaceBuilding || null;
    this.onRemoveBuilding = options.onRemoveBuilding || null;
    this.onSelectLockedPlot = options.onSelectLockedPlot || null;
    this.onStateChange = options.onStateChange || null;
  }

  resolveDef(defOrId) {
    const raw = typeof defOrId === 'string' ? GameRegistry.getBuilding(defOrId) : defOrId;
    return normalizeBuildingDef(raw);
  }

  initPlots(stepX = PLOT_SIZE, stepY = PLOT_SIZE) {
    this.plots = [];
    this.cellPlotId.fill(-1);

    let plotIndex = 0;
    for (let py = 0; py < this.height; py += stepY) {
      for (let px = 0; px < this.width; px += stepX) {
        const w = Math.min(stepX, this.width - px);
        const h = Math.min(stepY, this.height - py);
        if (w <= 0 || h <= 0) continue;

        const cells = [];
        for (let y = py; y < py + h; y++) {
          for (let x = px; x < px + w; x++) {
            cells.push({ x, y });
            this.cellPlotId[y * this.width + x] = plotIndex;
          }
        }

        this.plots.push({
          id: plotIndex,
          x: px,
          y: py,
          w,
          h,
          cells,
          unlocked: false
        });
        plotIndex += 1;
      }
    }

    if (this.plots.length > 0) {
      const midX = Math.floor(this.width / 2);
      const midY = Math.floor(this.height / 2);
      const centerPlot = this.getPlotAt(midX, midY) || this.plots[0];
      centerPlot.unlocked = true;
    }
  }

  getNextPlotPrice() {
    return PLOT_BASE_PRICE + this.boughtPlotsCount * PLOT_PRICE_STEP;
  }

  getPlotAt(tileX, tileY) {
    if (tileX < 0 || tileY < 0 || tileX >= this.width || tileY >= this.height) return null;
    const id = this.cellPlotId[tileY * this.width + tileX];
    return id >= 0 ? this.plots[id] : null;
  }

  isCellUnlocked(tileX, tileY) {
    const plot = this.getPlotAt(tileX, tileY);
    if (!plot) return true;
    return Boolean(plot.unlocked);
  }

  unlockPlot(plotId) {
    const plot = this.plots.find(p => p.id === plotId);
    if (!plot || plot.unlocked) return false;
    plot.unlocked = true;
    this.boughtPlotsCount += 1;
    if (this.onStateChange) this.onStateChange();
    return true;
  }

  getBuildingAt(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    return this.grid[y * this.width + x] || null;
  }

  canPlaceBuilding(rawDef, tileX, tileY, { ignoreLock = false } = {}) {
    const def = this.resolveDef(rawDef);
    if (!def) return { ok: false, reason: 'Не выбрано здание' };
    if (tileX < 0 || tileY < 0 || tileX + def.width > this.width || tileY + def.height > this.height) {
      return { ok: false, reason: 'Выход за границы карты' };
    }

    for (const c of def.cells) {
      const gx = tileX + c.x;
      const gy = tileY + c.y;

      if (!ignoreLock && !this.isCellUnlocked(gx, gy)) {
        const plot = this.getPlotAt(gx, gy);
        return {
          ok: false,
          reason: `Участок 32×32 закрыт (выкуп: $${this.getNextPlotPrice().toLocaleString('ru-RU')})`,
          lockedPlot: plot
        };
      }

      const existing = this.grid[gy * this.width + gx];
      if (existing) {
        return { ok: false, reason: 'Клетка занята' };
      }
    }

    if (def.extractor?.depositType) {
      const hasDeposit = def.cells.some(c => {
        const idx = (tileY + c.y) * this.width + (tileX + c.x);
        return this.deposits[idx] === def.extractor.depositType;
      });
      if (!hasDeposit) {
        return { ok: false, reason: `Нужно месторождение (${def.extractor.depositType})` };
      }
    }

    return { ok: true, def };
  }

  placeBuilding(rawDef, tileX, tileY, options = {}) {
    const check = this.canPlaceBuilding(rawDef, tileX, tileY, options);
    if (!check.ok) return check;

    const def = check.def;
    const inst = {
      uid: this.nextUid++,
      defId: def.id,
      x: tileX,
      y: tileY,
      width: def.width,
      height: def.height,
      cells: def.cells.map(c => ({ x: c.x, y: c.y }))
    };

    for (const c of inst.cells) {
      const gx = inst.x + c.x;
      const gy = inst.y + c.y;
      this.grid[gy * this.width + gx] = inst;
    }

    this.buildings.push(inst);
    return { ok: true, building: inst };
  }

  removeBuilding(uid) {
    const idx = this.buildings.findIndex(b => b.uid === uid);
    if (idx === -1) return null;
    const [inst] = this.buildings.splice(idx, 1);
    for (const c of inst.cells) {
      const gx = inst.x + c.x;
      const gy = inst.y + c.y;
      if (this.grid[gy * this.width + gx]?.uid === uid) {
        this.grid[gy * this.width + gx] = null;
      }
    }
    return inst;
  }

  screenToTile(clientX, clientY, canvas) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const sx = (clientX - rect.left) * scaleX;
    const sy = (clientY - rect.top) * scaleY;
    const tileScreenSize = this.tileSize * this.camera.zoom;

    return {
      tileX: Math.floor((sx + this.camera.x * this.camera.zoom) / tileScreenSize),
      tileY: Math.floor((sy + this.camera.y * this.camera.zoom) / tileScreenSize)
    };
  }

  attachCanvasControls(canvas, getToolMode) {
    if (!canvas) return;
    canvas.style.touchAction = 'none';

    if (this._boundCanvasHandlers) {
      const old = this._boundCanvasHandlers;
      canvas.removeEventListener('pointerdown', old.onDown);
      canvas.removeEventListener('pointermove', old.onMove);
      canvas.removeEventListener('pointerup', old.onUp);
      canvas.removeEventListener('pointercancel', old.onUp);
      canvas.removeEventListener('wheel', old.onWheel);
    }

    const activeTapPointers = new Set();
    let tapHandledForCurrentGesture = false;

    const getTwoPointersInfo = () => {
      const pts = Array.from(this.pointers.values());
      const p1 = pts[0];
      const p2 = pts[1];
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      return {
        cx: (p1.x + p2.x) * 0.5,
        cy: (p1.y + p2.y) * 0.5,
        dist: Math.hypot(dx, dy) || 1
      };
    };

    const onDown = e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      canvas.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      activeTapPointers.add(e.pointerId);

      if (this.pointers.size >= 2) {
        const info = getTwoPointersInfo();
        this.gesture.mode = 'pan_zoom';
        this.gesture.lastCenterX = info.cx;
        this.gesture.lastCenterY = info.cy;
        this.gesture.lastDist = info.dist;
        this.gesture.wasTwoFingerGesture = true;
        tapHandledForCurrentGesture = true;
      } else {
        this.gesture.mode = 'none';
        this.gesture.movedDistance = 0;
        this.gesture.wasTwoFingerGesture = false;
        tapHandledForCurrentGesture = false;
      }
    };

    const onMove = e => {
      if (!this.pointers.has(e.pointerId)) return;
      const prev = this.pointers.get(e.pointerId);
      const dxSingle = e.clientX - prev.x;
      const dySingle = e.clientY - prev.y;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size >= 2) {
        const info = getTwoPointersInfo();

        const moveX = info.cx - this.gesture.lastCenterX;
        const moveY = info.cy - this.gesture.lastCenterY;
        this.camera.x -= moveX / this.camera.zoom;
        this.camera.y -= moveY / this.camera.zoom;

        const zoomFactor = info.dist / (this.gesture.lastDist || info.dist);
        const oldZoom = this.camera.zoom;
        const newZoom = Math.max(
          this.camera.minZoom,
          Math.min(this.camera.maxZoom, oldZoom * zoomFactor)
        );

        if (newZoom !== oldZoom) {
          const rect = canvas.getBoundingClientRect();
          const scaleX = canvas.width / Math.max(1, rect.width);
          const scaleY = canvas.height / Math.max(1, rect.height);
          const localX = (info.cx - rect.left) * scaleX;
          const localY = (info.cy - rect.top) * scaleY;

          const worldX = localX / oldZoom + this.camera.x;
          const worldY = localY / oldZoom + this.camera.y;

          this.camera.zoom = newZoom;
          this.camera.x = worldX - localX / newZoom;
          this.camera.y = worldY - localY / newZoom;
        }

        this.gesture.lastCenterX = info.cx;
        this.gesture.lastCenterY = info.cy;
        this.gesture.lastDist = info.dist;
        this.gesture.wasTwoFingerGesture = true;
        tapHandledForCurrentGesture = true;
      } else if (this.pointers.size === 1 && !this.gesture.wasTwoFingerGesture) {
        this.gesture.movedDistance += Math.hypot(dxSingle, dySingle);
        if (this.gesture.movedDistance > 10) {
          tapHandledForCurrentGesture = true;
        }
      }
    };

    const onUp = e => {
      if (!this.pointers.has(e.pointerId)) return;
      e.preventDefault?.();

      const wasTwoFinger = this.gesture.wasTwoFingerGesture;
      const moved = this.gesture.movedDistance;
      const canTriggerTap =
        activeTapPointers.has(e.pointerId) &&
        !tapHandledForCurrentGesture &&
        !wasTwoFinger &&
        moved <= 10;

      this.pointers.delete(e.pointerId);
      activeTapPointers.delete(e.pointerId);

      if (this.pointers.size >= 2) {
        const info = getTwoPointersInfo();
        this.gesture.lastCenterX = info.cx;
        this.gesture.lastCenterY = info.cy;
        this.gesture.lastDist = info.dist;
        tapHandledForCurrentGesture = true;
        return;
      }

      if (this.pointers.size === 1) {
        this.gesture.mode = 'none';
        this.gesture.movedDistance = 999;
        tapHandledForCurrentGesture = true;
        return;
      }

      this.gesture.mode = 'none';
      this.gesture.movedDistance = 0;
      this.gesture.wasTwoFingerGesture = false;

      if (!canTriggerTap) {
        tapHandledForCurrentGesture = false;
        return;
      }

      tapHandledForCurrentGesture = true;

      const { tileX, tileY } = this.screenToTile(e.clientX, e.clientY, canvas);
      const clickedBuilding = this.getBuildingAt(tileX, tileY);
      const plot = this.getPlotAt(tileX, tileY);
      const tool = typeof getToolMode === 'function' ? getToolMode() : { type: 'build', defId: null };

      if (tool.type === 'remove') {
        if (clickedBuilding && this.onRemoveBuilding) {
          this.onRemoveBuilding(clickedBuilding, tileX, tileY);
        }
        return;
      }

      if (plot && !plot.unlocked) {
        if (this.onSelectLockedPlot) {
          this.onSelectLockedPlot(plot, this.getNextPlotPrice());
        }
        return;
      }

      if (tool.type === 'build' && tool.defId) {
        const def = this.resolveDef(tool.defId);
        if (def && this.onPlaceBuilding) {
          this.onPlaceBuilding(def, tileX, tileY, clickedBuilding);
        }
        return;
      }

      if (clickedBuilding && this.onSelectBuilding) {
        this.onSelectBuilding(clickedBuilding);
      }
    };

    const onWheel = e => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / Math.max(1, rect.width);
      const scaleY = canvas.height / Math.max(1, rect.height);
      const localX = (e.clientX - rect.left) * scaleX;
      const localY = (e.clientY - rect.top) * scaleY;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const oldZoom = this.camera.zoom;
      const newZoom = Math.max(this.camera.minZoom, Math.min(this.camera.maxZoom, oldZoom * factor));
      if (newZoom === oldZoom) return;

      const worldX = localX / oldZoom + this.camera.x;
      const worldY = localY / oldZoom + this.camera.y;
      this.camera.zoom = newZoom;
      this.camera.x = worldX - localX / newZoom;
      this.camera.y = worldY - localY / newZoom;
    };

    this._boundCanvasHandlers = { onDown, onMove, onUp, onWheel };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
  }

  render(ctx, canvas, utilitySystem) {
    if (!ctx || !canvas) return;

    ctx.fillStyle = '#131923';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.x, -this.camera.y);

    const ts = this.tileSize;

    const minX = Math.max(0, Math.floor(this.camera.x / ts) - 1);
    const maxX = Math.min(this.width, Math.ceil((this.camera.x + canvas.width / this.camera.zoom) / ts) + 1);
    const minY = Math.max(0, Math.floor(this.camera.y / ts) - 1);
    const maxY = Math.min(this.height, Math.ceil((this.camera.y + canvas.height / this.camera.zoom) / ts) + 1);

    ctx.fillStyle = '#18202c';
    ctx.fillRect(minX * ts, minY * ts, (maxX - minX) * ts, (maxY - minY) * ts);

    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        const dep = this.deposits[y * this.width + x];
        if (!dep) continue;
        const res = GameRegistry.getAllResources().find(r => r.depositType === dep);
        ctx.fillStyle = res?.color || '#8b6f5c';
        ctx.globalAlpha = 0.45;
        ctx.fillRect(x * ts + 1, y * ts + 1, ts - 2, ts - 2);
      }
    }
    ctx.globalAlpha = 1;

    if (this.camera.zoom >= 1.1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 0.5;
      for (let x = minX; x <= maxX; x++) {
        ctx.beginPath();
        ctx.moveTo(x * ts, minY * ts);
        ctx.lineTo(x * ts, maxY * ts);
        ctx.stroke();
      }
      for (let y = minY; y <= maxY; y++) {
        ctx.beginPath();
        ctx.moveTo(minX * ts, y * ts);
        ctx.lineTo(maxX * ts, y * ts);
        ctx.stroke();
      }
    }

    for (const inst of this.buildings) {
      const def = this.resolveDef(inst.defId);
      if (!def) continue;

      const w = inst.width || def.width || 1;
      const h = inst.height || def.height || 1;

      if (inst.x + w < minX || inst.x > maxX || inst.y + h < minY || inst.y > maxY) {
        continue;
      }

      if (def.isTree) {
        const cx = (inst.x + 0.5) * ts;
        const cy = (inst.y + 0.5) * ts;
        ctx.fillStyle = def.color || '#22c55e';
        ctx.beginPath();
        ctx.arc(cx, cy, ts * 0.36, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#14532d';
        ctx.lineWidth = 0.7;
        ctx.stroke();
        continue;
      }

      const st = utilitySystem?.getOrCreateBuildingState(inst.uid, def);
      ctx.fillStyle = def.color || '#7c8aa6';
      ctx.fillRect(inst.x * ts, inst.y * ts, w * ts, h * ts);

      if (st?.status === 'half') {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.5;
      } else if (st?.status === 'closed') {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
      } else {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.8;
      }
      ctx.strokeRect(inst.x * ts, inst.y * ts, w * ts, h * ts);
    }

    const nextPrice = this.getNextPlotPrice();
    for (const plot of this.plots) {
      if (plot.x + plot.w < minX || plot.x > maxX || plot.y + plot.h < minY || plot.y > maxY) {
        continue;
      }

      if (!plot.unlocked) {
        ctx.fillStyle = 'rgba(7, 10, 16, 0.65)';
        ctx.fillRect(plot.x * ts, plot.y * ts, plot.w * ts, plot.h * ts);

        ctx.strokeStyle = 'rgba(248, 113, 113, 0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(plot.x * ts, plot.y * ts, plot.w * ts, plot.h * ts);

        ctx.fillStyle = '#fca5a5';
        ctx.font = 'bold 6px sans-serif';
        ctx.fillText(`$${Math.round(nextPrice / 1000)}k`, plot.x * ts + 2, plot.y * ts + 7);
      } else {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(plot.x * ts, plot.y * ts, plot.w * ts, plot.h * ts);
      }
    }

    ctx.restore();
  }

  exportState() {
    return {
      width: this.width,
      height: this.height,
      nextUid: this.nextUid,
      boughtPlotsCount: this.boughtPlotsCount,
      buildings: this.buildings.map(b => ({ ...b })),
      deposits: [...this.deposits],
      unlockedPlots: this.plots.map(p => ({ id: p.id, unlocked: p.unlocked })),
      camera: { ...this.camera }
    };
  }

  importState(data) {
    if (!data) return;
    this.nextUid = data.nextUid || 1;
    this.boughtPlotsCount = data.boughtPlotsCount || 0;
    if (Array.isArray(data.deposits) && data.deposits.length === this.width * this.height) {
      this.deposits = [...data.deposits];
    }
    if (Array.isArray(data.unlockedPlots)) {
      const mapUnlocked = new Map(data.unlockedPlots.map(u => [u.id, u.unlocked]));
      for (const p of this.plots) {
        if (mapUnlocked.has(p.id)) p.unlocked = Boolean(mapUnlocked.get(p.id));
      }
    }
    if (data.camera) {
      this.camera.x = data.camera.x ?? this.camera.x;
      this.camera.y = data.camera.y ?? this.camera.y;
      this.camera.zoom = data.camera.zoom ?? this.camera.zoom;
    }

    this.grid.fill(null);
    this.buildings = [];
    for (const b of (data.buildings || [])) {
      const def = this.resolveDef(b.defId);
      if (!def) continue;
      const cells = b.cells || def.cells;
      const inst = {
        uid: b.uid,
        defId: def.id,
        x: b.x,
        y: b.y,
        width: b.width || def.width,
        height: b.height || def.height,
        cells: cells.map(c => ({ x: c.x, y: c.y }))
      };
      for (const c of inst.cells) {
        const gx = inst.x + c.x;
        const gy = inst.y + c.y;
        if (gx >= 0 && gy >= 0 && gx < this.width && gy < this.height) {
          this.grid[gy * this.width + gx] = inst;
        }
      }
      this.buildings.push(inst);
    }
  }
}
