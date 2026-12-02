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

function buildCellsFromSize(size, explicitCells) {
  if (Array.isArray(explicitCells) && explicitCells.length > 0) {
    const cells = explicitCells.map(c => ({ x: Number(c.x) || 0, y: Number(c.y) || 0 }));
    const minX = Math.min(...cells.map(c => c.x));
    const minY = Math.min(...cells.map(c => c.y));
    const shifted = (minX < 0 || minY < 0)
      ? cells.map(c => ({ x: c.x - Math.min(0, minX), y: c.y - Math.min(0, minY) }))
      : cells;
    const maxX = Math.max(...shifted.map(c => c.x));
    const maxY = Math.max(...shifted.map(c => c.y));
    return {
      cells: shifted,
      width: Math.max(1, maxX + 1),
      height: Math.max(1, maxY + 1)
    };
  }

  let w = 1;
  let h = 1;

  if (typeof size === 'string') {
    const match = size.toLowerCase().match(/^(\d+)\s*[xх*]\s*(\d+)$/);
    if (match) {
      w = Math.max(1, parseInt(match[1], 10));
      h = Math.max(1, parseInt(match[2], 10));
    }
  } else if (size && typeof size === 'object') {
    w = Math.max(1, Number(size.w ?? size.width ?? 1) || 1);
    h = Math.max(1, Number(size.h ?? size.height ?? 1) || 1);
  } else if (typeof size === 'number' && size > 0) {
    w = Math.floor(size);
    h = Math.floor(size);
  }

  const cells = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      cells.push({ x, y });
    }
  }
  return { cells, width: w, height: h };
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
    const { cells, width, height } = buildCellsFromSize(raw.size, raw.cells);
    const tileArea = cells.length;
    const isResizable = Boolean(raw.resizable ?? raw.dragArea ?? raw.isArea);

    return {
      id,
      pluginId: raw.pluginId || 'core',
      name: raw.name || id,
      category: raw.category || 'general',
      description: raw.description || '',
      color: raw.color || '#7c8aa6',
      icon: raw.icon || null,
      isTree: Boolean(raw.isTree),

      // Геометрия и попиксельный хитбокс (1 блок = TILE_SIZE_PX = 8 px)
      width,
      height,
      pixelWidth: width * TILE_SIZE_PX,
      pixelHeight: height * TILE_SIZE_PX,
      cells,
      shapeCells: cells.map(c => ({ ...c })),
      tileArea,

      // Растягивание области (парки, парковки, зоны выделения)
      resizable: isResizable,
      dragArea: isResizable,
      snapToGrid: raw.snapToGrid !== false,
      maxWidth: Number(raw.maxWidth ?? 32) || 32,
      maxHeight: Number(raw.maxHeight ?? 32) || 32,

      // Экономика и стройка
      cost: Number(raw.cost ?? 100) || 0,
      upkeep: Number(raw.upkeep ?? 0) || 0,
      baseIncome: Number(raw.baseIncome ?? 0) || 0,
      residents: Number(raw.residents ?? 0) || 0,
      jobs: Number(raw.jobs ?? 0) || 0,
      houseUpkeep: raw.houseUpkeep,
      residentUpkeep: raw.residentUpkeep,
      residentIncome: raw.residentIncome,
      calcProfit: typeof raw.calcProfit === 'function' ? raw.calcProfit : null,

      // Скрытый слой / ограничения постановки
      layer: raw.layer || 'surface', // 'surface' | 'underground'
      requiresDeposit: raw.requiresDeposit || raw.extractor?.depositType || null,

      // Инженерные сети (подача и потребление)
      supply: { ...(raw.supply || {}) },
      needs: { ...(raw.needs || {}) },
      perResidentNeeds: raw.perResidentNeeds ? { ...raw.perResidentNeeds } : null,
      networkConducts: { ...(raw.networkConducts || {}) },

      // Службы, радиусы и пороги открытия по живым жителям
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

      // Склад, добыча, переработка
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

// Парк с растягиванием области (удерживай палец и тяни)
GameRegistry.registerBuilding({
  id: 'park',
  name: 'Парк',
  category: 'parks',
  description: 'Растягиваемая парковая зона',
  color: '#22c55e',
  size: '1x1',
  cost: 300,
  upkeep: 10,
  serviceType: 'parks',
  parkRadius: 6,
  resizable: true,
  maxWidth: 16,
  maxHeight: 16
});

// Пример здания сложной формы «Н» (в центральные пустые вырезы можно ставить объекты вплотную)
GameRegistry.registerBuilding({
  id: 'h_complex',
  name: 'Комплекс «Н»',
  category: 'industry',
  description: 'Здание сложной формы с внутренними вырезами',
  color: '#60a5fa',
  cost: 500,
  upkeep: 15,
  cells: [
    { x: 0, y: 0 },                 { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
    { x: 0, y: 2 },                 { x: 2, y: 2 }
  ]
});
