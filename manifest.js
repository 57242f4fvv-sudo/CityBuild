import { GameRegistry, TILE_SIZE_PX } from './core/registry.js';
import { GameEngine } from './core/engine.js';

// 1. Базовый стартовый контент (в будущем легко дополнять отдельными файлами-плагинами)
const STARTER_CONTENT = {
  id: 'starter_pack',
  name: 'Базовый городской набор',
  resources: [
    { id: 'iron_ore', name: 'Железная руда', unit: 'т', basePrice: 12, depositType: 'iron', color: '#8b6f5c' },
    { id: 'iron_ingot', name: 'Железный слиток', unit: 'т', basePrice: 38, isRefined: true, color: '#b8c2cc' }
  ],
  buildings: [
    {
      name: 'Частный дом',
      category: 'residential',
      size: '2x2',
      cost: 250,
      residents: 12,
      houseUpkeep: 4,
      residentUpkeep: 1.5,
      residentIncome: 6,
      color: '#5fa8d3',
      perResidentNeeds: { water: 12, electricity: 4, sewage: 10, internet: 2 }
    },
    {
      name: 'Водонапорная башня',
      category: 'utilities',
      size: '2x2',
      cost: 600,
      upkeep: 15,
      color: '#3b82f6',
      supply: { water: 2500 },
      needs: { electricity: 40 }
    },
    {
      name: 'Дизель-генератор',
      category: 'utilities',
      size: '2x2',
      cost: 800,
      upkeep: 25,
      color: '#f59e0b',
      supply: { electricity: 1200 }
    },
    {
      name: 'Сквер',
      category: 'parks',
      size: '2x2',
      cost: 300,
      upkeep: 8,
      color: '#22c55e',
      serviceType: 'parks',
      parkRadius: 5,
      needs: { water: 80, electricity: 10 }
    },
    {
      name: 'Станция скорой помощи',
      category: 'services',
      size: '3x2',
      cost: 1800,
      upkeep: 45,
      color: '#ef4444',
      unlockPopulation: 5000,
      serviceType: 'ambulance',
      serviceCapacity: 150,
      radiusBase: 4,
      radiusFactor: 0.9,
      needs: { water: 400, electricity: 120, sewage: 300, internet: 40 }
    }
  ]
};

// 2. Минимальный каркас карты/мира, чтобы запуск работал сразу даже до подключения полных map.js / worldgen.js
function createBootWorld(width = 64, height = 64) {
  return {
    width,
    height,
    tileSize: TILE_SIZE_PX,
    buildings: [],
    nextUid: 1
  };
}

// 3. Точка входа: снимает экран "Загрузка реестра...", запускает цикл и связывает UI с реестром
function bootstrap() {
  const debugPanel = document.getElementById('debugPanel');
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas ? canvas.getContext('2d') : null;

  try {
    GameRegistry.registerPlugin(STARTER_CONTENT);

    const world = createBootWorld(64, 64);
    const engine = new GameEngine({ map: world });
    let selectedDefId = GameRegistry.getAllBuildings()[0]?.id || null;

    const camera = { x: 0, y: 0, zoom: 2 };

    function resizeCanvas() {
      if (!canvas) return;
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();

    function renderHUD() {
      if (!debugPanel) return;
      const buildings = GameRegistry.getAllBuildings();
      const dateStr = engine.getFormattedDate ? engine.getFormattedDate() : `День ${engine.day ?? 1}`;
      const buttonsHtml = buildings
        .map(b => {
          const active = b.id === selectedDefId ? 'font-weight:bold;outline:2px solid #fff;' : '';
          return `<button data-def-id="${b.id}" style="margin:2px;padding:4px 6px;cursor:pointer;${active}">${b.name} ($${b.cost})</button>`;
        })
        .join('');

      debugPanel.innerHTML = `
        <div><strong>Реестр готов:</strong> построек ${buildings.length}, ресурсов ${GameRegistry.getAllResources().length} | ${dateStr}</div>
        <div style="margin-top:6px;">${buttonsHtml}</div>
        <div style="margin-top:4px;font-size:12px;opacity:0.85;">Клик по карте — построить выбранное здание из реестра</div>
      `;
    }

    if (debugPanel) {
      debugPanel.addEventListener('click', e => {
        const btn = e.target.closest('button[data-def-id]');
        if (!btn) return;
        selectedDefId = btn.dataset.defId;
        renderHUD();
      });
    }

    if (canvas) {
      canvas.addEventListener('click', e => {
        if (!selectedDefId) return;
        const def = GameRegistry.getBuilding(selectedDefId);
        if (!def) return;

        const rect = canvas.getBoundingClientRect();
        const scale = TILE_SIZE_PX * camera.zoom;
        const tileX = Math.floor((e.clientX - rect.left + camera.x) / scale);
        const tileY = Math.floor((e.clientY - rect.top + camera.y) / scale);

        if (tileX < 0 || tileY < 0 || tileX + def.width > world.width || tileY + def.height > world.height) {
          return;
        }

        world.buildings.push({
          uid: world.nextUid++,
          defId: def.id,
          x: tileX,
          y: tileY
        });
      });
    }

    GameRegistry.onChange(() => renderHUD());
    renderHUD();

    let lastTime = performance.now();
    function frame(now) {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      if (typeof engine.update === 'function') {
        engine.update(dt);
      }

      if (ctx && canvas) {
        ctx.fillStyle = '#18202c';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const scale = TILE_SIZE_PX * camera.zoom;
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 1;

        for (let x = 0; x <= world.width; x++) {
          ctx.beginPath();
          ctx.moveTo(x * scale, 0);
          ctx.lineTo(x * scale, world.height * scale);
          ctx.stroke();
        }
        for (let y = 0; y <= world.height; y++) {
          ctx.beginPath();
          ctx.moveTo(0, y * scale);
          ctx.lineTo(world.width * scale, y * scale);
          ctx.stroke();
        }

        for (const inst of world.buildings) {
          const def = GameRegistry.getBuilding(inst.defId);
          if (!def) continue;
          ctx.fillStyle = def.color || '#7c8aa6';
          ctx.fillRect(inst.x * scale, inst.y * scale, def.width * scale, def.height * scale);
          ctx.strokeStyle = '#ffffff';
          ctx.strokeRect(inst.x * scale, inst.y * scale, def.width * scale, def.height * scale);
        }
      }

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);

    // Делаем доступным в window для быстрого теста и подключения плагинов
    window.CityBuild = { registry: GameRegistry, engine, world };
  } catch (err) {
    console.error(err);
    if (debugPanel) {
      debugPanel.textContent = `Ошибка запуска: ${err.message}`;
    }
  }
}

bootstrap();
