import { GameRegistry } from '../../core/registry.js';
const PIXEL_L_9_5 = [
  { pxX: 0, pxY: 0, pxW: 9, pxH: 5 },
  { pxX: 0, pxY: 5, pxW: 5, pxH: 6 }
];

const PIXEL_L_5_7 = [
  { pxX: 0, pxY: 0, pxW: 5, pxH: 6 },
  { pxX: 0, pxY: 6, pxW: 7, pxH: 6 }
];

const PIXEL_L_10_4 = [
  { pxX: 0, pxY: 0, pxW: 10, pxH: 5 },
  { pxX: 0, pxY: 5, pxW: 4, pxH: 8 }
];

const PIXEL_CORNER_6_4 = [
  { pxX: 0, pxY: 0, pxW: 6, pxH: 4 },
  { pxX: 2, pxY: 4, pxW: 4, pxH: 4 }
];

export const INITIAL_RESOURCES = [
  { id: 'coal', name: 'Уголь', unit: 'т', basePrice: 12, isRefined: false, depositType: 'coal', color: '#4b5563' },
  { id: 'iron', name: 'Железо', unit: 'т', basePrice: 20, isRefined: false, depositType: 'iron', color: '#9ca3af' },
  { id: 'steel', name: 'Сталь', unit: 'т', basePrice: 48, isRefined: true, color: '#60a5fa' }
];

export const INITIAL_BUILDINGS = [
  {
    id: 'house_l_px',
    name: 'Дом «Г» (9×5 / 5×6 px)',
    category: 'residential',
    description: 'Жилой дом с попиксельной формой «Г»: верх 9px, низ 5px.',
    color: '#34d399',
    rects: PIXEL_L_9_5,
    cost: 250,
    upkeep: 8,
    residents: 12,
    needs: { water: 4, power: 4, transport: 2 },
    perResidentNeeds: { parks: 0.25, health: 0.25 }
  },
  {
    id: 'shop_l_px',
    name: 'Магазин «Г» (5×6 / 7×6 px)',
    category: 'commercial',
    description: 'Магазин с попиксельной формой «Г»: верх 5px, низ 7px.',
    color: '#fbbf24',
    rects: PIXEL_L_5_7,
    cost: 400,
    upkeep: 12,
    baseIncome: 35,
    jobs: 6,
    needs: { water: 2, power: 4, transport: 2 }
  },
  {
    id: 'mine_l_px',
    name: 'Рудник «Г» (10×5 / 4×8 px)',
    category: 'industry',
    description: 'Добыча железной руды на месторождении (попиксельная форма «Г»).',
    color: '#f97316',
    rects: PIXEL_L_10_4,
    cost: 600,
    upkeep: 18,
    jobs: 8,
    needs: { power: 6, transport: 3 },
    extractor: {
      depositType: 'iron',
      resourceId: 'iron',
      amountPerDay: 6
    }
  },
  {
    id: 'water_tower_px',
    name: 'Водонапорная башня (12×7 px)',
    category: 'utilities',
    description: 'Подаёт воду в сеть (12×7 px).',
    color: '#38bdf8',
    rects: [{ pxX: 0, pxY: 0, pxW: 12, pxH: 7 }],
    cost: 500,
    upkeep: 14,
    jobs: 2,
    needs: { power: 3 },
    supply: { water: 30 }
  },
  {
    id: 'generator_l_px',
    name: 'Генератор «Г» (7×5 / 4×5 px)',
    category: 'utilities',
    description: 'Вырабатывает электричество (попиксельная форма «Г»).',
    color: '#facc15',
    rects: [
      { pxX: 0, pxY: 0, pxW: 7, pxH: 5 },
      { pxX: 0, pxY: 5, pxW: 4, pxH: 5 }
    ],
    cost: 700,
    upkeep: 20,
    jobs: 3,
    supply: { power: 40 }
  },
  {
    id: 'park_zone',
    name: 'Парк',
    category: 'parks',
    description: 'Зона отдыха. Можно растягивать мышью/пальцем в пикселях.',
    color: '#22c55e',
    rects: [{ pxX: 0, pxY: 0, pxW: 8, pxH: 8 }],
    cost: 200,
    upkeep: 6,
    serviceType: 'parks',
    parkRadius: 6,
    resizable: true,
    snapToGrid: false,
    maxWidth: 24,
    maxHeight: 24
  },
  {
    id: 'clinic_l_px',
    name: 'Медпункт «Г» (8×4 / 4×7 px)',
    category: 'services',
    description: 'Оказывает медицинские услуги жителям в радиусе.',
    color: '#f87171',
    rects: [
      { pxX: 0, pxY: 0, pxW: 8, pxH: 4 },
      { pxX: 0, pxY: 4, pxW: 4, pxH: 7 }
    ],
    cost: 900,
    upkeep: 24,
    jobs: 6,
    needs: { water: 4, power: 5 },
    serviceType: 'health',
    serviceCapacity: 40,
    serviceRadius: 8
  },
  {
    id: 'transit_stop_px',
    name: 'Транспортный узел (px)',
    category: 'transport',
    description: 'Обеспечивает транспортную доступность поблизости.',
    color: '#a78bfa',
    rects: PIXEL_CORNER_6_4,
    cost: 350,
    upkeep: 10,
    needs: { power: 1 },
    serviceType: 'transport',
    stopRadius: 8,
    transitRadius: 8
  },
  {
    id: 'warehouse_px',
    name: 'Склад ресурсов (14×10 px)',
    category: 'storage',
    description: 'Хранит добытые и переработанные ресурсы.',
    color: '#cbd5e1',
    rects: [{ pxX: 0, pxY: 0, pxW: 14, pxH: 10 }],
    cost: 450,
    upkeep: 10,
    jobs: 4,
    needs: { power: 2, transport: 2 },
    storage: {
      capacity: 250
    }
  },
  {
    id: 'tree_oak',
    name: 'Дерево',
    category: 'parks',
    description: 'Одиночное дерево с круглым хитбоксом.',
    color: '#16a34a',
    rects: [{ pxX: 0, pxY: 0, pxW: 6, pxH: 6 }],
    cost: 25,
    upkeep: 0,
    isTree: true,
    rotatable: false
  }
];

export function registerInitialContent(registry = GameRegistry) {
  registry.registerResources(INITIAL_RESOURCES);
  return registry.registerBuildings(INITIAL_BUILDINGS);
}
