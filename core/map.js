import { GameRegistry, TILE_SIZE_PX, rotateCells90, rotateRects90 } from './registry.js';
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

  const rotation = ((Number(def.rotation) || 0) % 4 + 4) % 4;
  let cells;
  if (Array.isArray(def.cells) && def.cells.length > 0) {
    const rot = rotateCells90(def.cells, rotation);
    cells = rot.cells;
    widthCells = rot.width;
    heightCells = rot.height;
  } else {
    const baseCells = [];
    for (let y = 0; y < heightCells; y++) {
      for (let x = 0; x < widthCells; x++) {
        baseCells.push({ x, y });
      }
    }
    const rot = rotateCells90(baseCells, rotation);
    cells = rot.cells;
    widthCells = rot.width;
    heightCells = rot.height;
  }

  return {
    ...def,
    rotation,
    width: widthCells,
    height: heightCells,
    cells
  };
}

function getTreeCircle(pxX, pxY, pxW, pxH) {
  const cx = pxX + pxW * 0.5;
  const cy = pxY + pxH * 0.5;
  const r = Math.max(1, Math.min(pxW, pxH) * 0.36);
  return { cx, cy, r };
}

function circleIntersectsRect(cx, cy, r, rect, eps = 0.01) {
  const minX = rect.x + eps;
  const maxX = rect.x + rect.w - eps;
  const minY = rect.y + eps;
  const maxY = rect.y + rect.h - eps;
  if (maxX <= minX || maxY <= minY) return false;

  const closestX = Math.max(minX, Math.min(cx, maxX));
  const closestY = Math.max(minY, Math.min(cy, maxY));
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < r * r;
}

function circlesIntersect(c1, c2, eps = 0.01) {
  const dx = c1.cx - c2.cx;
  const dy = c1.cy - c2.cy;
  const minDist = Math.max(0, c1.r + c2.r - eps);
  return dx * dx + dy * dy < minDist * minDist;
}

