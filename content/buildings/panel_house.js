import { GameRegistry } from '../../core/registry.js';

GameRegistry.registerBuilding({
  id: 'panel_house',
  name: 'Панельный дом',
  category: 'residential',
  size: { w: 2, h: 2 },
  cost: 1000,
  residents: 60,
  needs: {
    electricity: 10,
    water: 10
  }
});
