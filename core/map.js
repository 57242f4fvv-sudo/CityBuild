import { GameRegistry, TILE_SIZE_PX } from './registry.js';
import { generateDeposits } from './worldgen.js';

export const PLOT_BASE_PRICE = 200000;
export const PLOT_PRICE_STEP = 20000;
export const PLOT_SIZE = 32;

function normalizeDef(rawDef) {
  if (!rawDef) return null;
  const def = typeof rawDef === 'string' ? GameRegistry.getBuilding(rawDef) : rawDef;
  if (!def) return null;

  let widthCells = Number(def.width) || 1;
  let heightCells = Number(def.height) || 1;

  if ((!def.width || !def.height) && typeof def.size === 'string') {
    const parts = def.size.toLowerCase().split('x').map(Number);
    if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
      widthCells = parts[0];
      heightCells = parts[1];
    }
  }

  let cells;
  if (Array.isArray(def.cells) && def.cells.length > 0) {
    cells = def.cells.map(c => ({ x: Number(c.x) || 0, y: Number(c.y) || 0 }));
    const maxX = Math.max(...cells.map(c => c.x));
    const maxY = Math.max(...cells.map(c => c.y));
    widthCells = Math.max(widthCells, maxX + 1);
    heightCells = Math.max(heightCells, maxY + 1);
  } else {
    cells = [];
    for (let y = 0; y < heightCells; y++) {
      for (let x = 0; x < widthCells; x++) {
        cells.push({ x, y });
      }
    }
  }

  return {
    ...def,
    width: widthCells,
    height: heightCells,
    cells
  };
}