function rectsIntersect(r1, r2, eps = 0.01) {
  return (
    r1.x + eps < r2.x + r2.w &&
    r1.x + r1.w - eps > r2.x &&
    r1.y + eps < r2.y + r2.h &&
    r1.y + r1.h - eps > r2.y
  );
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
      defId: null,
      rotation: 0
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

        for (let y = py; y < py + h; y++) {
          const rowOff = y * this.width;
          for (let x = px; x < px + w; x++) {
            this.cellPlotId[rowOff + x] = plotIndex;
          }
        }

        this.plots.push({
          id: plotIndex,
          x: px,
          y: py,
          w,
          h,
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

  getShapeRects(defOrInst, pxX, pxY, overridePxW = null, overridePxH = null) {
    const ts = this.tileSize;

    if (overridePxW !== null && overridePxH !== null) {
      return [{ x: pxX, y: pxY, w: overridePxW, h: overridePxH }];
    }
    if (defOrInst?.uid && typeof defOrInst.pxW === 'number' && typeof defOrInst.pxH === 'number' && defOrInst.isAreaInst) {
      return [{ x: pxX, y: pxY, w: defOrInst.pxW, h: defOrInst.pxH }];
    }

    const rawRects = Array.isArray(defOrInst?.shapeRects) && defOrInst.shapeRects.length > 0
      ? defOrInst.shapeRects
      : (Array.isArray(defOrInst?.rects) && defOrInst.rects.length > 0
          ? defOrInst.rects
          : null);

    if (rawRects) {
      return rawRects.map(r => ({
        x: pxX + (Number(r.pxX ?? r.x ?? 0) || 0),
        y: pxY + (Number(r.pxY ?? r.y ?? 0) || 0),
        w: Math.max(1, Number(r.pxW ?? r.w ?? ts) || ts),
        h: Math.max(1, Number(r.pxH ?? r.h ?? ts) || ts)
      }));
    }

    const shapeCells = Array.isArray(defOrInst?.shapeCells) && defOrInst.shapeCells.length > 0
      ? defOrInst.shapeCells
      : (Array.isArray(defOrInst?.cells) && defOrInst.cells.length > 0
          ? defOrInst.cells
          : null);

    if (!shapeCells) {
      const w = defOrInst?.pixelWidth ?? ((defOrInst?.width || 1) * ts);
      const h = defOrInst?.pixelHeight ?? ((defOrInst?.height || 1) * ts);
      return [{ x: pxX, y: pxY, w, h }];
    }

    return shapeCells.map(c => {
      if (typeof c.pxW === 'number' || typeof c.pxH === 'number') {
        return {
          x: pxX + (Number(c.pxX) || 0),
          y: pxY + (Number(c.pxY) || 0),
          w: Number(c.pxW) || ts,
          h: Number(c.pxH) || ts
        };
      }
      return {
        x: pxX + (Number(c.x) || 0) * ts,
        y: pxY + (Number(c.y) || 0) * ts,
        w: ts,
        h: ts
      };
    });
  }

  getBuildingAt(tileX, tileY) {
    if (tileX < 0 || tileY < 0 || tileX >= this.width || tileY >= this.height) return null;
    const cellInst = this.grid[tileY * this.width + tileX];
    if (cellInst) {
      const def = normalizeDef(cellInst.defId);
      const rects = cellInst.rects || this.getShapeRects(cellInst, cellInst.pxX, cellInst.pxY);
      const tileRect = { x: tileX * this.tileSize, y: tileY * this.tileSize, w: this.tileSize, h: this.tileSize };
      if (!def?.isTree && rects.some(r => rectsIntersect(r, tileRect, 0.001))) {
        return cellInst;
      }
    }
    return this.getBuildingAtWorldPx((tileX + 0.5) * this.tileSize, (tileY + 0.5) * this.tileSize);
  }

  getBuildingAtWorldPx(pxX, pxY) {
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      const b = this.buildings[i];
      const def = normalizeDef(b.defId);
      if (def?.isTree) {
        const pxW = b.pxW ?? (def.width || 1) * this.tileSize;
        const pxH = b.pxH ?? (def.height || 1) * this.tileSize;
        const circle = b.circle || getTreeCircle(b.pxX, b.pxY, pxW, pxH);
        const dx = pxX - circle.cx;
        const dy = pxY - circle.cy;
        if (dx * dx + dy * dy <= circle.r * circle.r) {
          return b;
        }
        continue;
      }

      const rects = b.rects || this.getShapeRects(b, b.pxX, b.pxY);
      for (const r of rects) {
        if (pxX >= r.x && pxX < r.x + r.w && pxY >= r.y && pxY < r.y + r.h) {
          return b;
        }
      }
    }
    return null;
  }

  getFootprintCellsFromRects(rects, isTree = false, circle = null) {
    const ts = this.tileSize;
    const seen = new Set();
    const cells = [];

    if (isTree && circle) {
      const minTX = Math.max(0, Math.floor((circle.cx - circle.r) / ts));
      const maxTX = Math.min(this.width - 1, Math.floor((circle.cx + circle.r - 0.0001) / ts));
      const minTY = Math.max(0, Math.floor((circle.cy - circle.r) / ts));
      const maxTY = Math.min(this.height - 1, Math.floor((circle.cy + circle.r - 0.0001) / ts));

      for (let ty = minTY; ty <= maxTY; ty++) {
        for (let tx = minTX; tx <= maxTX; tx++) {
          const tileRect = { x: tx * ts, y: ty * ts, w: ts, h: ts };
          if (circleIntersectsRect(circle.cx, circle.cy, circle.r, tileRect, 0)) {
            const key = `${tx},${ty}`;
            if (!seen.has(key)) {
              seen.add(key);
              cells.push({ x: tx, y: ty });
            }
          }
        }
      }

      if (cells.length === 0) {
        const fallbackTX = Math.max(0, Math.min(this.width - 1, Math.floor(circle.cx / ts)));
        const fallbackTY = Math.max(0, Math.min(this.height - 1, Math.floor(circle.cy / ts)));
        cells.push({ x: fallbackTX, y: fallbackTY });
      }
      return cells;
    }

    for (const r of rects) {
      const minTX = Math.floor(r.x / ts);
      const maxTX = Math.floor((r.x + r.w - 0.0001) / ts);
      const minTY = Math.floor(r.y / ts);
      const maxTY = Math.floor((r.y + r.h - 0.0001) / ts);
      for (let ty = minTY; ty <= maxTY; ty++) {
        for (let tx = minTX; tx <= maxTX; tx++) {
          const tileRect = { x: tx * ts, y: ty * ts, w: ts, h: ts };
          if (!rectsIntersect(r, tileRect, 0.001)) continue;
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

  getOrientedDef(rawDef, rotation = 0) {
    const base = normalizeDef(rawDef);
    if (!base) return null;
    const rotStep = ((Number(rotation) || 0) % 4 + 4) % 4;
    if (base.rotatable === false || rotStep === 0) {
      return { ...base, rotation: 0 };
    }
    if (Array.isArray(base.shapeRects) && base.shapeRects.length > 0) {
      const rotR = rotateRects90(base.shapeRects, rotStep, this.tileSize);
      const rotC = rotateCells90(base.cells, rotStep);
      return {
        ...base,
        rotation: rotStep,
        width: rotR.width,
        height: rotR.height,
        pixelWidth: rotR.pixelWidth,
        pixelHeight: rotR.pixelHeight,
        shapeRects: rotR.rects.map(r => ({ ...r })),
        cells: rotC.cells,
        shapeCells: rotC.cells.map(c => ({ ...c }))
      };
    }
    const rot = rotateCells90(base.cells, rotStep);
    return {
      ...base,
      rotation: rotStep,
      width: rot.width,
      height: rot.height,
      pixelWidth: rot.width * this.tileSize,
      pixelHeight: rot.height * this.tileSize,
      cells: rot.cells,
      shapeCells: rot.cells.map(c => ({ ...c }))
    };
  }

  rotateGhost(delta = 1) {
    const current = Number(this.ghost.rotation) || 0;
    this.ghost.rotation = ((current + (Number(delta) || 1)) % 4 + 4) % 4;
    return this.ghost.rotation;
  }

  getFootprintCells(def, pxX, pxY, overridePxW = null, overridePxH = null) {
    const rects = this.getShapeRects(def, pxX, pxY, overridePxW, overridePxH);
    const pxW = overridePxW ?? (def.pixelWidth ?? def.width * this.tileSize);
    const pxH = overridePxH ?? (def.pixelHeight ?? def.height * this.tileSize);
    const circle = def?.isTree ? getTreeCircle(pxX, pxY, pxW, pxH) : null;
    const cells = this.getFootprintCellsFromRects(rects, Boolean(def?.isTree), circle);
    const minTX = Math.floor(pxX / this.tileSize);
    const minTY = Math.floor(pxY / this.tileSize);
    return { cells, rects, circle, pxW, pxH, minTX, minTY };
  }

  canPlaceAtWorldPx(rawDef, pxX, pxY, { ignoreLock = false, overridePxW = null, overridePxH = null, rotation = 0 } = {}) {
    const def = this.getOrientedDef(rawDef, rotation);
    if (!def) return { ok: false, reason: 'ÐÐµ Ð²ÑÐ±ÑÐ°Ð½Ð¾ Ð·Ð´Ð°Ð½Ð¸Ðµ' };

    const { cells, rects, circle, pxW, pxH } = this.getFootprintCells(def, pxX, pxY, overridePxW, overridePxH);

    if (def.isTree && circle) {
      if (
        circle.cx - circle.r < 0 ||
        circle.cy - circle.r < 0 ||
        circle.cx + circle.r > this.worldWidthPx ||
        circle.cy + circle.r > this.worldHeightPx
      ) {
        return { ok: false, reason: 'ÐÑÑÐ¾Ð´ Ð·Ð° Ð³ÑÐ°Ð½Ð¸ÑÑ ÐºÐ°ÑÑÑ' };
      }
    } else {
      for (const r of rects) {
        if (r.x < 0 || r.y < 0 || r.x + r.w > this.worldWidthPx || r.y + r.h > this.worldHeightPx) {
          return { ok: false, reason: 'ÐÑÑÐ¾Ð´ Ð·Ð° Ð³ÑÐ°Ð½Ð¸ÑÑ ÐºÐ°ÑÑÑ' };
        }
      }
    }

    for (const c of cells) {
      if (c.x < 0 || c.y < 0 || c.x >= this.width || c.y >= this.height) {
        return { ok: false, reason: 'ÐÑÑÐ¾Ð´ Ð·Ð° Ð³ÑÐ°Ð½Ð¸ÑÑ ÑÐµÑÐºÐ¸' };
      }
      if (this.hasRoad(c.x, c.y)) {
        return { ok: false, reason: 'ÐÐ° ÐºÐ»ÐµÑÐºÐµ Ð´Ð¾ÑÐ¾Ð³Ð° â ÑÐ½Ð°ÑÐ°Ð»Ð° ÑÐ±ÐµÑÐ¸ ÐµÑ' };
      }
    }

    // Ð¢ÑÐµÐ±ÑÐµÐ¼ Ð·Ð°Ð·Ð¾Ñ Ð¼Ð¸Ð½Ð¸Ð¼ÑÐ¼ Ð² 1 Ð¿Ð¸ÐºÑÐµÐ»Ñ Ð¼ÐµÐ¶Ð´Ñ Ð¾Ð±ÑÐµÐºÑÐ°Ð¼Ð¸, ÑÑÐ¾Ð±Ñ Ð·Ð´Ð°Ð½Ð¸Ñ Ð½Ðµ ÑÑÐ¾ÑÐ»Ð¸ Ð²Ð¿Ð»Ð¾ÑÐ½ÑÑ Ð´ÑÑÐ³ Ðº Ð´ÑÑÐ³Ñ
    const gapPx = 1;
    const inflateRect = (r, pad) => ({
      x: r.x - pad,
      y: r.y - pad,
      w: r.w + pad * 2,
      h: r.h + pad * 2
    });

    const padCheck = gapPx + 2;
    const qMinX = pxX - padCheck;
    const qMinY = pxY - padCheck;
    const qMaxX = pxX + pxW + padCheck;
    const qMaxY = pxY + pxH + padCheck;

    for (const b of this.buildings) {
      const bDef = normalizeDef(b.defId);
      const bPxX = b.pxX ?? (b.x || 0) * this.tileSize;
      const bPxY = b.pxY ?? (b.y || 0) * this.tileSize;
      const bPxW = b.pxW ?? ((bDef?.width || 1) * this.tileSize);
      const bPxH = b.pxH ?? ((bDef?.height || 1) * this.tileSize);

      if (bPxX + bPxW < qMinX || bPxX > qMaxX || bPxY + bPxH < qMinY || bPxY > qMaxY) {
        continue;
      }

      const bRects = b.rects || this.getShapeRects(b, bPxX, bPxY);

      if (def.isTree && circle) {
        if (bDef?.isTree) {
          const bCircle = b.circle || getTreeCircle(bPxX, bPxY, bPxW, bPxH);
          const dx = circle.cx - bCircle.cx;
          const dy = circle.cy - bCircle.cy;
          const minDist = circle.r + bCircle.r + gapPx;
          if (dx * dx + dy * dy < minDist * minDist) {
            return { ok: false, reason: 'ÐÑÐ¶ÐµÐ½ Ð¾ÑÑÑÑÐ¿ Ð¼Ð¸Ð½Ð¸Ð¼ÑÐ¼ 1 px Ð¾Ñ Ð´ÑÑÐ³Ð¾Ð³Ð¾ Ð´ÐµÑÐµÐ²Ð°' };
          }
        } else {
          for (const r2 of bRects) {
            if (circleIntersectsRect(circle.cx, circle.cy, circle.r + gapPx, r2, 0)) {
              return { ok: false, reason: 'ÐÑÐ¶ÐµÐ½ Ð¾ÑÑÑÑÐ¿ Ð¼Ð¸Ð½Ð¸Ð¼ÑÐ¼ 1 px Ð¾Ñ Ð¾Ð±ÑÐµÐºÑÐ°' };
            }
          }
        }
        continue;
      }

      if (bDef?.isTree) {
        const bCircle = b.circle || getTreeCircle(bPxX, bPxY, bPxW, bPxH);
        for (const r1 of rects) {
          const e1 = inflateRect(r1, gapPx);
          if (circleIntersectsRect(bCircle.cx, bCircle.cy, bCircle.r, e1, 0)) {
            return { ok: false, reason: 'ÐÑÐ¶ÐµÐ½ Ð¾ÑÑÑÑÐ¿ Ð¼Ð¸Ð½Ð¸Ð¼ÑÐ¼ 1 px Ð¾Ñ Ð´ÐµÑÐµÐ²Ð°' };
          }
        }
        continue;
      }

      for (const r1 of rects) {
        const e1 = inflateRect(r1, gapPx);
        for (const r2 of bRects) {
          if (rectsIntersect(e1, r2, 0)) {
            return { ok: false, reason: 'ÐÑÐ¶ÐµÐ½ Ð¾ÑÑÑÑÐ¿ Ð¼Ð¸Ð½Ð¸Ð¼ÑÐ¼ 1 px Ð¼ÐµÐ¶Ð´Ñ Ð·Ð´Ð°Ð½Ð¸ÑÐ¼Ð¸' };
          }
        }
      }
    }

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

    if (def.extractor?.depositType) {
      const hasDeposit = cells.some(c => {
        const idx = c.y * this.width + c.x;
        return this.deposits[idx] === def.extractor.depositType;
      });
      if (!hasDeposit) {
        return { ok: false, reason: `ÐÑÐ¶Ð½Ð¾ Ð¼ÐµÑÑÐ¾ÑÐ¾Ð¶Ð´ÐµÐ½Ð¸Ðµ (${def.extractor.depositType})` };
      }
    }

    return { ok: true, def, cells, rects, circle, pxW, pxH };
  }

  _rebuildGrid() {
    this.grid.fill(null);
    for (const inst of this.buildings) {
      const def = normalizeDef(inst.defId);
      if (def?.isTree) continue;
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

    const { def, cells, rects, circle, pxW, pxH } = check;
    const anchorTileX = Math.floor(pxX / this.tileSize);
    const anchorTileY = Math.floor(pxY / this.tileSize);
    const widthCells = Math.max(1, Math.round(pxW / this.tileSize));
    const heightCells = Math.max(1, Math.round(pxH / this.tileSize));

    const inst = {
      uid: this.nextUid++,
      defId: def.id,
      rotation: def.rotation || 0,
      isAreaInst: Boolean(options.overridePxW !== null && options.overridePxH !== null && options.overridePxW !== undefined && options.overridePxH !== undefined),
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
      circle: circle ? { ...circle } : null,
      cells
    };

    if (!def.isTree) {
      for (const c of inst.cells) {
        this.grid[c.y * this.width + c.x] = inst;
      }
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
    const snapToGrid = Boolean(def?.snapToGrid);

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
      const maxPxW = (Number(def?.maxWidth) || 64) * ts;
      const maxPxH = (Number(def?.maxHeight) || 64) * ts;
      const rawW = Math.round(x2 - x1);
      const rawH = Math.round(y2 - y1);
      const pxW = Math.min(maxPxW, Math.max(1, rawW));
      const pxH = Math.min(maxPxH, Math.max(1, rawH));

      this.dragArea.pxX = Math.round(x1);
      this.dragArea.pxY = Math.round(y1);
      this.dragArea.pxW = pxW;
      this.dragArea.pxH = pxH;
      this.dragArea.widthCells = Number((pxW / ts).toFixed(1));
      this.dragArea.heightCells = Number((pxH / ts).toFixed(1));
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
      const rot = tool.rotation ?? this.ghost.rotation ?? 0;
      const def = this.getOrientedDef(tool.defId, rot);
      if (!def || isDragAreaTool(tool, def)) {
        this.ghost.active = false;
        return;
      }
      const { worldX, worldY } = this.screenToWorld(clientX, clientY, canvas);
      this.ghost.active = true;
      this.ghost.defId = def.id;
      this.ghost.rotation = def.rotation || 0;
      const gW = def.pixelWidth ?? (def.width * this.tileSize);
      const gH = def.pixelHeight ?? (def.height * this.tileSize);
      this.ghost.worldX = Math.round(worldX - gW * 0.5);
      this.ghost.worldY = Math.round(worldY - gH * 0.5);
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
        const rot = tool.rotation ?? this.ghost.rotation ?? 0;
        const def = this.getOrientedDef(tool.defId, rot);
        const bW = def?.pixelWidth ?? ((def?.width || 1) * this.tileSize);
        const bH = def?.pixelHeight ?? ((def?.height || 1) * this.tileSize);
        const placeX = this.ghost.active
          ? this.ghost.worldX
          : worldX - bW * 0.5;
        const placeY = this.ghost.active
          ? this.ghost.worldY
          : worldY - bH * 0.5;
        this.ghost.active = false;

        if (def && this.onPlaceBuilding) {
          const check = this.canPlaceAtWorldPx(def, placeX, placeY, { rotation: def.rotation || 0 });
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

  _drawBuildingRects(ctx, rects, fillColor, strokeColor, lineWidth = 1) {
    if (!Array.isArray(rects) || rects.length === 0) return;

    const pxRects = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const r of rects) {
      const x1 = Math.round(r.x);
      const y1 = Math.round(r.y);
      const x2 = Math.round(r.x + r.w);
      const y2 = Math.round(r.y + r.h);
      const w = Math.max(1, x2 - x1);
      const h = Math.max(1, y2 - y1);
      pxRects.push({ x: x1, y: y1, w, h });
      if (x1 < minX) minX = x1;
      if (y1 < minY) minY = y1;
      if (x1 + w > maxX) maxX = x1 + w;
      if (y1 + h > maxY) maxY = y1 + h;
    }

    // Ð¡Ð¿Ð»Ð¾ÑÐ½Ð°Ñ Ð·Ð°Ð»Ð¸Ð²ÐºÐ° ÐºÐ°Ð¶Ð´Ð¾Ð³Ð¾ Ð¿ÑÑÐ¼Ð¾ÑÐ³Ð¾Ð»ÑÐ½Ð¸ÐºÐ° Ð±ÐµÐ· Ð¿Ð¾Ð»Ð¾Ñ Ð²Ð½ÑÑÑÐ¸
    ctx.fillStyle = fillColor;
    for (const r of pxRects) {
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }

    if (!strokeColor) return;

    // Ð¡ÑÑÐ¾Ð¸Ð¼ Ð¼Ð°ÑÐºÑ Ð·Ð°Ð½ÑÑÑÑ 1x1 Ð¿Ð¸ÐºÑÐµÐ»ÐµÐ¹ Ð¸ ÑÐ¾Ð±Ð¸ÑÐ°ÐµÐ¼ ÑÐ¾Ð»ÑÐºÐ¾ Ð²Ð½ÐµÑÐ½Ð¸Ð¹ ÐºÐ¾Ð½ÑÑÑ (Ð²ÐºÐ»ÑÑÐ°Ñ Ð²Ð½ÑÑÑÐµÐ½Ð½Ð¸Ðµ ÑÐ³Ð»Ñ Â«ÐÂ»)
    const gw = Math.max(1, maxX - minX);
    const gh = Math.max(1, maxY - minY);
    const mask = new Uint8Array(gw * gh);

    for (const r of pxRects) {
      for (let py = r.y; py < r.y + r.h; py++) {
        const rowOff = (py - minY) * gw;
        for (let px = r.x; px < r.x + r.w; px++) {
          mask[rowOff + (px - minX)] = 1;
        }
      }
    }

    const hasPx = (px, py) => {
      if (px < minX || py < minY || px >= maxX || py >= maxY) return false;
      return mask[(py - minY) * gw + (px - minX)] === 1;
    };

    const segments = [];
    for (let py = minY; py < maxY; py++) {
      for (let px = minX; px < maxX; px++) {
        if (!hasPx(px, py)) continue;
        if (!hasPx(px, py - 1)) segments.push([px, py, px + 1, py]);
        if (!hasPx(px, py + 1)) segments.push([px, py + 1, px + 1, py + 1]);
        if (!hasPx(px - 1, py)) segments.push([px, py, px, py + 1]);
        if (!hasPx(px + 1, py)) segments.push([px + 1, py, px + 1, py + 1]);
      }
    }

    const zoom = this.camera?.zoom || 1;
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1 / Math.max(0.25, zoom);
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of segments) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    ctx.restore();
  }

  render(ctx, canvas, utilitySystem) {
    if (!ctx || !canvas) return;

    ctx.imageSmoothingEnabled = false;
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

    if (this.camera.zoom >= 0.85) {
      const depositColorMap = new Map();
      for (const r of GameRegistry.getAllResources()) {
        if (r.depositType) depositColorMap.set(r.depositType, r.color || '#8b6f5c');
      }

      ctx.globalAlpha = 0.45;
      for (let y = minY; y < maxY; y++) {
        const rowOffset = y * this.width;
        for (let x = minX; x < maxX; x++) {
          const dep = this.deposits[rowOffset + x];
          if (!dep) continue;
          ctx.fillStyle = depositColorMap.get(dep) || '#8b6f5c';
          ctx.fillRect(x * ts + 1, y * ts + 1, ts - 2, ts - 2);
        }
      }
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = '#475569';
    for (let y = minY; y < maxY; y++) {
      const rowOffset = y * this.width;
      for (let x = minX; x < maxX; x++) {
        if (this.roads[rowOffset + x] === 1) {
          ctx.fillRect(x * ts, y * ts, ts, ts);
        }
      }
    }

    if (this.camera.zoom >= 1.25) {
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
        const circle = inst.circle || getTreeCircle(pxX, pxY, pxW, pxH);
        ctx.fillStyle = def.color || '#22c55e';
        ctx.beginPath();
        ctx.arc(circle.cx, circle.cy, circle.r, 0, Math.PI * 2);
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

    if (this.ghost.active && this.ghost.defId) {
      const gDef = this.getOrientedDef(this.ghost.defId, this.ghost.rotation || 0);
      if (gDef) {
        const check = this.canPlaceAtWorldPx(gDef, this.ghost.worldX, this.ghost.worldY, { rotation: gDef.rotation || 0 });
        ctx.save();
        ctx.globalAlpha = 0.65;
        if (gDef.isTree) {
          const gCircle = check.circle || getTreeCircle(
            this.ghost.worldX,
            this.ghost.worldY,
            gDef.width * ts,
            gDef.height * ts
          );
          ctx.fillStyle = check.ok ? '#38bdf8' : '#ef4444';
          ctx.beginPath();
          ctx.arc(gCircle.cx, gCircle.cy, gCircle.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = check.ok ? '#e0f2fe' : '#fecaca';
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          const ghostRects = this.getShapeRects(gDef, this.ghost.worldX, this.ghost.worldY);
          this._drawBuildingRects(
            ctx,
            ghostRects,
            check.ok ? '#38bdf8' : '#ef4444',
            check.ok ? '#e0f2fe' : '#fecaca',
            1
          );
        }
        ctx.restore();
      }
    }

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

        if (this.camera.zoom >= 0.85) {
          ctx.fillStyle = '#fca5a5';
          ctx.font = 'bold 6px sans-serif';
          ctx.fillText(`$${Math.round(nextPrice / 1000)}k`, plot.x * ts + 2, plot.y * ts + 7);
        }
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
      const def = this.getOrientedDef(b.defId, b.rotation || 0);
      if (!def) continue;
      const pxX = b.pxX ?? (b.x || 0) * this.tileSize;
      const pxY = b.pxY ?? (b.y || 0) * this.tileSize;
      const overridePxW = b.pxW ?? null;
      const overridePxH = b.pxH ?? null;
      const shapeSource = Array.isArray(b.shapeCells) && b.shapeCells.length > 0
        ? { ...def, cells: b.shapeCells }
        : def;
      const { cells, rects, circle, pxW, pxH } = this.getFootprintCells(shapeSource, pxX, pxY, overridePxW, overridePxH);
      const inst = {
        uid: b.uid,
        defId: def.id,
        rotation: b.rotation || def.rotation || 0,
        isAreaInst: Boolean(b.isAreaInst),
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
        circle: circle ? { ...circle } : null,
        cells
      };
      this.buildings.push(inst);
    }
    this._rebuildGrid();
  }
}
