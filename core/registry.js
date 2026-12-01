const stores = {
  needs: new Map(),
  resources: new Map(),
  roads: new Map(),
  buildings: new Map(),
  worldPresets: new Map(),
  plugins: []
};

function registerItem(map, categoryName, item) {
  if (!item || !item.id) {
    console.warn(`[Registry] Пропущен элемент без id в категории "${categoryName}"`);
    return null;
  }
  if (map.has(item.id)) {
    console.warn(`[Registry] Перезапись "${item.id}" в категории "${categoryName}"`);
  }
  map.set(item.id, item);
  return item;
}

export const GameRegistry = {
  registerNeed(need) {
    return registerItem(stores.needs, 'needs', need);
  },
  registerResource(resource) {
    return registerItem(stores.resources, 'resources', resource);
  },
  registerRoad(road) {
    return registerItem(stores.roads, 'roads', road);
  },
  registerBuilding(building) {
    return registerItem(stores.buildings, 'buildings', building);
  },
  registerWorldPreset(preset) {
    return registerItem(stores.worldPresets, 'worldPresets', preset);
  },
  registerPlugin(plugin) {
    if (!plugin || !plugin.id) {
      console.warn('[Registry] Плагин без id пропущен');
      return null;
    }
    stores.plugins.push(plugin);
    return plugin;
  },

  getNeed(id) { return stores.needs.get(id) || null; },
  getResource(id) { return stores.resources.get(id) || null; },
  getRoad(id) { return stores.roads.get(id) || null; },
  getBuilding(id) { return stores.buildings.get(id) || null; },
  getWorldPreset(id) { return stores.worldPresets.get(id) || null; },

  getAllNeeds() { return Array.from(stores.needs.values()); },
  getAllResources() { return Array.from(stores.resources.values()); },
  getAllRoads() { return Array.from(stores.roads.values()); },
  getAllBuildings() { return Array.from(stores.buildings.values()); },
  getAllWorldPresets() { return Array.from(stores.worldPresets.values()); },
  getAllPlugins() { return [...stores.plugins]; }
};
