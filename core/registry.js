export const TILE_SIZE_PX = 8;

export const BUILDING_CATEGORIES = [
  'residential',
  'commercial',
  'industry',
  'utilities',
  'services',
  'transport',
  'parks',
  'storage'
];

const CYRILLIC_MAP = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
};

function slugifyName(text, fallback = 'item') {
  const clean = String(text || '')
    .toLowerCase()
    .split('')
    .map(ch => (CYRILLIC_MAP[ch] !== undefined ? CYRILLIC_MAP[ch] : ch))
    .join('')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || fallback;
}

function isPixelRectEntry(c) {
  return (
    typeof c?.pxX === 'number' ||
    typeof c?.pxY === 'number' ||
    typeof c?.pxW === 'number' ||
    typeof c?.pxH === 'number' ||
    typeof c?.w === 'number' ||
    typeof c?.h === 'number'
  );
}

function normalizeRectEntry(c, tileSize = TILE_SIZE_PX) {
  const x = Number(c?.pxX ?? c?.x ?? 0) || 0;
  const y = Number(c?.pxY ?? c?.y ?? 0) || 0;
  const w = Math.max(1, Number(c?.pxW ?? c?.w ?? tileSize) || tileSize);
  const h = Math.max(1, Number(c?.pxH ?? c?.h ?? tileSize) || tileSize);
  return { pxX: x, pxY: y, pxW: w, pxH: h };
}

export function rotateRects90(rawRects, rotation = 0, tileSize = TILE_SIZE_PX) {
  const rects = (Array.isArray(rawRects) && rawRects.length > 0)
    ? rawRects.map(r => normalizeRectEntry(r, tileSize))
    : [{ pxX: 0, pxY: 0, pxW: tileSize, pxH: tileSize }];

  const steps = ((Number(rotation) || 0) % 4 + 4) % 4;

  const baseMinX = Math.min(...rects.map(r => r.pxX));
  const baseMinY = Math.min(...rects.map(r => r.pxY));
  const baseMaxX = Math.max(...rects.map(r => r.pxX + r.pxW));
  const baseMaxY = Math.max(...rects.map(r => r.pxY + r.pxH));

  let current = rects.map(r => ({
    pxX: r.pxX - baseMinX,
    pxY: r.pxY - baseMinY,
    pxW: r.pxW,
    pxH: r.pxH
  }));

  for (let i = 0; i < steps; i++) {
    const curMaxY = Math.max(...current.map(r => r.pxY + r.pxH));
    current = current.map(r => ({
      pxX: curMaxY - (r.pxY + r.pxH),
      pxY: r.pxX,
      pxW: r.pxH,
      pxH: r.pxW
    }));
  }

  const minX = Math.min(...current.map(r => r.pxX));
  const minY = Math.min(...current.map(r => r.pxY));
  const shifted = current.map(r => ({
    pxX: r.pxX - minX,
    pxY: r.pxY - minY,
    pxW: r.pxW,
    pxH: r.pxH
  }));

  const maxX = Math.max(...shifted.map(r => r.pxX + r.pxW));
  const maxY = Math.max(...shifted.map(r => r.pxY + r.pxH));

  return {
    rects: shifted,
    pixelWidth: Math.max(1, maxX),
    pixelHeight: Math.max(1, maxY),
    width: Math.max(1, Math.ceil(maxX / tileSize)),
    height: Math.max(1, Math.ceil(maxY / tileSize)),
    basePixelWidth: Math.max(1, baseMaxX - baseMinX),
    basePixelHeight: Math.max(1, baseMaxY - baseMinY)
  };
}

export function rotateCells90(rawCells, rotation = 0) {
  const cells = (Array.isArray(rawCells) && rawCells.length > 0)
    ? rawCells.map(c => ({ x: Number(c.x) || 0, y: Number(c.y) || 0 }))
    : [{ x: 0, y: 0 }];

  const steps = ((Number(rotation) || 0) % 4 + 4) % 4;

  const baseMinX = Math.min(...cells.map(c => c.x));
  const baseMinY = Math.min(...cells.map(c => c.y));
  const normalized = cells.map(c => ({ x: c.x - baseMinX, y: c.y - baseMinY }));
  const baseMaxX = Math.max(...normalized.map(c => c.x));
  const baseMaxY = Math.max(...normalized.map(c => c.y));

  let rotated = normalized;
  for (let i = 0; i < steps; i++) {
    const curMaxY = Math.max(...rotated.map(c => c.y));
    rotated = rotated.map(c => ({
      x: curMaxY - c.y,
      y: c.x
    }));
  }

  const minX = Math.min(...rotated.map(c => c.x));
  const minY = Math.min(...rotated.map(c => c.y));
  const shifted = rotated.map(c => ({ x: c.x - minX, y: c.y - minY }));
  const maxX = Math.max(...shifted.map(c => c.x));
  const maxY = Math.max(...shifted.map(c => c.y));

  return {
    cells: shifted,
    width: Math.max(1, maxX + 1),
    height: Math.max(1, maxY + 1),
    baseWidth: Math.max(1, baseMaxX + 1),
    baseHeight: Math.max(1, baseMaxY + 1)
  };
}

