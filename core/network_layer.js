import { GameRegistry } from './registry.js';

export const NETWORK_TYPES = ['water', 'electricity', 'sewage', 'internet'];

export class NetworkLayer {
  constructor(width, height, options = {}) {
    this.width = width;
    this.height = height;
    this.activeOverlay = 'none'; // 'none' | 'water' | 'electricity' | 'sewage' | 'internet'
    this.segmentCost = options.segmentCost ?? 15;

    // Для каждого типа сети храним сетку проложенных линий (1 — есть труба/провод/линия, 0 — нет)
    this.lines = {};
    for (const type of NETWORK_TYPES) {
      this.lines[type] = new Uint8Array(width * height);
    }

    // Кэш подключённых к источникам клеток и подключённых зданий по каждому типу сети
    this.poweredCells = {};
    this.connectedBuildings = {};
    for (const type of NETWORK_TYPES) {
      this.poweredCells[type] = new Uint8Array(width * height);
      this.connectedBuildings[type] = new Set();
    }
  }

  setOverlay(type) {
    if (type === 'none' || NETWORK_TYPES.includes(type)) {
      this.activeOverlay = type;
    }
  }

  hasLine(type, x, y) {
    if (!NETWORK_TYPES.includes(type)) return false;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return this.lines[type][y * this.width + x] === 1;
  }

  canPlaceLineAt(map, type, x, y) {
    if (!map || !NETWORK_TYPES.includes(type)) {
      return { ok: false, reason: 'Неверный тип сети' };
    }
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
      return { ok: false, reason: 'Выход за границы карты' };
    }
    if (map.isCellUnlocked && !map.isCellUnlocked(x, y)) {
      return { ok: false, reason: 'Участок 32×32 закрыт — сначала выкупи его' };
    }
    if (this.hasLine(type, x, y)) {
      return { ok: false, reason: 'Линия сети уже проложена на этой клетке' };
    }

    const occupant = map.getBuildingAt?.(x, y);
    if (occupant) {
      const def = GameRegistry.getBuilding(occupant.defId);
      if (def?.isTree) {
        return { ok: false, reason: 'На клетке дерево — сначала убери его' };
      }
      // Разрешаем прокладывать сеть прямо под постройки/источники/потребители, но не через чужой «глухой» объект
      return { ok: true, underBuilding: occupant };
    }