export class GameMap {
  constructor(widthCells = 64, heightCells = 64, options = {}) {
    this.width = widthCells;
    this.height = heightCells;
    this.tileSize = options.tileSize || TILE_SIZE_PX;
    this.worldWidthPx = this.width * this.tileSize;
    this.worldHeightPx = this.height * this.tileSize;

    this.buildings = [];
    this.nextUid = 1;

    this.grid = new Array(this.width * this.height).fill(null);
    this.roads = new Uint8Array(this.width * this.height);
    this.deposits = options.deposits || generateDeposits(this.width, this.height, options.seed || 42);
    this.cellPlotId = new Int32Array(this.width * this.height).fill(-1);
    this.plots = [];
    this.boughtPlotsCount = 0;

    this.initPlots(options.plotSizeX || PLOT_SIZE, options.plotSizeY || PLOT_SIZE);

    this.camera = {
      x: 0,
      y: 0,
      zoom: options.initialZoom || (this.width >= 256 ? 1.2 : 2),
      minZoom: 0.35,
      maxZoom: 6
    };

    this.ghost = {
      active: false,
      worldX: 0,
      worldY: 0,
      defId: null
    };

    this.dragArea = {
      active: false,
      defId: null,
      mode: 'drag_area',
      startWorldX: 0,
      startWorldY: 0,
      currWorldX: 0,
      currWorldY: 0,
      pxX: 0,
      pxY: 0,
      pxW: 0,
      pxH: 0,
      widthCells: 1,
      heightCells: 1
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

    this._lastTapTime = 0;

    this.onSelectBuilding = options.onSelectBuilding || null;
    this.onPlaceBuilding = options.onPlaceBuilding || null;
    this.onDragAreaPlace = options.onDragAreaPlace || null;
    this.onRemoveBuilding = options.onRemoveBuilding || null;
    this.onSelectLockedPlot = options.onSelectLockedPlot || null;
    this.onStateChange = options.onStateChange || null;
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

  hasRoad(tileX, tileY) {
    if (tileX < 0 || tileY < 0 || tileX >= this.width || tileY >= this.height) return false;
    return this.roads[tileY * this.width + tileX] === 1;
  }

  setRoad(tileX, tileY, enabled = true) {
    if (tileX < 0 || tileY < 0 || tileX >= this.width || tileY >= this.height) return false;
    if (!this.isCellUnlocked(tileX, tileY)) return false;
    if (this.grid[tileY * this.width + tileX]) return false;
    this.roads[tileY * this.width + tileX] = enabled ? 1 : 0;
    return true;
  }

  // ÐÐ¾Ð·Ð²ÑÐ°ÑÐ°ÐµÑ ÑÐ¿Ð¸ÑÐ¾Ðº ÑÐµÐ°Ð»ÑÐ½ÑÑ Ð¿Ð¾Ð¿Ð¸ÐºÑÐµÐ»ÑÐ½ÑÑ Ð¿ÑÑÐ¼Ð¾ÑÐ³Ð¾Ð»ÑÐ½Ð¸ÐºÐ¾Ð², Ð¸Ð· ÐºÐ¾ÑÐ¾ÑÑÑ ÑÐ¾ÑÑÐ¾Ð¸Ñ ÑÐ¸Ð³ÑÑÐ°
  getShapeRects(defOrInst, pxX, pxY, overridePxW = null, overridePxH = null) {
    const ts = this.tileSize;
    const shapeCells = Array.isArray(defOrInst?.shapeCells) && defOrInst.shapeCells.length > 0
      ? defOrInst.shapeCells
      : (Array.isArray(defOrInst?.cells) && defOrInst.cells.length > 0 && !defOrInst.uid
          ? defOrInst.cells
          : null);

    // ÐÑÐ»Ð¸ Ð¾Ð±Ð»Ð°ÑÑÑ ÑÐ°ÑÑÑÐ½ÑÑÐ° (overridePxW / overridePxH) Ð¸Ð»Ð¸ ÑÐ¾ÑÐ¼Ð° Ð½Ðµ Ð·Ð°Ð´Ð°Ð½Ð° â Ð¾Ð´Ð¸Ð½ Ð¿ÑÑÐ¼Ð¾ÑÐ³Ð¾Ð»ÑÐ½Ð¸Ðº
    if ((overridePxW !== null && overridePxH !== null) || !shapeCells) {
      const w = overridePxW ?? (defOrInst?.pxW ?? (defOrInst?.width || 1) * ts);
      const h = overridePxH ?? (defOrInst?.pxH ?? (defOrInst?.height || 1) * ts);
      return [{ x: pxX, y: pxY, w, h }];
    }

    // ÐÐ°Ð¶Ð´ÑÐ¹ Ð±Ð»Ð¾Ðº ÑÐ¾ÑÐ¼Ñ (Ð½Ð°Ð¿ÑÐ¸Ð¼ÐµÑ Ð±ÑÐºÐ²Ð° Ð, Ð, Ð) Ð¸Ð¼ÐµÐµÑ ÑÐµÐ°Ð»ÑÐ½ÑÐ¹ ÑÐ°Ð·Ð¼ÐµÑ 1x1 ÑÐ°Ð¹Ð» (8x8 px) Ð² Ð¼Ð¸ÑÐ¾Ð²ÑÑ Ð¿Ð¸ÐºÑÐµÐ»ÑÑ
    return shapeCells.map(c => ({
      x: pxX + (Number(c.x) || 0) * ts,
      y: pxY + (Number(c.y) || 0) * ts,
      w: ts,
      h: ts
    }));
  }

  getBuildingAt(tileX, tileY) {
    if (tileX < 0 || tileY < 0 || tileX >= this.width || tileY >= this.height) return null;
    return this.grid[tileY * this.width + tileX] || null;
  }

  // ÐÐ¾Ð¿Ð°Ð´Ð°Ð½Ð¸Ðµ ÐºÑÑÑÐ¾ÑÐ°/Ð¿Ð°Ð»ÑÑÐ° Ð¿ÑÐ¾Ð²ÐµÑÑÐµÑÑÑ ÑÑÑÐ¾Ð³Ð¾ Ð¿Ð¾ ÑÐµÐ°Ð»ÑÐ½ÑÐ¼ Ð¿Ð¸ÐºÑÐµÐ»ÑÐ¼ ÑÐ¸Ð³ÑÑÑ (Ð¿ÑÑÑÑÐµ Ð²ÑÑÐµÐ·Ñ Ð±ÑÐºÐ²Ñ Ð/Ð Ð¸Ð³Ð½Ð¾ÑÐ¸ÑÑÑÑÑÑ)
  getBuildingAtWorldPx(pxX, pxY) {
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      const b = this.buildings[i];
      const rects = b.rects || this.getShapeRects(b, b.pxX, b.pxY);
      for (const r of rects) {
        if (pxX >= r.x && pxX < r.x + r.w && pxY >= r.y && pxY < r.y + r.h) {
          return b;
        }
      }
    }
    return null;
  }

  // ÐÐ»ÐµÑÐºÐ¸ ÑÐµÑÐºÐ¸ ÐºÐ°ÑÑÑ, ÐºÐ¾ÑÐ¾ÑÑÐµ ÑÐµÐ°Ð»ÑÐ½Ð¾ Ð·Ð°Ð´ÐµÐ²Ð°ÑÑ Ð±Ð»Ð¾ÐºÐ¸ ÑÐ¸Ð³ÑÑÑ
  getFootprintCellsFromRects(rects) {
    const ts = this.tileSize;
    const seen = new Set();
    const cells = [];
    for (const r of rects) {
      const minTX = Math.floor(r.x / ts);
      const maxTX = Math.floor((r.x + r.w - 0.0001) / ts);
      const minTY = Math.floor(r.y / ts);
      const maxTY = Math.floor((r.y + r.h - 0.0001) / ts);
      for (let ty = minTY; ty <= maxTY; ty++) {
        for (let tx = minTX; tx <= maxTX; tx++) {
          const key = `${tx},${ty}`;
          if (!seen.has(key)) {
            seen.add(key);
            cells.push({ x: tx, y: ty });
          }
        }
      }
    }
    return cells;
  }

  getFootprintCells(def, pxX, pxY, overridePxW = null, overridePxH = null) {
    const rects = this.getShapeRects(def, pxX, pxY, overridePxW, overridePxH);
    const cells = this.getFootprintCellsFromRects(rects);
    const pxW = overridePxW ?? def.width * this.tileSize;
    const pxH = overridePxH ?? def.height * this.tileSize;
    const minTX = Math.floor(pxX / this.tileSize);
    const minTY = Math.floor(pxY / this.tileSize);
    return { cells, rects, pxW, pxH, minTX, minTY };
  }

  canPlaceAtWorldPx(rawDef, pxX, pxY, { ignoreLock = false, overridePxW = null, overridePxH = null } = {}) {
    const def = normalizeDef(rawDef);
    if (!def) return { ok: false, reason: 'ÐÐµ Ð²ÑÐ±ÑÐ°Ð½Ð¾ Ð·Ð´Ð°Ð½Ð¸Ðµ' };

    const { cells, rects, pxW, pxH } = this.getFootprintCells(def, pxX, pxY, overridePxW, overridePxH);

    // 1. ÐÑÐ¾Ð²ÐµÑÑÐµÐ¼ Ð³ÑÐ°Ð½Ð¸ÑÑ ÐºÐ°ÑÑÑ ÑÐ¾Ð»ÑÐºÐ¾ Ð¿Ð¾ ÑÐµÐ°Ð»ÑÐ½ÑÐ¼ Ð¿ÑÑÐ¼Ð¾ÑÐ³Ð¾Ð»ÑÐ½Ð¸ÐºÐ°Ð¼ ÑÐ¸Ð³ÑÑÑ
    for (const r of rects) {
      if (r.x < 0 || r.y < 0 || r.x + r.w > this.worldWidthPx || r.y + r.h > this.worldHeightPx) {
        return { ok: false, reason: 'ÐÑÑÐ¾Ð´ Ð·Ð° Ð³ÑÐ°Ð½Ð¸ÑÑ ÐºÐ°ÑÑÑ' };
      }
    }

    // 2. ÐÑÐ¾Ð²ÐµÑÑÐµÐ¼ Ð´Ð¾ÑÐ¾Ð³Ð¸ ÑÐ¾Ð»ÑÐºÐ¾ Ð¿Ð¾Ð´ ÑÐµÐ°Ð»ÑÐ½ÑÐ¼Ð¸ Ð±Ð»Ð¾ÐºÐ°Ð¼Ð¸ ÑÐ¸Ð³ÑÑÑ
    for (const c of cells) {
      if (c.x < 0 || c.y < 0 || c.x >= this.width || c.y >= this.height) {
        return { ok: false, reason: 'ÐÑÑÐ¾Ð´ Ð·Ð° Ð³ÑÐ°Ð½Ð¸ÑÑ ÑÐµÑÐºÐ¸' };
      }
      if (this.hasRoad(c.x, c.y)) {
        return { ok: false, reason: 'ÐÐ° ÐºÐ»ÐµÑÐºÐµ Ð´Ð¾ÑÐ¾Ð³Ð° â ÑÐ½Ð°ÑÐ°Ð»Ð° ÑÐ±ÐµÑÐ¸ ÐµÑ' };
      }
    }

    // 3. ÐÐ¾Ð¿Ð¸ÐºÑÐµÐ»ÑÐ½Ð°Ñ Ð¿ÑÐ¾Ð²ÐµÑÐºÐ° Ð¿ÐµÑÐµÑÐµÑÐµÐ½Ð¸Ñ ÐºÐ°Ð¶Ð´Ð¾Ð³Ð¾ ÑÐµÐ°Ð»ÑÐ½Ð¾Ð³Ð¾ Ð±Ð»Ð¾ÐºÐ° Ð½Ð¾Ð²Ð¾Ð³Ð¾ Ð·Ð´Ð°Ð½Ð¸Ñ
    // Ñ ÑÐµÐ°Ð»ÑÐ½ÑÐ¼Ð¸ Ð±Ð»Ð¾ÐºÐ°Ð¼Ð¸ ÑÐ¶Ðµ ÑÑÐ¾ÑÑÐ¸Ñ Ð·Ð´Ð°Ð½Ð¸Ð¹ (Ð²Ð¿ÑÐ¸ÑÑÐº ÑÐ°Ð·ÑÐµÑÐµÐ½Ð¾!)
    const eps = 0.01;
    for (const b of this.buildings) {
      const bRects = b.rects || this.getShapeRects(b, b.pxX, b.pxY);
      for (const r1 of rects) {
        for (const r2 of bRects) {
          const overlaps =
            r1.x + eps < r2.x + r2.w &&
            r1.x + r1.w - eps > r2.x &&
            r1.y + eps < r2.y + r2.h &&
            r1.y + r1.h - eps > r2.y;
          if (overlaps) {
            return { ok: false, reason: 'ÐÐ±Ð»Ð°ÑÑÑ Ð¿ÐµÑÐµÑÐµÐºÐ°ÐµÑÑÑ Ñ Ð´ÑÑÐ³Ð¸Ð¼ Ð¾Ð±ÑÐµÐºÑÐ¾Ð¼' };
          }
        }
      }
    }

    // 4. ÐÑÐ¾Ð²ÐµÑÐºÐ° Ð·Ð°ÐºÑÑÑÑÑ ÑÑÐ°ÑÑÐºÐ¾Ð² 32x32 ÑÐ¾Ð»ÑÐºÐ¾ Ð¿Ð¾ ÑÐµÐ°Ð»ÑÐ½Ð¾ Ð·Ð°Ð½ÑÑÑÐ¼ ÐºÐ»ÐµÑÐºÐ°Ð¼
    if (!ignoreLock) {
      for (const c of cells) {
        if (!this.isCellUnlocked(c.x, c.y)) {
          const plot = this.getPlotAt(c.x, c.y);
          return {
            ok: false,
            reason: `Ð£ÑÐ°ÑÑÐ¾Ðº 32Ã32 Ð·Ð°ÐºÑÑÑ (Ð²ÑÐºÑÐ¿: $${this.getNextPlotPrice().toLocaleString('ru-RU')})`,
            lockedPlot: plot
          };
        }
      }
    }

    // 5. ÐÑÐ¾Ð²ÐµÑÐºÐ° Ð¼ÐµÑÑÐ¾ÑÐ¾Ð¶Ð´ÐµÐ½Ð¸Ð¹ Ð¿Ð¾Ð´ ÑÐµÐ°Ð»ÑÐ½ÑÐ¼Ð¸ Ð±Ð»Ð¾ÐºÐ°Ð¼Ð¸ Ð´Ð¾Ð±ÑÑÑÐ¸ÐºÐ°
    if (def.extractor?.depositType) {
      const hasDeposit = cells.some(c => {
        const idx = c.y * this.width + c.x;
        return this.deposits[idx] === def.extractor.depositType;
      });
      if (!hasDeposit) {
        return { ok: false, reason: `ÐÑÐ¶Ð½Ð¾ Ð¼ÐµÑÑÐ¾ÑÐ¾Ð¶Ð´ÐµÐ½Ð¸Ðµ (${def.extractor.depositType})` };
      }
    }

    return { ok: true, def, cells, rects, pxW, pxH };
  }

  _rebuildGrid() {
    this.grid.fill(null);
    for (const inst of this.buildings) {
      for (const c of inst.cells) {
        if (c.x >= 0 && c.y >= 0 && c.x < this.width && c.y < this.height) {
          this.grid[c.y * this.width + c.x] = inst;
        }
      }
    }
  }

  placeBuildingAtWorldPx(rawDef, pxX, pxY, options = {}) {
    const check = this.canPlaceAtWorldPx(rawDef, pxX, pxY, options);
    if (!check.ok) return check;

    const { def, cells, rects, pxW, pxH } = check;
    const anchorTileX = Math.floor(pxX / this.tileSize);
    const anchorTileY = Math.floor(pxY / this.tileSize);
    const widthCells = Math.max(1, Math.round(pxW / this.tileSize));
    const heightCells = Math.max(1, Math.round(pxH / this.tileSize));

    const inst = {
      uid: this.nextUid++,
      defId: def.id,
      pxX,
      pxY,
      pxW,
      pxH,
      x: anchorTileX,
      y: anchorTileY,
      width: widthCells,
      height: heightCells,
      shapeCells: def.cells.map(c => ({ ...c })),
      rects,
      cells
    };

    for (const c of inst.cells) {
      this.grid[c.y * this.width + c.x] = inst;
    }

    this.buildings.push(inst);
    return { ok: true, building: inst };
  }

  placeAreaBuilding(rawDef, rect, options = {}) {
    return this.placeBuildingAtWorldPx(rawDef, rect.pxX, rect.pxY, {
      ...options,
      overridePxW: rect.pxW,
      overridePxH: rect.pxH
    });
  }

  placeBuilding(rawDef, tileX, tileY, options = {}) {
    return this.placeBuildingAtWorldPx(rawDef, tileX * this.tileSize, tileY * this.tileSize, options);
  }

  removeBuilding(uid) {
    const idx = this.buildings.findIndex(b => b.uid === uid);
    if (idx === -1) return null;
    const [inst] = this.buildings.splice(idx, 1);
    this._rebuildGrid();
    return inst;
  }

  screenToWorld(clientX, clientY, canvas) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const sx = (clientX - rect.left) * scaleX;
    const sy = (clientY - rect.top) * scaleY;

    const worldX = sx / this.camera.zoom + this.camera.x;
    const worldY = sy / this.camera.zoom + this.camera.y;
    const tileX = Math.floor(worldX / this.tileSize);
    const tileY = Math.floor(worldY / this.tileSize);

    return { worldX, worldY, tileX, tileY };
  }