function buildGeometryFromRaw(raw, tileSize = TILE_SIZE_PX) {
  const rawParts = Array.isArray(raw.rects) && raw.rects.length > 0
    ? raw.rects
    : (Array.isArray(raw.cells) && raw.cells.length > 0 && raw.cells.some(isPixelRectEntry)
        ? raw.cells
        : null);

  if (rawParts) {
    const rot = rotateRects90(rawParts, 0, tileSize);
    const cells = [];
    const seen = new Set();
    for (const r of rot.rects) {
      const minTX = Math.floor(r.pxX / tileSize);
      const maxTX = Math.floor((r.pxX + r.pxW - 0.0001) / tileSize);
      const minTY = Math.floor(r.pxY / tileSize);
      const maxTY = Math.floor((r.pxY + r.pxH - 0.0001) / tileSize);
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
    return {
      isPixelShape: true,
      shapeRects: rot.rects,
      cells,
      width: rot.width,
      height: rot.height,
      pixelWidth: rot.pixelWidth,
      pixelHeight: rot.pixelHeight
    };
  }

  if (Array.isArray(raw.cells) && raw.cells.length > 0) {
    const { cells, width, height } = rotateCells90(raw.cells, 0);
    return {
      isPixelShape: false,
      shapeRects: null,
      cells,
      width,
      height,
      pixelWidth: width * tileSize,
      pixelHeight: height * tileSize
    };
  }

  let w = 1;
  let h = 1;

  if (typeof raw.size === 'string') {
    const match = raw.size.toLowerCase().match(/^(\d+)\s*[xх*]\s*(\d+)$/);
    if (match) {
      w = Math.max(1, parseInt(match[1], 10));
      h = Math.max(1, parseInt(match[2], 10));
    }
  } else if (raw.size && typeof raw.size === 'object') {
    w = Math.max(1, Number(raw.size.w ?? raw.size.width ?? 1) || 1);
    h = Math.max(1, Number(raw.size.h ?? raw.size.height ?? 1) || 1);
  } else if (typeof raw.size === 'number' && raw.size > 0) {
    w = Math.floor(raw.size);
    h = Math.floor(raw.size);
  }

  const cells = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      cells.push({ x, y });
    }
  }

  return {
    isPixelShape: false,
    shapeRects: null,
    cells,
    width: w,
    height: h,
    pixelWidth: w * tileSize,
    pixelHeight: h * tileSize
  };
}

