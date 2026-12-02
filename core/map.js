import { GameRegistry, TILE_SIZE_PX } from './registry.js';
import { GameRenderer, getTreeCircle } from './render.js';

export { getTreeCircle };

export class GameMap {
  constructor(options = {}) {
    this.tileSize = options.tileSize || TILE_SIZE_PX;
    this.width = options.width || 120;
    this.height = options.height || 120;
    this.seed = options.seed ?? 1;

    this.deposits = new Array(this.width * this.height).fill(null);
    this.roads = new Uint8Array(this.width * this.height);
    this.buildings = [];
    this.plots = [];
    this.nextUid = 1;

    this.camera = {
      x: 0,
      y: 0,
      zoom: 1.5,
      minZoom: 0.35,
      maxZoom: 5.0
    };

    this.ghost = {
      active: false,
      defId: null,
      worldX: 0,
      worldY: 0,
      rotation: 0
    };

    this.dragArea = {
      active: false,
      defId: null,
      startTileX: 0,
      startTileY: 0,
      pxX: 0,
      pxY: 0,
      pxW: 0,
      pxH: 0,
      widthCells: 0,
      heightCells: 0
    };

    this._renderer = new GameRenderer({ tileSize: this.tileSize });
    this._nextPlotPrice = options.basePlotPrice || 25000;
    this._plotPriceStep = options.plotPriceStep || 15000;
    this._listeners = new Map();

    this.initDefaultPlots(options.plotCols || 4, options.plotRows || 4);
  }

  on(eventName, handler) {
    if (!this._listeners.has(eventName)) {
      this._listeners.set(eventName, new Set());
    }
    this._listeners.get(eventName).add(handler);
  }

  off(eventName, handler) {
    this._listeners.get(eventName)?.delete(handler);
  }

  emit(eventName, payload) {
    this._listeners.get(eventName)?.forEach((fn) => fn(payload));
  }

  initDefaultPlots(cols = 4, rows = 4) {
    this.plots = [];
    const plotW = Math.floor(this.width / cols);
    const plotH = Math.floor(this.height / rows);
    const centerCol = Math.floor(cols / 2);
    const centerRow = Math.floor(rows / 2);

    let id = 1;
    for (let py = 0; py < rows; py++) {
      for (let px = 0; px < cols; px++) {
        const isStarter =
          (px === centerCol || px === centerCol - 1) &&
          (py === centerRow || py === centerRow - 1);
        this.plots.push({
          id: id++,
          x: px * plotW,
          y: py * plotH,
          w: px === cols - 1 ? this.width - px * plotW : plotW,
          h: py === rows - 1 ? this.height - py * plotH : plotH,
          unlocked: Boolean(isStarter)
        });
      }
    }
  }

  getNextPlotPrice() {
    const unlockedCount = this.plots.filter((p) => p.unlocked).length;
    return this._nextPlotPrice + Math.max(0, unlockedCount - 4) * this._plotPriceStep;
  }

  buyPlot(plotId, economy = null) {
    const plot = this.plots.find((p) => p.id === plotId);
    if (!plot || plot.unlocked) return { ok: false, reason: 'already_unlocked' };

    const price = this.getNextPlotPrice();
    if (economy && typeof economy.spend === 'function') {
      if (!economy.spend(price, 'plot_unlock')) {
        return { ok: false, reason: 'no_funds', price };
      }
    }

    plot.unlocked = true;
    this.emit('plot:unlocked', { plot, price });
    return { ok: true, plot, price };
  }

  getPlotAtTile(tx, ty) {
    return (
      this.plots.find(
        (p) => tx >= p.x && tx < p.x + p.w && ty >= p.y && ty < p.y + p.h
      ) || null
    );
  }

