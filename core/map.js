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

  const cells = Array.isArray(def.cells) && def.cells.length > 0
    ? def.cells.map(c => ({ x: Number(c.x) || 0, y: Number(c.y) || 0 }))
    : (() => {
        const arr = [];
        for (let y = 0; y < heightCells; y++) {
          for (let x = 0; x < widthCells; x++) {
            arr.push({ x, y });
          }
        }
        return arr;
      })();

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

  getBuildingAt(tileX, tileY) {
    if (tileX < 0 || tileY < 0 || tileX >= this.width || tileY >= this.height) return null;
    return this.grid[tileY * this.width + tileX] || null;
  }

  getBuildingAtWorldPx(pxX, pxY) {
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      const b = this.buildings[i];
      if (pxX >= b.pxX && pxX < b.pxX + b.pxW && pxY >= b.pxY && pxY < b.pxY + b.pxH) {
        return b;
      }
    }
    const tx = Math.floor(pxX / this.tileSize);
    const ty = Math.floor(pxY / this.tileSize);
    return this.getBuildingAt(tx, ty);
  }

  getFootprintCells(def, pxX, pxY) {
    const pxW = def.width * this.tileSize;
    const pxH = def.height * this.tileSize;
    const minTX = Math.floor(pxX / this.tileSize);
    const maxTX = Math.floor((pxX + pxW - 0.0001) / this.tileSize);
    const minTY = Math.floor(pxY / this.tileSize);
    const maxTY = Math.floor((pxY + pxH - 0.0001) / this.tileSize);

    const cells = [];
    for (let ty = minTY; ty <= maxTY; ty++) {
      for (let tx = minTX; tx <= maxTX; tx++) {
        cells.push({ x: tx, y: ty });
      }
    }
    return { cells, pxW, pxH, minTX, minTY };
  }

  canPlaceAtWorldPx(rawDef, pxX, pxY, { ignoreLock = false } = {}) {
    const def = normalizeDef(rawDef);
    if (!def) return { ok: false, reason: 'ÐÐµ Ð²ÑÐ±ÑÐ°Ð½Ð¾ Ð·Ð´Ð°Ð½Ð¸Ðµ' };

    const { cells, pxW, pxH } = this.getFootprintCells(def, pxX, pxY);
    if (pxX < 0 || pxY < 0 || pxX + pxW > this.worldWidthPx || pxY + pxH > this.worldHeightPx) {
      return { ok: false, reason: 'ÐÑÑÐ¾Ð´ Ð·Ð° Ð³ÑÐ°Ð½Ð¸ÑÑ ÐºÐ°ÑÑÑ' };
    }

    // 1. Ð¡Ð½Ð°ÑÐ°Ð»Ð° Ð¿ÑÐ¾Ð²ÐµÑÑÐµÐ¼ Ð´Ð¾ÑÐ¾Ð³Ð¸, Ð·Ð°Ð½ÑÑÑÐµ ÐºÐ»ÐµÑÐºÐ¸ Ð¸ Ð¿ÐµÑÐµÑÐµÑÐµÐ½Ð¸Ñ Ñ Ð¿Ð¾ÑÑÑÐ¾Ð¹ÐºÐ°Ð¼Ð¸
    for (const c of cells) {
      if (c.x < 0 || c.y < 0 || c.x >= this.width || c.y >= this.height) {
        return { ok: false, reason: 'ÐÑÑÐ¾Ð´ Ð·Ð° Ð³ÑÐ°Ð½Ð¸ÑÑ ÑÐµÑÐºÐ¸' };
      }
      if (this.hasRoad(c.x, c.y)) {
        return { ok: false, reason: 'ÐÐ° ÐºÐ»ÐµÑÐºÐµ Ð´Ð¾ÑÐ¾Ð³Ð° â ÑÐ½Ð°ÑÐ°Ð»Ð° ÑÐ±ÐµÑÐ¸ ÐµÑ' };
      }
      if (this.grid[c.y * this.width + c.x]) {
        return { ok: false, reason: 'ÐÐ»ÐµÑÐºÐ° ÑÐµÑÐºÐ¸ ÑÐ¶Ðµ Ð·Ð°Ð½ÑÑÐ°' };
      }
    }

    const eps = 0.01;
    for (const b of this.buildings) {
      const overlaps =
        pxX + eps < b.pxX + b.pxW &&
        pxX + pxW - eps > b.pxX &&
        pxY + eps < b.pxY + b.pxH &&
        pxY + pxH - eps > b.pxY;
      if (overlaps) {
        return { ok: false, reason: 'ÐÐ±Ð»Ð°ÑÑÑ Ð¿ÐµÑÐµÑÐµÐºÐ°ÐµÑÑÑ Ñ Ð´ÑÑÐ³Ð¸Ð¼ Ð¾Ð±ÑÐµÐºÑÐ¾Ð¼' };
      }
    }

    // 2. Ð¢Ð¾Ð»ÑÐºÐ¾ ÐµÑÐ»Ð¸ Ð¼ÐµÑÑÐ¾ ÑÐ²Ð¾Ð±Ð¾Ð´Ð½Ð¾, Ð¿ÑÐ¾Ð²ÐµÑÑÐµÐ¼, Ð½Ðµ Ð·Ð°ÑÐ¾Ð´Ð¸Ñ Ð»Ð¸ Ð¿ÑÑÐ½Ð¾ Ð·Ð°ÑÑÑÐ¾Ð¹ÐºÐ¸ Ð½Ð° Ð·Ð°ÐºÑÑÑÑÐ¹ ÑÑÐ°ÑÑÐ¾Ðº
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

    return { ok: true, def, cells, pxW, pxH };
  }

  placeBuildingAtWorldPx(rawDef, pxX, pxY, options = {}) {
    const check = this.canPlaceAtWorldPx(rawDef, pxX, pxY, options);
    if (!check.ok) return check;

    const { def, cells, pxW, pxH } = check;
    const anchorTileX = Math.floor(pxX / this.tileSize);
    const anchorTileY = Math.floor(pxY / this.tileSize);

    const inst = {
      uid: this.nextUid++,
      defId: def.id,
      pxX,
      pxY,
      pxW,
      pxH,
      x: anchorTileX,
      y: anchorTileY,
      width: def.width,
      height: def.height,
      cells
    };

    for (const c of inst.cells) {
      this.grid[c.y * this.width + c.x] = inst;
    }

    this.buildings.push(inst);
    return { ok: true, building: inst };
  }

  placeBuilding(rawDef, tileX, tileY, options = {}) {
    return this.placeBuildingAtWorldPx(rawDef, tileX * this.tileSize, tileY * this.tileSize, options);
  }

  removeBuilding(uid) {
    const idx = this.buildings.findIndex(b => b.uid === uid);
    if (idx === -1) return null;
    const [inst] = this.buildings.splice(idx, 1);
    for (const c of inst.cells) {
      if (c.x >= 0 && c.y >= 0 && c.x < this.width && c.y < this.height) {
        if (this.grid[c.y * this.width + c.x]?.uid === uid) {
          this.grid[c.y * this.width + c.x] = null;
        }
      }
    }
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

    const updateGhostPreview = (clientX, clientY) => {
      const tool = typeof getToolMode === 'function' ? getToolMode() : { type: 'build', defId: null };
      if (tool.type !== 'build' || !tool.defId) {
        this.ghost.active = false;
        return;
      }
      const def = normalizeDef(tool.defId);
      if (!def) {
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
        tapHandledForCurrentGesture = true;
      } else {
        this.gesture.mode = 'none';
        this.gesture.movedDistance = 0;
        this.gesture.wasTwoFingerGesture = false;
        tapHandledForCurrentGesture = false;
        updateGhostPreview(e.clientX, e.clientY);
      }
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
        updateGhostPreview(e.clientX, e.clientY);
        if (this.gesture.movedDistance > 12) {
          tapHandledForCurrentGesture = true;
        }
      }
    };

    const onUp = e => {
      if (canvas.__cityBuildOwner !== this) return;
      if (!this.pointers.has(e.pointerId)) return;
      e.preventDefault?.();

      const wasTwoFinger = this.gesture.wasTwoFingerGesture;
      const moved = this.gesture.movedDistance;
      const canTriggerTap =
        activeTapPointers.has(e.pointerId) &&
        !tapHandledForCurrentGesture &&
        !wasTwoFinger &&
        moved <= 12;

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

      const now = performance.now();
      if (now - (canvas.__cityBuildLastTapTime || 0) < 160) {
        return;
      }
      canvas.__cityBuildLastTapTime = now;
      this._lastTapTime = now;
      tapHandledForCurrentGesture = true;

      const { worldX, worldY, tileX, tileY } = this.screenToWorld(e.clientX, e.clientY, canvas);
      const clickedBuilding = this.getBuildingAtWorldPx(worldX, worldY);
      const plot = this.getPlotAt(tileX, tileY);
      const tool = typeof getToolMode === 'function' ? getToolMode() : { type: 'build', defId: null };

      if (tool.type === 'remove') {
        if (clickedBuilding && this.onRemoveBuilding) {
          this.onRemoveBuilding(clickedBuilding, tileX, tileY);
        }
        return;
      }

      if (tool.type === 'build' && tool.defId) {
        const def = normalizeDef(tool.defId);
        if (def && this.onPlaceBuilding) {
          const placeX = worldX - (def.width * this.tileSize) * 0.5;
          const placeY = worldY - (def.height * this.tileSize) * 0.5;
          const check = this.canPlaceAtWorldPx(def, placeX, placeY);

          // ÐÑÐ»Ð¸ Ð¼ÐµÑÑÐ¾ Ð·Ð°Ð½ÑÑÐ¾ Ð·Ð´Ð°Ð½Ð¸ÐµÐ¼ Ð¸Ð»Ð¸ Ð´Ð¾ÑÐ¾Ð³Ð¾Ð¹ â Ð½Ðµ Ð¿ÑÐµÐ´Ð»Ð°Ð³Ð°ÐµÐ¼ Ð¿Ð¾ÐºÑÐ¿Ð°ÑÑ ÑÑÐ°ÑÑÐ¾Ðº,
          // Ð° Ð¿ÐµÑÐµÐ´Ð°ÑÐ¼ Ð² onPlaceBuilding, ÑÑÐ¾Ð±Ñ ÑÑÐ°Ð±Ð¾ÑÐ°Ð»Ð° Ð¿ÑÐ¾Ð²ÐµÑÐºÐ° Ð·Ð°Ð½ÑÑÐ¾ÑÑÐ¸
          if (!check.ok && check.lockedPlot) {
            if (this.onSelectLockedPlot) {
              this.onSelectLockedPlot(check.lockedPlot, this.getNextPlotPrice());
              return;
            }
          }

          this.onPlaceBuilding(def, placeX, placeY, tileX, tileY, clickedBuilding);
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

      const st = utilitySystem?.getOrCreateBuildingState?.(inst.uid, def);
      ctx.fillStyle = def.color || '#7c8aa6';
      ctx.fillRect(pxX, pxY, pxW, pxH);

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
      ctx.strokeRect(pxX, pxY, pxW, pxH);
    }

    if (this.ghost.active && this.ghost.defId) {
      const gDef = normalizeDef(this.ghost.defId);
      if (gDef) {
        const gW = gDef.width * ts;
        const gH = gDef.height * ts;
        const check = this.canPlaceAtWorldPx(gDef, this.ghost.worldX, this.ghost.worldY);
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = check.ok ? '#38bdf8' : '#ef4444';
        ctx.fillRect(this.ghost.worldX, this.ghost.worldY, gW, gH);
        ctx.strokeStyle = check.ok ? '#e0f2fe' : '#fecaca';
        ctx.lineWidth = 1;
        ctx.strokeRect(this.ghost.worldX, this.ghost.worldY, gW, gH);
        ctx.restore();
      }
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
      const { cells, pxW, pxH } = this.getFootprintCells(def, pxX, pxY);
      const inst = {
        uid: b.uid,
        defId: def.id,
        pxX,
        pxY,
        pxW: b.pxW ?? pxW,
        pxH: b.pxH ?? pxH,
        x: b.x ?? Math.floor(pxX / this.tileSize),
        y: b.y ?? Math.floor(pxY / this.tileSize),
        width: def.width,
        height: def.height,
        cells: b.cells || cells
      };
      for (const c of inst.cells) {
        if (c.x >= 0 && c.y >= 0 && c.x < this.width && c.y < this.height) {
          this.grid[c.y * this.width + c.x] = inst;
        }
      }
      this.buildings.push(inst);
    }
  }
}