class Registry {
  constructor() {
    this.buildings = new Map();
    this.resources = new Map();
    this.plugins = [];
    this.listeners = new Set();
    this.ready = true;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notifyChange(type, item) {
    for (const fn of this.listeners) {
      fn({ type, item });
    }
  }

  resolveUniqueId(map, rawId, rawName, fallbackPrefix) {
    const base = rawId
      ? slugifyName(rawId, fallbackPrefix)
      : slugifyName(rawName, fallbackPrefix);

    if (!map.has(base)) return base;

    let counter = 2;
    while (map.has(`${base}_${counter}`)) {
      counter += 1;
    }
    return `${base}_${counter}`;
  }

  normalizeBuilding(raw) {
    if (!raw || (!raw.id && !raw.name)) {
      throw new Error('[GameRegistry] Постройке нужен id или name');
    }

    const id = this.resolveUniqueId(this.buildings, raw.id, raw.name, 'building');
    const geom = buildGeometryFromRaw(raw, TILE_SIZE_PX);
    const tileArea = geom.cells.length;
    const isResizable = Boolean(raw.resizable ?? raw.dragArea ?? raw.isArea);
    const rotatable = raw.rotatable !== false;

    return {
      id,
      pluginId: raw.pluginId || 'core',
      name: raw.name || id,
      category: raw.category || 'general',
      description: raw.description || '',
      color: raw.color || '#7c8aa6',
      icon: raw.icon || null,
      isTree: Boolean(raw.isTree),
      rotatable,

      isPixelShape: geom.isPixelShape,
      shapeRects: geom.shapeRects ? geom.shapeRects.map(r => ({ ...r })) : null,
      width: geom.width,
      height: geom.height,
      pixelWidth: geom.pixelWidth,
      pixelHeight: geom.pixelHeight,
      cells: geom.cells,
      shapeCells: geom.cells.map(c => ({ ...c })),
      tileArea,

      resizable: isResizable,
      dragArea: isResizable,
      snapToGrid: raw.snapToGrid !== false,
      maxWidth: Number(raw.maxWidth ?? 32) || 32,
      maxHeight: Number(raw.maxHeight ?? 32) || 32,

      cost: Number(raw.cost ?? 100) || 0,
      upkeep: Number(raw.upkeep ?? 0) || 0,
      baseIncome: Number(raw.baseIncome ?? 0) || 0,
      residents: Number(raw.residents ?? 0) || 0,
      jobs: Number(raw.jobs ?? 0) || 0,
      houseUpkeep: raw.houseUpkeep,
      residentUpkeep: raw.residentUpkeep,
      residentIncome: raw.residentIncome,
      calcProfit: typeof raw.calcProfit === 'function' ? raw.calcProfit : null,

      layer: raw.layer || 'surface',
      requiresDeposit: raw.requiresDeposit || raw.extractor?.depositType || null,

      supply: { ...(raw.supply || {}) },
      needs: { ...(raw.needs || {}) },
      perResidentNeeds: raw.perResidentNeeds ? { ...raw.perResidentNeeds } : null,
      networkConducts: { ...(raw.networkConducts || {}) },

      serviceType: raw.serviceType || null,
      serviceCapacity: raw.serviceCapacity ?? raw.capacity ?? 0,
      serviceRadius: raw.serviceRadius,
      parkRadius: raw.parkRadius,
      stopRadius: raw.stopRadius,
      transitRadius: raw.transitRadius,
      armyRadius: raw.armyRadius,
      radiusBase: raw.radiusBase ?? 4,
      radiusFactor: raw.radiusFactor ?? 0.8,
      unlockPopulation: Number(raw.unlockPopulation ?? 0) || 0,

      storage: raw.storage ? { ...raw.storage } : null,
      extractor: raw.extractor ? { ...raw.extractor } : null,
      refinery: raw.refinery ? { ...raw.refinery } : null
    };
  }

  registerBuilding(rawDef) {
    const def = this.normalizeBuilding(rawDef);
    this.buildings.set(def.id, def);
    this.notifyChange('building', def);
    return def;
  }

  registerBuildings(list = []) {
    return list.map(item => this.registerBuilding(item));
  }

  getBuilding(id) {
    return this.buildings.get(id) || null;
  }

  hasBuilding(id) {
    return this.buildings.has(id);
  }

  getAllBuildings() {
    return Array.from(this.buildings.values());
  }

  getBuildingsByCategory(category) {
    return this.getAllBuildings().filter(b => b.category === category);
  }

  getUnlockedBuildings(population = 0) {
    const pop = Number(population) || 0;
    return this.getAllBuildings().filter(b => pop >= (b.unlockPopulation || 0));
  }

  normalizeResource(raw) {
    if (!raw || (!raw.id && !raw.name)) {
      throw new Error('[GameRegistry] Ресурсу нужен id или name');
    }
    const id = this.resolveUniqueId(this.resources, raw.id, raw.name, 'resource');
    return {
      id,
      pluginId: raw.pluginId || 'core',
      name: raw.name || id,
      unit: raw.unit || 'ед.',
      basePrice: Number(raw.basePrice ?? 10) || 0,
      isRefined: Boolean(raw.isRefined),
      depositType: raw.depositType || null,
      color: raw.color || '#c8d0dc'
    };
  }

  registerResource(rawRes) {
    const res = this.normalizeResource(rawRes);
    this.resources.set(res.id, res);
    this.notifyChange('resource', res);
    return res;
  }

  registerResources(list = []) {
    return list.map(item => this.registerResource(item));
  }

  getResource(id) {
    return this.resources.get(id) || null;
  }

  getAllResources() {
    return Array.from(this.resources.values());
  }

  registerPlugin(plugin) {
    if (!plugin) return null;
    const pluginId = plugin.id || `plugin_${this.plugins.length + 1}`;
    const entry = {
      id: pluginId,
      name: plugin.name || pluginId,
      version: plugin.version || '1.0.0'
    };

    if (Array.isArray(plugin.resources)) {
      for (const r of plugin.resources) {
        this.registerResource({ ...r, pluginId });
      }
    }
    if (Array.isArray(plugin.buildings)) {
      for (const b of plugin.buildings) {
        this.registerBuilding({ ...b, pluginId });
      }
    }
    if (typeof plugin.setup === 'function') {
      plugin.setup(this);
    }

    this.plugins.push(entry);
    this.notifyChange('plugin', entry);
    return entry;
  }

  clear() {
    this.buildings.clear();
    this.resources.clear();
    this.plugins = [];
    this.notifyChange('clear', null);
  }
}

export const GameRegistry = new Registry();