  _computeDragAreaRect(def) {
    const ts = this.tileSize;
    const snapToGrid = def?.snapToGrid !== false;

    const x1 = Math.min(this.dragArea.startWorldX, this.dragArea.currWorldX);
    const y1 = Math.min(this.dragArea.startWorldY, this.dragArea.currWorldY);
    const x2 = Math.max(this.dragArea.startWorldX, this.dragArea.currWorldX);
    const y2 = Math.max(this.dragArea.startWorldY, this.dragArea.currWorldY);

    if (snapToGrid) {
      const minTX = Math.floor(x1 / ts);
      const minTY = Math.floor(y1 / ts);
      const maxTX = Math.max(minTX, Math.floor(x2 / ts));
      const maxTY = Math.max(minTY, Math.floor(y2 / ts));

      const maxW = Number(def?.maxWidth) || 32;
      const maxH = Number(def?.maxHeight) || 32;
      const wCells = Math.min(maxW, Math.max(1, maxTX - minTX + 1));
      const hCells = Math.min(maxH, Math.max(1, maxTY - minTY + 1));

      this.dragArea.pxX = minTX * ts;
      this.dragArea.pxY = minTY * ts;
      this.dragArea.pxW = wCells * ts;
      this.dragArea.pxH = hCells * ts;
      this.dragArea.widthCells = wCells;
      this.dragArea.heightCells = hCells;
    } else {
      const pxW = Math.max(ts, x2 - x1);
      const pxH = Math.max(ts, y2 - y1);
      this.dragArea.pxX = x1;
      this.dragArea.pxY = y1;
      this.dragArea.pxW = pxW;
      this.dragArea.pxH = pxH;
      this.dragArea.widthCells = Math.max(1, Math.round(pxW / ts));
      this.dragArea.heightCells = Math.max(1, Math.round(pxH / ts));
    }
  }