    return { ok: true };
  }

  placeLine(map, economy, type, x, y) {
    const check = this.canPlaceLineAt(map, type, x, y);
    if (!check.ok) return check;

    if (economy && economy.money < this.segmentCost) {
      return {
        ok: false,
        reason: `Не хватает денег на сеть (нужно $${this.segmentCost})`
      };
    }

    if (economy) {
      economy.money -= this.segmentCost;
    }

    this.lines[type][y * this.width + x] = 1;
    return { ok: true, cost: this.segmentCost };
  }

  removeLine(type, x, y) {
    if (!NETWORK_TYPES.includes(type)) return false;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    const idx = y * this.width + x;
    if (this.lines[type][idx] === 0) return false;
    this.lines[type][idx] = 0;
    return true;
  }

  // Протягиваем линию от одной клетки к другой (по шагам на сетке)
  paintLineBetween(map, economy, type, fromX, fromY, toX, toY) {
    let x = fromX;
    let y = fromY;
    let placedCount = 0;
    let totalCost = 0;
    let lastError = '';

    const tryStep = (nx, ny) => {
      const res = this.placeLine(map, economy, type, nx, ny);
      if (res.ok) {
        placedCount += 1;
        totalCost += res.cost || 0;
      } else if (res.reason !== 'Линия сети уже проложена на этой клетке') {
        lastError = res.reason;
      }
    };

    tryStep(x, y);

    while (x !== toX || y !== toY) {
      if (x !== toX) {
        x += x < toX ? 1 : -1;
      } else if (y !== toY) {
        y += y < toY ? 1 : -1;
      }
      tryStep(x, y);
    }

    return { ok: placedCount > 0, placedCount, totalCost, reason: lastError };
  }

  // Пересчитываем, какие клетки и постройки подключены к источникам сети (supply[type] > 0)
  recomputeConnectivity(map, utilitySystem) {
    for (const type of NETWORK_TYPES) {
      this.poweredCells[type].fill(0);
      this.connectedBuildings[type].clear();
    }

    if (!map) return;

    const getBuildingCells = inst => {
      const def = GameRegistry.getBuilding(inst.defId);
      if (!def) return [];
      const cells = inst.cells || def.cells || [];
      return cells.map(c => ({ x: inst.x + c.x, y: inst.y + c.y }));
    };

    for (const type of NETWORK_TYPES) {
      const queue = [];
      const visited = this.poweredCells[type];

      // 1. Источники сети (здания с supply[type] > 0, не закрытые по статусу)
      for (const inst of map.buildings) {
        const def = GameRegistry.getBuilding(inst.defId);
        if (!def || def.isTree) continue;
        const supplyVal = def.supply?.[type] || 0;
        if (supplyVal <= 0) continue;

        const st = utilitySystem?.getOrCreateBuildingState?.(inst.uid, def);
        if (st && st.status === 'closed') continue;

        this.connectedBuildings[type].add(inst.uid);
        for (const pt of getBuildingCells(inst)) {
          if (pt.x < 0 || pt.y < 0 || pt.x >= this.width || pt.y >= this.height) continue;
          const idx = pt.y * this.width + pt.x;
          if (!visited[idx]) {
            visited[idx] = 1;
            queue.push([pt.x, pt.y]);
          }
        }
      }

      // 2. Распространение по проложенным линиям и постройкам
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1]
      ];

      let head = 0;
      while (head < queue.length) {
        const [cx, cy] = queue[head++];

        for (const [dx, dy] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) continue;
          const nIdx = ny * this.width + nx;
          if (visited[nIdx]) continue;

          const hasLineHere = this.lines[type][nIdx] === 1;
          const bld = map.getBuildingAt?.(nx, ny);
          const bldDef = bld ? GameRegistry.getBuilding(bld.defId) : null;
          const isConductiveBuilding = Boolean(bld && bldDef && !bldDef.isTree);

          if (hasLineHere || isConductiveBuilding) {
            visited[nIdx] = 1;
            queue.push([nx, ny]);
            if (isConductiveBuilding) {
              this.connectedBuildings[type].add(bld.uid);
            }
          }
        }
      }
    }
  }

  isBuildingConnected(uid, type) {
    return Boolean(this.connectedBuildings[type]?.has(uid));
  }

  // Возвращает долю (0..1) выполненных сетевых подключений для здания
  getBuildingConnectionRatio(inst, def) {
    if (!def || def.isTree) return 1;
    const reqs = [];
    if (def.needs) {
      for (const [k, v] of Object.entries(def.needs)) {
        if (v > 0 && NETWORK_TYPES.includes(k)) reqs.push(k);
      }
    }
    if (def.perResidentNeeds) {
      for (const [k, v] of Object.entries(def.perResidentNeeds)) {
        if (v > 0 && NETWORK_TYPES.includes(k) && !reqs.includes(k)) reqs.push(k);
      }
    }
    if (reqs.length === 0) return 1;

    let met = 0;
    for (const type of reqs) {
      if (this.isBuildingConnected(inst.uid, type)) met += 1;
    }
    return met / reqs.length;
  }

  renderOverlay(ctx, map, canvas) {
    if (!ctx || !map || !canvas) return;
    const type = this.activeOverlay;
    if (!type || type === 'none') return;

    const palette = {
      water: { line: '#38bdf8', active: '#0284c7', dim: 'rgba(56, 189, 248, 0.35)' },
      electricity: { line: '#facc15', active: '#eab308', dim: 'rgba(250, 204, 21, 0.35)' },
      sewage: { line: '#a78bfa', active: '#7c3aed', dim: 'rgba(167, 139, 250, 0.35)' },
      internet: { line: '#34d399', active: '#059669', dim: 'rgba(52, 211, 153, 0.35)' }
    };
    const colors = palette[type] || palette.water;

    const ts = map.tileSize;
    const cam = map.camera;

    const minX = Math.max(0, Math.floor(cam.x / ts) - 1);
    const maxX = Math.min(this.width, Math.ceil((cam.x + canvas.width / cam.zoom) / ts) + 1);
    const minY = Math.max(0, Math.floor(cam.y / ts) - 1);
    const maxY = Math.min(this.height, Math.ceil((cam.y + canvas.height / cam.zoom) / ts) + 1);

    ctx.save();
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    // Лёгкая подсветка зданий по выбранному слою: зелёный/яркий — подключено, красный — нет сети
    for (const inst of map.buildings) {
      const def = GameRegistry.getBuilding(inst.defId);
      if (!def || def.isTree) continue;
      const needsThis = Boolean(
        def.needs?.[type] > 0 ||
        def.perResidentNeeds?.[type] > 0 ||
        def.supply?.[type] > 0
      );
      if (!needsThis) continue;

      const connected = this.isBuildingConnected(inst.uid, type);
      ctx.fillStyle = connected ? 'rgba(34, 197, 94, 0.25)' : 'rgba(239, 68, 68, 0.35)';
      ctx.fillRect(inst.x * ts, inst.y * ts, def.width * ts, def.height * ts);
    }

    // Рисуем проложенные сегменты сети и перемычки между соседними клетками
    ctx.lineWidth = Math.max(1.5, ts * 0.22);
    ctx.lineCap = 'round';

    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        const idx = y * this.width + x;
        if (this.lines[type][idx] !== 1) continue;

        const isPowered = this.poweredCells[type][idx] === 1;
        const cx = (x + 0.5) * ts;
        const cy = (y + 0.5) * ts;

        ctx.strokeStyle = isPowered ? colors.active : colors.line;

        if (x + 1 < this.width && this.lines[type][y * this.width + (x + 1)] === 1) {
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo((x + 1.5) * ts, cy);
          ctx.stroke();
        }
        if (y + 1 < this.height && this.lines[type][(y + 1) * this.width + x] === 1) {
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx, (y + 1.5) * ts);
          ctx.stroke();
        }

        ctx.fillStyle = isPowered ? colors.active : colors.line;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.5, ts * 0.16), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  exportState() {
    const serializedLines = {};
    for (const type of NETWORK_TYPES) {
      serializedLines[type] = Array.from(this.lines[type]);
    }
    return {
      width: this.width,
      height: this.height,
      activeOverlay: this.activeOverlay,
      lines: serializedLines
    };
  }

  importState(data) {
    if (!data) return;
    if (data.activeOverlay) this.setOverlay(data.activeOverlay);
    if (!data.lines) return;

    for (const type of NETWORK_TYPES) {
      const arr = data.lines[type];
      if (Array.isArray(arr) && arr.length === this.width * this.height) {
        this.lines[type] = Uint8Array.from(arr);
      }
    }
  }
}
