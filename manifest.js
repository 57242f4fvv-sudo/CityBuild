import { GameRegistry } from './core/registry.js';

// Базовый контент
import './content/needs.js';
import './content/buildings/panel_house.js';

// Плагины (будешь подключать сюда новые файлы)
// import './plugins/airport.js';

const panel = document.getElementById('debugPanel');
if (panel) {
  panel.innerHTML = [
    '<b>Ядро и реестр запущены</b>',
    `Потребностей: ${GameRegistry.getAllNeeds().length}`,
    `Ресурсов: ${GameRegistry.getAllResources().length}`,
    `Дорог: ${GameRegistry.getAllRoads().length}`,
    `Зданий: ${GameRegistry.getAllBuildings().length}`,
    `Пресет карт: ${GameRegistry.getAllWorldPresets().length}`,
    `Плагинов: ${GameRegistry.getAllPlugins().length}`
  ].join('<br>');
}
