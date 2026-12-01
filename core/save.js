const SAVE_KEY = 'citybuild_autosave_v1';

export const SaveSystem = {
  serialize(world, map) {
    return JSON.stringify({
      version: 1,
      width: map.width,
      height: map.height,
      seed: world.seed,
      tiles: Array.from(map.tiles),
      buildings: map.buildings.map(b => ({
        defId: b.defId,
        x: b.x,
        y: b.y,
        rotation: b.rotation
      }))
    });
  },

  saveLocal(world, map) {
    try {
      localStorage.setItem(SAVE_KEY, this.serialize(world, map));
      return true;
    } catch (e) {
      console.error('[SaveSystem] Ошибка сохранения:', e);
      return false;
    }
  },

  loadLocal() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.tiles)) return null;
      return {
        ...data,
        tiles: new Uint8Array(data.tiles)
      };
    } catch (e) {
      console.error('[SaveSystem] Ошибка загрузки:', e);
      return null;
    }
  },

  downloadFile(world, map) {
    const json = this.serialize(world, map);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `city_${world.seed}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
};