  isRectUnlocked(pxX, pxY, pxW, pxH) {
    const ts = this.tileSize;
    const x0 = Math.max(0, Math.floor(pxX / ts));
    const y0 = Math.max(0, Math.floor(pxY / ts));
    const x1 = Math.min(this.width - 1, Math.floor((pxX + pxW - 0.001) / ts));
    const y1 = Math.min(this.height - 1, Math.floor((pxY + pxH - 0.001) / ts));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const plot = this.getPlotAtTile(x, y);
        if (!plot || !plot.unlocked) return false;
      }
    }
    return true;
  }

  getOrientedDef(defId, rotation = 0) {
    const base = GameRegistry.getBuilding(defId);
    if (!base) return null;
    const rot = ((rotation % 4) + 4) % 4;
    if (rot % 2 === 1) {
      return {
        ...base,
        rotation: rot,
        width: base.height,
        height: base.width
      };
    }
    return { ...base, rotation: rot };
  }

  getShapeRects(item, pxX, pxY, overridePxW = null, overridePxH = null) {
    const def = item?.defId ? this.getOrientedDef(item.defId, item.rotation || 0) : item;
    if (!def) return [];
    const w = overridePxW ?? (item?.pxW ?? def.width * this.tileSize);
    const h = overridePxH ?? (item?.pxH ?? def.height * this.tileSize);
    return [{ pxX, pxY, pxW: w, pxH: h }];
  }

  rectsOverlap(a, b) {
    return (
      a.pxX < b.pxX + b.pxW &&
      a.pxX + a.pxW > b.pxX &&
      a.pxY < b.pxY + b.pxH &&
      a.pxY + a.pxH > b.pxY
    );
  }

  circlesOverlap(a, b) {
    const dx = a.cx - b.cx;
    const dy = a.cy - b.cy;
    const rSum = a.r + b.r;
    return dx * dx + dy * dy < rSum * rSum;
  }

  circleRectOverlap(circle, rect) {
    const closestX = Math.max(rect.pxX, Math.min(circle.cx, rect.pxX + rect.pxW));
    const closestY = Math.max(rect.pxY, Math.min(circle.cy, rect.pxY + rect.pxH));
    const dx = circle.cx - closestX;
    const dy = circle.cy - closestY;
    return dx * dx + dy * dy < circle.r * circle.r;
  }

  canPlaceAtWorldPx(def, pxX, pxY, opts = {}) {
    if (!def) return { ok: false, reason: 'no_def' };

    const ts = this.tileSize;
    const pxW = opts.overridePxW ?? def.width * ts;
    const pxH = opts.overridePxH ?? def.height * ts;
    const worldMaxPx = this.width * ts;
    const worldMaxPy = this.height * ts;

    if (pxX < 0 || pxY < 0 || pxX + pxW > worldMaxPx || pxY + pxH > worldMaxPy) {
      return { ok: false, reason: 'out_of_bounds' };
    }

    if (!opts.ignorePlotLock && !this.isRectUnlocked(pxX, pxY, pxW, pxH)) {
      return { ok: false, reason: 'locked_plot' };
    }

    // Проверка пересечения с дорогами
    const x0 = Math.max(0, Math.floor(pxX / ts));
    const y0 = Math.max(0, Math.floor(pxY / ts));
    const x1 = Math.min(this.width - 1, Math.floor((pxX + pxW - 0.001) / ts));
    const y1 = Math.min(this.height - 1, Math.floor((pxY + pxH - 0.001) / ts));

    for (let y = y0; y <= y1; y++) {
      const row = y * this.width;
      for (let x = x0; x <= x1; x++) {
        if (this.roads[row + x] === 1) {
          return { ok: false, reason: 'road_collision' };
        }
      }
    }

    // Проверка месторождений для добывающих построек
    if (Array.isArray(def.requiresDeposit) && def.requiresDeposit.length > 0) {
      let hasDeposit = false;
      for (let y = y0; y <= y1 && !hasDeposit; y++) {
        const row = y * this.width;
        for (let x = x0; x <= x1; x++) {
          if (def.requiresDeposit.includes(this.deposits[row + x])) {
            hasDeposit = true;
            break;
          }
        }
      }
      if (!hasDeposit) {
        return { ok: false, reason: 'missing_deposit' };
      }
    }

    // Коллизии с существующими постройками и деревьями
    if (def.isTree) {
      const circle = getTreeCircle(pxX, pxY, pxW, pxH);
      for (const b of this.buildings) {
        if (opts.ignoreUid && b.uid === opts.ignoreUid) continue;
        const bDef = GameRegistry.getBuilding(b.defId);
        if (!bDef) continue;
        const bPxX = b.pxX ?? b.x * ts;
        const bPxY = b.pxY ?? b.y * ts;
        const bPxW = b.pxW ?? bDef.width * ts;
        const bPxH = b.pxH ?? bDef.height * ts;

        if (bDef.isTree) {
          const bCircle = b.circle || getTreeCircle(bPxX, bPxY, bPxW, bPxH);
          if (this.circlesOverlap(circle, bCircle)) {
            return { ok: false, reason: 'occupied' };
          }
        } else {
          const rects = b.rects || this.getShapeRects(b, bPxX, bPxY, bPxW, bPxH);
          if (rects.some((r) => this.circleRectOverlap(circle, r))) {
            return { ok: false, reason: 'occupied' };
          }
        }
      }
      return { ok: true, circle };
    }

    const candidateRects = this.getShapeRects(def, pxX, pxY, pxW, pxH);
    for (const b of this.buildings) {
      if (opts.ignoreUid && b.uid === opts.ignoreUid) continue;
      const bDef = GameRegistry.getBuilding(b.defId);
      if (!bDef) continue;
      const bPxX = b.pxX ?? b.x * ts;
      const bPxY = b.pxY ?? b.y * ts;
      const bPxW = b.pxW ?? bDef.width * ts;
      const bPxH = b.pxH ?? bDef.height * ts;

      if (bDef.isTree) {
        const bCircle = b.circle || getTreeCircle(bPxX, bPxY, bPxW, bPxH);
        if (candidateRects.some((r) => this.circleRectOverlap(bCircle, r))) {
          return { ok: false, reason: 'occupied' };
        }
      } else {
        const bRects = b.rects || this.getShapeRects(b, bPxX, bPxY, bPxW, bPxH);
        for (const aRect of candidateRects) {
          for (const bRect of bRects) {
            if (this.rectsOverlap(aRect, bRect)) {
              return { ok: false, reason: 'occupied' };
            }
          }
        }
      }
    }

    return { ok: true, rects: candidateRects };
  }

  placeBuilding(defId, pxX, pxY, opts = {}) {
    const rot = opts.rotation ?? this.ghost.rotation ?? 0;
    const def = this.getOrientedDef(defId, rot);
    if (!def) return { ok: false, reason: 'no_def' };

    const pxW = opts.overridePxW ?? def.width * this.tileSize;
    const pxH = opts.overridePxH ?? def.height * this.tileSize;
    const check = this.canPlaceAtWorldPx(def, pxX, pxY, {
      ...opts,
      rotation: rot,
      overridePxW: pxW,
      overridePxH: pxH
    });
    if (!check.ok) return check;

    const inst = {
      uid: this.nextUid++,
      defId: def.id,
      x: pxX / this.tileSize,
      y: pxY / this.tileSize,
      pxX,
      pxY,
      pxW,
      pxH,
      rotation: rot,
      rects: check.rects || this.getShapeRects(def, pxX, pxY, pxW, pxH),
      circle: check.circle || (def.isTree ? getTreeCircle(pxX, pxY, pxW, pxH) : null)
    };

    this.buildings.push(inst);
    this.emit('building:placed', inst);
    return { ok: true, building: inst };
  }

  removeBuildingAtWorldPx(pxX, pxY) {
    const ts = this.tileSize;
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      const b = this.buildings[i];
      const bDef = GameRegistry.getBuilding(b.defId);
      const bPxX = b.pxX ?? b.x * ts;
      const bPxY = b.pxY ?? b.y * ts;
      const bPxW = b.pxW ?? (bDef ? bDef.width * ts : ts);
      const bPxH = b.pxH ?? (bDef ? bDef.height * ts : ts);

      if (bDef?.isTree) {
        const c = b.circle || getTreeCircle(bPxX, bPxY, bPxW, bPxH);
        const dx = pxX - c.cx;
        const dy = pxY - c.cy;
        if (dx * dx + dy * dy <= c.r * c.r) {
          const [removed] = this.buildings.splice(i, 1);
          this.emit('building:removed', removed);
          return removed;
        }
      } else if (
        pxX >= bPxX &&
        pxX <= bPxX + bPxW &&
        pxY >= bPxY &&
        pxY <= bPxY + bPxH
      ) {
        const [removed] = this.buildings.splice(i, 1);
        this.emit('building:removed', removed);
        return removed;
      }
    }
    return null;
  }

  setRoad(tx, ty, value = 1) {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    const idx = ty * this.width + tx;
    this.roads[idx] = value ? 1 : 0;
    this.emit('road:changed', { x: tx, y: ty, value: this.roads[idx] });
    return true;
  }

  hasRoad(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
    return this.roads[ty * this.width + tx] === 1;
  }

  paintDeposit(tx, ty, depositType, radius = 1) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const x = tx + dx;
        const y = ty + dy;
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
        this.deposits[y * this.width + x] = depositType || null;
      }
    }
  }

  screenToWorld(clientX, clientY, canvas) {
    const rect = canvas.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * canvas.width;
    const sy = ((clientY - rect.top) / rect.height) * canvas.height;
    return {
      x: sx / this.camera.zoom + this.camera.x,
      y: sy / this.camera.zoom + this.camera.y,
      sx,
      sy
    };
  }

  centerOnTile(tx, ty, canvas) {
    const ts = this.tileSize;
    this.camera.x = tx * ts - (canvas.width / this.camera.zoom) * 0.5;
    this.camera.y = ty * ts - (canvas.height / this.camera.zoom) * 0.5;
  }

  zoomAt(factor, screenX, screenY, canvas) {
    const prevZoom = this.camera.zoom;
    const nextZoom = Math.max(
      this.camera.minZoom,
      Math.min(this.camera.maxZoom, prevZoom * factor)
    );
    if (nextZoom === prevZoom) return;

    const worldX = screenX / prevZoom + this.camera.x;
    const worldY = screenY / prevZoom + this.camera.y;

    this.camera.zoom = nextZoom;
    this.camera.x = worldX - screenX / nextZoom;
    this.camera.y = worldY - screenY / nextZoom;
    if (canvas) {
      this.clampCamera(canvas);
    }
  }

  clampCamera(canvas) {
    const worldPxW = this.width * this.tileSize;
    const worldPxH = this.height * this.tileSize;
    const viewW = canvas.width / this.camera.zoom;
    const viewH = canvas.height / this.camera.zoom;
    const pad = this.tileSize * 4;

    this.camera.x = Math.max(-pad, Math.min(worldPxW - viewW + pad, this.camera.x));
    this.camera.y = Math.max(-pad, Math.min(worldPxH - viewH + pad, this.camera.y));
  }

  render(ctx, canvas, utilitySystem) {
    if (!this._renderer) {
      this._renderer = new GameRenderer({ tileSize: this.tileSize });
    }
    this._renderer.render(ctx, canvas, this, utilitySystem);
  }
}