  attachCanvasControls(canvas, getToolMode) {
    if (!canvas) return;
    canvas.style.touchAction = 'none';

    if (canvas.__cityBuildHandlers) {
      const old = canvas.__cityBuildHandlers;
      canvas.removeEventListener('pointerdown', old.onDown);
      canvas.removeEventListener('pointermove', old.onMove);
      canvas.removeEventListener('pointerup', old.onUp);
      canvas.removeEventListener('pointercancel', old.onUp);
      canvas.removeEventListener('wheel', old.onWheel);
      canvas.__cityBuildHandlers = null;
    }

    const activeTapPointers = new Set();
    let gestureCancelled = false;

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

    const isDragAreaTool = (tool, def) => {
      if (!tool) return false;
      if (tool.type === 'drag_area' || tool.type === 'paint_rect' || tool.type === 'zone') return true;
      if (tool.type === 'build' && def && (def.resizable || def.dragArea || def.isArea)) return true;
      return false;
    };

    const updateGhostPreview = (clientX, clientY) => {
      const tool = typeof getToolMode === 'function' ? getToolMode() : { type: 'build', defId: null };
      if (tool.type !== 'build' || !tool.defId) {
        this.ghost.active = false;
        return;
      }
      const def = normalizeDef(tool.defId);
      if (!def || isDragAreaTool(tool, def)) {
        this.ghost.active = false;
        return;
      }
      const { worldX, worldY } = this.screenToWorld(clientX, clientY, canvas);
      this.ghost.active = true;
      this.ghost.defId = def.id;
      this.ghost.worldX = worldX - (def.width * this.tileSize) * 0.5;
      this.ghost.worldY = worldY - (def.height * this.tileSize) * 0.5;
    };

    const onDown = e => {
      if (canvas.__cityBuildOwner !== this) return;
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
        this.ghost.active = false;
        this.dragArea.active = false;
        gestureCancelled = true;
        return;
      }

      this.gesture.movedDistance = 0;
      this.gesture.wasTwoFingerGesture = false;
      gestureCancelled = false;

      const tool = typeof getToolMode === 'function' ? getToolMode() : { type: 'build', defId: null };
      const def = tool?.defId ? normalizeDef(tool.defId) : null;
      const { worldX, worldY } = this.screenToWorld(e.clientX, e.clientY, canvas);

      if (isDragAreaTool(tool, def)) {
        this.gesture.mode = 'drag_area';
        this.ghost.active = false;
        this.dragArea.active = true;
        this.dragArea.defId = def ? def.id : (tool.defId || null);
        this.dragArea.mode = tool.type;
        this.dragArea.startWorldX = worldX;
        this.dragArea.startWorldY = worldY;
        this.dragArea.currWorldX = worldX;
        this.dragArea.currWorldY = worldY;
        this._computeDragAreaRect(def);
        return;
      }

      if (tool.type === 'build' && def) {
        this.gesture.mode = 'drag_building';
        this.dragArea.active = false;
        updateGhostPreview(e.clientX, e.clientY);
        return;
      }

      this.gesture.mode = 'none';
      this.ghost.active = false;
      this.dragArea.active = false;
    };

