import { GameRegistry } from '../../core/registry.js';

GameRegistry.registerBuilding({
  id: 'panel_house',
  name: 'Панельный дом (L)',
  category: 'residential',
  color: '#cbd5e1',
  shape: [
    '##.',
    '##.',
    '###'
  ],
  cost: 1000,
  residents: 90,
  needs: {
    electricity: 15,
    water: 15
  },
  draw(ctx, instance, ts) {
    const occupied = new Set(instance.cells.map(c => `${c.x},${c.y}`));

    for (const c of instance.cells) {
      const gx = (instance.x + c.x) * ts;
      const gy = (instance.y + c.y) * ts;

      // Корпус дома
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(gx + 1, gy + 1, ts - 2, ts - 2);

      // Крыша / внутренний блок
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(gx + 5, gy + 5, ts - 10, ts - 10);

      // Стыкуем соседние секции без разрыва
      if (occupied.has(`${c.x + 1},${c.y}`)) {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(gx + ts - 2, gy + 1, 4, ts - 2);
      }
      if (occupied.has(`${c.x},${c.y + 1}`)) {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(gx + 1, gy + ts - 2, ts - 2, 4);
      }
    }
  }
});