    const onMove = e => {
      if (canvas.__cityBuildOwner !== this) return;
      if (!this.pointers.has(e.pointerId)) {
        if (this.pointers.size === 0) updateGhostPreview(e.clientX, e.clientY);
        return;
      }

      const prev = this.pointers.get(e.pointerId);
      const dxSingle = e.clientX - prev.x;
      const dySingle = e.clientY - prev.y;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size >= 2) {
        const info = getTwoPointersInfo();
        this.ghost.active = false;
        this.dragArea.active = false;
        this.gesture.mode = 'pan_zoom';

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
        gestureCancelled = true;
        return;
      }

      if (this.pointers.size === 1 && !this.gesture.wasTwoFingerGesture) {
        this.gesture.movedDistance += Math.hypot(dxSingle, dySingle);

        if (this.gesture.mode === 'drag_area' && this.dragArea.active) {
          const tool = typeof getToolMode === 'function' ? getToolMode() : { type: 'build', defId: null };
          const def = tool?.defId ? normalizeDef(tool.defId) : null;
          const { worldX, worldY } = this.screenToWorld(e.clientX, e.clientY, canvas);
          this.dragArea.currWorldX = worldX;
          this.dragArea.currWorldY = worldY;
          this._computeDragAreaRect(def);
          return;
        }

        if (this.gesture.mode === 'drag_building') {
          updateGhostPreview(e.clientX, e.clientY);
          return;
        }
      }
    };

    const onUp = e => {
      if (canvas.__cityBuildOwner !== this) return;
      if (!this.pointers.has(e.pointerId)) return;
      e.preventDefault?.();

      const wasTwoFinger = this.gesture.wasTwoFingerGesture;
      const moved = this.gesture.movedDistance;
      const currentMode = this.gesture.mode;
      const isPrimaryPointer = activeTapPointers.has(e.pointerId);

      this.pointers.delete(e.pointerId);
      activeTapPointers.delete(e.pointerId);

      if (this.pointers.size >= 2) {
        const info = getTwoPointersInfo();
        this.gesture.lastCenterX = info.cx;
        this.gesture.lastCenterY = info.cy;
        this.gesture.lastDist = info.dist;
        gestureCancelled = true;
        return;
      }

      if (this.pointers.size === 1) {
        this.gesture.mode = 'none';
        this.gesture.movedDistance = 999;
        this.ghost.active = false;
        this.dragArea.active = false;
        gestureCancelled = true;
        return;
      }

      this.gesture.mode = 'none';
      this.gesture.movedDistance = 0;
      this.gesture.wasTwoFingerGesture = false;

      if (!isPrimaryPointer || gestureCancelled || wasTwoFinger) {
        this.ghost.active = false;
        this.dragArea.active = false;
        gestureCancelled = false;
        return;
      }

      const now = performance.now();
      if (now - (canvas.__cityBuildLastTapTime || 0) < 120) {
        this.ghost.active = false;
        this.dragArea.active = false;
        return;
      }
      canvas.__cityBuildLastTapTime = now;
      this._lastTapTime = now;

      const { worldX, worldY, tileX, tileY } = this.screenToWorld(e.clientX, e.clientY, canvas);
      const clickedBuilding = this.getBuildingAtWorldPx(worldX, worldY);
      const plot = this.getPlotAt(tileX, tileY);
      const tool = typeof getToolMode === 'function' ? getToolMode() : { type: 'build', defId: null };

      if (currentMode === 'drag_area' && this.dragArea.active) {
        const def = this.dragArea.defId ? normalizeDef(this.dragArea.defId) : null;
        const rect = {
          pxX: this.dragArea.pxX,
          pxY: this.dragArea.pxY,
          pxW: this.dragArea.pxW,
          pxH: this.dragArea.pxH,
          widthCells: this.dragArea.widthCells,
          heightCells: this.dragArea.heightCells,
          tileX: Math.floor(this.dragArea.pxX / this.tileSize),
          tileY: Math.floor(this.dragArea.pxY / this.tileSize)
        };
        this.dragArea.active = false;

        if (this.onDragAreaPlace) {
          this.onDragAreaPlace(def, rect, tool);
        } else if (def && this.onPlaceBuilding) {
          const res = this.placeAreaBuilding(def, rect);
          if (!res.ok && res.lockedPlot && this.onSelectLockedPlot) {
            this.onSelectLockedPlot(res.lockedPlot, this.getNextPlotPrice());
          } else if (res.ok && this.onStateChange) {
            this.onStateChange();
          }
        }
        return;
      }

      if (currentMode === 'drag_building' && tool.type === 'build' && tool.defId) {
        const def = normalizeDef(tool.defId);
        const placeX = this.ghost.active
          ? this.ghost.worldX
          : worldX - (def.width * this.tileSize) * 0.5;
        const placeY = this.ghost.active
          ? this.ghost.worldY
          : worldY - (def.height * this.tileSize) * 0.5;
        this.ghost.active = false;

        if (def && this.onPlaceBuilding) {
          const check = this.canPlaceAtWorldPx(def, placeX, placeY);
          if (!check.ok && check.lockedPlot) {
            if (moved <= 14 && this.onSelectLockedPlot) {
              this.onSelectLockedPlot(check.lockedPlot, this.getNextPlotPrice());
            }
            return;
          }
          this.onPlaceBuilding(def, placeX, placeY, tileX, tileY, clickedBuilding);
        }
        return;
      }

      if (moved > 12) return;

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

      if (clickedBuilding && this.onSelectBuilding) {
        this.onSelectBuilding(clickedBuilding);
      }
    };

    const onWheel = e => {
      if (canvas.__cityBuildOwner !== this) return;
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

    canvas.__cityBuildOwner = this;
    canvas.__cityBuildHandlers = { onDown, onMove, onUp, onWheel };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
  }

  _drawBuildingRects(ctx, rects, fillColor, strokeColor, lineWidth = 0.8) {
    ctx.fillStyle = fillColor;
    for (const r of rects) {
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }

    if (!strokeColor) return;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    const eps = 0.05;

    // Ð Ð¸ÑÑÐµÐ¼ ÑÐ¾Ð»ÑÐºÐ¾ Ð²Ð½ÐµÑÐ½Ð¸Ðµ ÑÑÐ±ÑÐ° ÑÐ¸Ð³ÑÑÑ (ÑÑÐ¾Ð±Ñ Ð±ÑÐºÐ²Ð° Ð Ð¸Ð»Ð¸ Ð Ð¸Ð¼ÐµÐ»Ð° ÐµÐ´Ð¸Ð½ÑÐ¹ Ð°ÐºÐºÑÑÐ°ÑÐ½ÑÐ¹ ÐºÐ¾Ð½ÑÑÑ)
    ctx.beginPath();
    for (const r of rects) {
      const hasTop = rects.some(o => Math.abs(o.x - r.x) < eps && Math.abs((o.y + o.h) - r.y) < eps);
      const hasBottom = rects.some(o => Math.abs(o.x - r.x) < eps && Math.abs(o.y - (r.y + r.h)) < eps);
      const hasLeft = rects.some(o => Math.abs(o.y - r.y) < eps && Math.abs((o.x + o.w) - r.x) < eps);
      const hasRight = rects.some(o => Math.abs(o.y - r.y) < eps && Math.abs(o.x - (r.x + r.w)) < eps);

      if (!hasTop) {
        ctx.moveTo(r.x, r.y);
        ctx.lineTo(r.x + r.w, r.y);
      }
      if (!hasBottom) {
        ctx.moveTo(r.x, r.y + r.h);
        ctx.lineTo(r.x + r.w, r.y + r.h);
      }
      if (!hasLeft) {
        ctx.moveTo(r.x, r.y);
        ctx.lineTo(r.x, r.y + r.h);
      }
      if (!hasRight) {
        ctx.moveTo(r.x + r.w, r.y);
        ctx.lineTo(r.x + r.w, r.y + r.h);
      }
    }
    ctx.stroke();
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

    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        if (this.roads[y * this.width + x] !== 1) continue;
        ctx.fillStyle = '#475569';
        ctx.fillRect(x * ts, y * ts, ts, ts);
      }
    }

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
      const def = normalizeDef(inst.defId);
      if (!def) continue;

      const pxX = inst.pxX ?? inst.x * ts;
      const pxY = inst.pxY ?? inst.y * ts;
      const pxW = inst.pxW ?? def.width * ts;
      const pxH = inst.pxH ?? def.height * ts;

      if (
        pxX + pxW < minX * ts ||
        pxX > maxX * ts ||
        pxY + pxH < minY * ts ||
        pxY > maxY * ts
      ) {
        continue;
      }

      if (def.isTree) {
        const cx = pxX + pxW * 0.5;
        const cy = pxY + pxH * 0.5;
        ctx.fillStyle = def.color || '#22c55e';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.min(pxW, pxH) * 0.38, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#14532d';
        ctx.lineWidth = 0.7;
        ctx.stroke();
        continue;
      }

      const rects = inst.rects || this.getShapeRects(inst, pxX, pxY);
      const st = utilitySystem?.getOrCreateBuildingState?.(inst.uid, def);

      let strokeColor = '#ffffff';
      let lineWidth = 0.8;
      if (st?.status === 'half') {
        strokeColor = '#fbbf24';
        lineWidth = 1.5;
      } else if (st?.status === 'closed') {
        strokeColor = '#ef4444';
        lineWidth = 1.5;
      }

      this._drawBuildingRects(ctx, rects, def.color || '#7c8aa6', strokeColor, lineWidth);
    }

    // ÐÑÐµÐ´Ð¿ÑÐ¾ÑÐ¼Ð¾ÑÑ Ð¾Ð´Ð¸Ð½Ð¾ÑÐ½Ð¾Ð³Ð¾ Ð·Ð´Ð°Ð½Ð¸Ñ (Ð²ÐºÐ»ÑÑÐ°Ñ ÑÐ»Ð¾Ð¶Ð½ÑÐµ ÑÐ¾ÑÐ¼Ñ Ð / Ð / Ð)
    if (this.ghost.active && this.ghost.defId) {
      const gDef = normalizeDef(this.ghost.defId);
      if (gDef) {
        const ghostRects = this.getShapeRects(gDef, this.ghost.worldX, this.ghost.worldY);
        const check = this.canPlaceAtWorldPx(gDef, this.ghost.worldX, this.ghost.worldY);
        ctx.save();
        ctx.globalAlpha = 0.65;
        this._drawBuildingRects(
          ctx,
          ghostRects,
          check.ok ? '#38bdf8' : '#ef4444',
          check.ok ? '#e0f2fe' : '#fecaca',
          1
        );
        ctx.restore();
      }
    }

    // ÐÑÐµÐ´Ð¿ÑÐ¾ÑÐ¼Ð¾ÑÑ ÑÐ°ÑÑÑÐ³Ð¸Ð²Ð°ÐµÐ¼Ð¾Ð¹ Ð¾Ð±Ð»Ð°ÑÑÐ¸ (Ð¿Ð°ÑÐºÐ¸, Ð¿Ð°ÑÐºÐ¾Ð²ÐºÐ¸, Ð·Ð¾Ð½Ñ Ð²ÑÐ´ÐµÐ»ÐµÐ½Ð¸Ñ)
    if (this.dragArea.active) {
      const dDef = this.dragArea.defId ? normalizeDef(this.dragArea.defId) : null;
      const check = dDef
        ? this.canPlaceAtWorldPx(dDef, this.dragArea.pxX, this.dragArea.pxY, {
            overridePxW: this.dragArea.pxW,
            overridePxH: this.dragArea.pxH
          })
        : { ok: true };

      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = check.ok ? '#34d399' : '#ef4444';
      ctx.fillRect(this.dragArea.pxX, this.dragArea.pxY, this.dragArea.pxW, this.dragArea.pxH);
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = check.ok ? '#a7f3d0' : '#fecaca';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(this.dragArea.pxX, this.dragArea.pxY, this.dragArea.pxW, this.dragArea.pxH);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 6px sans-serif';
      ctx.fillText(
        `${this.dragArea.widthCells}Ã${this.dragArea.heightCells}`,
        this.dragArea.pxX + 2,
        this.dragArea.pxY + 7
      );
      ctx.restore();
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
      roads: Array.from(this.roads),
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
    if (Array.isArray(data.roads) && data.roads.length === this.width * this.height) {
      this.roads = Uint8Array.from(data.roads);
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
      const def = normalizeDef(b.defId);
      if (!def) continue;
      const pxX = b.pxX ?? (b.x || 0) * this.tileSize;
      const pxY = b.pxY ?? (b.y || 0) * this.tileSize;
      const overridePxW = b.pxW ?? null;
      const overridePxH = b.pxH ?? null;
      const shapeSource = Array.isArray(b.shapeCells) && b.shapeCells.length > 0
        ? { ...def, cells: b.shapeCells }
        : def;
      const { cells, rects, pxW, pxH } = this.getFootprintCells(shapeSource, pxX, pxY, overridePxW, overridePxH);
      const inst = {
        uid: b.uid,
        defId: def.id,
        pxX,
        pxY,
        pxW,
        pxH,
        x: b.x ?? Math.floor(pxX / this.tileSize),
        y: b.y ?? Math.floor(pxY / this.tileSize),
        width: b.width ?? Math.max(1, Math.round(pxW / this.tileSize)),
        height: b.height ?? Math.max(1, Math.round(pxH / this.tileSize)),
        shapeCells: shapeSource.cells.map(c => ({ ...c })),
        rects,
        cells
      };
      this.buildings.push(inst);
    }
    this._rebuildGrid();
  }
}
