import { GameRegistry } from './registry.js';

export const TILE_SIZE_PX = 8;

// Скрытые инженерные сети (прокладываются в специальном слое)
export const NETWORK_TYPES = ['water', 'electricity', 'sewage', 'internet'];

export const NEED_UNITS = {
  water: 'л/сут',
  electricity: 'кВт·ч/сут',
  sewage: 'л/сут',
  internet: 'ГБ/сут',
  transport: 'поездки/сут',
  metro: 'поездки/сут',
  rail: 'поездки/сут',
  parks: 'охват',
  ambulance: 'охват',
  police: 'охват',
  education: 'места',
  army: 'охват'
};

const NETWORK_LABELS = {
  water: 'Вода',
  electricity: 'Электричество',
  sewage: 'Канализация',
  internet: 'Интернет'
};

// Пороги открытия потребностей по реально проживающим жителям
export const SERVICE_THRESHOLDS = {
  parks: 0,
  transport: 0,
  ambulance: 5000,
  police: 10000,
  education: 10000,
  metro: 100000,
  rail: 100000,
  army: 250000
};

// Расход сетей на 1 человека в сутки
export const PER_RESIDENT_NEEDS = {
  water: 120,      // л/сут
  electricity: 4,  // кВт·ч/сут
  sewage: 100,     // л/сут
  internet: 15,    // ГБ/сут
  transport: 4     // поездки/сут
};

export class UtilitySystem {
  constructor(width, height) {
    this.buildingState = new Map();
    this.cityHappiness = 75;
    this.activePopulation = 0;
    this.serviceStats = {};
    this.resize(width, height);
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.layers = {};
    for (const netType of NETWORK_TYPES) {
      this.layers[netType] = new Uint8Array(width * height);
    }
    // Подземный слой линий/охвата метро
    this.layers.metro = new Uint8Array(width * height);
  }

  setNetworkCell(netType, x, y, value = 1) {
    if (!this.layers[netType]) return false;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    this.layers[netType][y * this.width + x] = value ? 1 : 0;
    return true;
  }

  hasNetworkCell(netType, x, y) {
    if (!this.layers[netType]) return false;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return this.layers[netType][y * this.width + x] === 1;
  }

  getOrCreateBuildingState(uid, def = null) {
    if (!this.buildingState.has(uid)) {
      const initialRes = def?.residents ? Math.round(def.residents * 0.5) : 0;
      this.buildingState.set(uid, {
        daysLowSupply: 0,
        status: 'active', // 'active' | 'half' | 'closed'
        efficiency: 1,
        warnings: [],
        supplyRatio: { water: 1, electricity: 1, sewage: 1, internet: 1 },
        // Социальные/транспортные покрытия (влияют на радость и переселение жителей)
        serviceCoverage: {
          parks: true,
          transport: true,
          ambulance: true,
          police: true,
          education: true,
          metro: true,
          rail: true,
          army: true
        },
        happiness: 75,
        currentResidents: initialRes
      });
    }
    return this.buildingState.get(uid);
  }

  // Формула радиуса службы в клетках (1 клетка = 8 px) в зависимости от вместимости
  computeServiceRadiusTiles(def, serviceType) {
    if (!def) return 0;
    if (typeof def.serviceRadius === 'number') return def.serviceRadius;

    const cap = def.serviceCapacity ?? def.capacity ?? def.jobs ?? 100;

    if (serviceType === 'parks') {
      return def.parkRadius ?? 5; // 5 клеток по умолчанию (40 px); поддерживает и 1x1 (8 px) и мини-парки
    }
    if (serviceType === 'transport') {
      return def.stopRadius ?? 7;
    }
    if (serviceType === 'metro' || serviceType === 'rail') {
      return def.transitRadius ?? 22; // 20–25 клеток
    }
    if (serviceType === 'army') {
      return def.armyRadius ?? 350; // 350 клеток (2800 px)
    }

    // Скорая, полиция, образование: формула от вместимости мест
    const base = def.radiusBase ?? 4;
    const factor = def.radiusFactor ?? 0.8;
    return Math.max(2, Math.round(base + factor * Math.sqrt(Math.max(1, cap))));
  }

  getBuildingNeeds(building, def, state) {
    const needs = { ...(def?.needs || {}) };
    const isRes = def?.category === 'residential' || (def?.residents || 0) > 0;
    if (isRes) {
      const pop = state?.currentResidents ?? def?.residents ?? 0;
      const perRes = def?.perResidentNeeds || PER_RESIDENT_NEEDS;
      for (const [key, val] of Object.entries(perRes)) {
        if (needs[key] === undefined) {
          needs[key] = Math.round(pop * val);
        }
      }
    }
    return needs;
  }

  computeConnectedSubnets(netType, map) {
    const layer = this.layers[netType];
    const visited = new Uint8Array(this.width * this.height);
    const subnets = [];

    const isConductiveAt = (x, y) => {
      const idx = y * this.width + x;
      if (layer[idx] === 1) return true;
      const b = map.getBuildingAt(x, y);
      if (!b) return false;
      const def = GameRegistry.getBuilding(b.defId);
      if (!def) return false;
      const st = this.getOrCreateBuildingState(b.uid, def);
      const needs = this.getBuildingNeeds(b, def, st);
      return Boolean(
        def.networkConducts?.[netType] ||
        def.supply?.[netType] ||
        needs[netType]
      );
    };

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    for (let sy = 0; sy < this.height; sy++) {
      for (let sx = 0; sx < this.width; sx++) {
        const startIdx = sy * this.width + sx;
        if (visited[startIdx] || !isConductiveAt(sx, sy)) continue;

        const queue = [[sx, sy]];
        visited[startIdx] = 1;
        const buildingUids = new Set();

        while (queue.length > 0) {
          const [cx, cy] = queue.shift();
          const b = map.getBuildingAt(cx, cy);
          if (b) buildingUids.add(b.uid);

          for (const [dx, dy] of dirs) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) continue;
            const nIdx = ny * this.width + nx;
            if (!visited[nIdx] && isConductiveAt(nx, ny)) {
              visited[nIdx] = 1;
              queue.push([nx, ny]);
            }
          }
        }

        subnets.push(buildingUids);
      }
    }

    return subnets;
  }

  isBuildingInRadius(targetBuilding, providerBuilding, radiusTiles) {
    const tCells = targetBuilding.cells?.length
      ? targetBuilding.cells.map(c => ({ x: targetBuilding.x + c.x, y: targetBuilding.y + c.y }))
      : [{ x: targetBuilding.x, y: targetBuilding.y }];

    const pCells = providerBuilding.cells?.length
      ? providerBuilding.cells.map(c => ({ x: providerBuilding.x + c.x, y: providerBuilding.y + c.y }))
      : [{ x: providerBuilding.x, y: providerBuilding.y }];

    const rSq = radiusTiles * radiusTiles;
    for (const tc of tCells) {
      for (const pc of pCells) {
        const dx = tc.x - pc.x;
        const dy = tc.y - pc.y;
        if (dx * dx + dy * dy <= rSq) return true;
      }
    }
    return false;
  }

  evaluateDay(map) {
    const buildingByUid = new Map(map.buildings.map(b => [b.uid, b]));
    const supplyRatioByUid = new Map();
    const warningsByUid = new Map();

    // Подсчёт реально проживающих жителей в городе
    let activePop = 0;
    for (const b of map.buildings) {
      const def = GameRegistry.getBuilding(b.defId);
      const st = this.getOrCreateBuildingState(b.uid, def);
      if (st.status !== 'closed') {
        activePop += st.currentResidents || 0;
      }
      supplyRatioByUid.set(b.uid, { water: 1, electricity: 1, sewage: 1, internet: 1 });
      warningsByUid.set(b.uid, []);
    }
    this.activePopulation = activePop;

    // 1. Инженерные сети (вода, свет, канализация, интернет) -> влияют на 50% и закрытие за 30 дней
    for (const netType of NETWORK_TYPES) {
      const subnets = this.computeConnectedSubnets(netType, map);

      for (const uidSet of subnets) {
        let produced = 0;
        let demanded = 0;
        const consumers = [];

        for (const uid of uidSet) {
          const b = buildingByUid.get(uid);
          const def = b ? GameRegistry.getBuilding(b.defId) : null;
          if (!b || !def) continue;

          const st = this.getOrCreateBuildingState(uid, def);
          if (st.status === 'closed') continue;

          const needs = this.getBuildingNeeds(b, def, st);
          const out = def.supply?.[netType] || 0;
          const req = needs[netType] || 0;

          if (out > 0) produced += out;
          if (req > 0) {
            demanded += req;
            consumers.push({ uid, req });
          }
        }

        if (consumers.length === 0 || demanded === 0) continue;

        const ratio = produced >= demanded ? 1 : Math.max(0, produced / demanded);

        for (const c of consumers) {
          supplyRatioByUid.get(c.uid)[netType] = ratio;
          if (ratio < 1) {
            warningsByUid.get(c.uid).push(
              `Нехватка: ${NETWORK_LABELS[netType]} (${Math.round(ratio * 100)}%)`
            );
          }
        }
      }
    }

    for (const b of map.buildings) {
      const def = GameRegistry.getBuilding(b.defId);
      const st = this.getOrCreateBuildingState(b.uid, def);
      const ratios = supplyRatioByUid.get(b.uid);
      const warns = warningsByUid.get(b.uid);

      st.supplyRatio = { ...ratios };
      st.warnings = warns;

      const minRatio = Math.min(ratios.water, ratios.electricity, ratios.sewage, ratios.internet);

      if (st.status === 'closed') {
        if (minRatio >= 1) {
          st.status = 'active';
          st.daysLowSupply = 0;
          st.efficiency = 1;
        } else {
          st.efficiency = 0;
          st.currentResidents = 0;
        }
        continue;
      }

      if (minRatio < 1) {
        st.daysLowSupply += 1;
        st.efficiency = 0.5;
        if (st.daysLowSupply >= 30) {
          st.status = 'closed';
          st.efficiency = 0;
          st.currentResidents = 0;
          st.warnings.push('Закрыто: 30 дней нехватки сетей');
        } else {
          st.status = 'half';
        }
      } else {
        st.daysLowSupply = 0;
        st.status = 'active';
        st.efficiency = 1;
      }
    }

    // 2. Потребности радиусов и служб (парки, транспорт, скорая, милиция, образование, метро/ж/д, армия)
    // Не закрывают здания, а формируют радость домов/города и миграцию жителей
    const providers = {
      parks: [],
      transport: [],
      ambulance: [],
      police: [],
      education: [],
      metro: [],
      rail: [],
      army: []
    };

    let transportFleetSupply = 0;
    let metroFleetSupply = 0;
    let railFleetSupply = 0;
    let totalSchoolCapacity = 0;

    for (const b of map.buildings) {
      const def = GameRegistry.getBuilding(b.defId);
      const st = this.getOrCreateBuildingState(b.uid, def);
      if (!def || st.status === 'closed') continue;

      const sType = def.serviceType;
      if (sType && providers[sType]) {
        providers[sType].push({
          building: b,
          def,
          radius: this.computeServiceRadiusTiles(def, sType),
          capacity: (def.serviceCapacity ?? def.capacity ?? 0) * st.efficiency
        });
      }

      if (def.supply?.transport) transportFleetSupply += def.supply.transport * st.efficiency;
      if (def.supply?.metro) metroFleetSupply += def.supply.metro * st.efficiency;
      if (def.supply?.rail) railFleetSupply += def.supply.rail * st.efficiency;
      if (sType === 'education') {
        totalSchoolCapacity += (def.serviceCapacity ?? def.capacity ?? 0) * st.efficiency;
      }
    }

    const totalTransportNeed = activePop * PER_RESIDENT_NEEDS.transport;
    const busFleetRatio = totalTransportNeed > 0
      ? Math.min(1, transportFleetSupply / totalTransportNeed)
      : 1;

    const metroNeeded = activePop >= SERVICE_THRESHOLDS.metro;
    const railNeeded = activePop >= SERVICE_THRESHOLDS.rail;
    const ambulanceNeeded = activePop >= SERVICE_THRESHOLDS.ambulance;
    const policeNeeded = activePop >= SERVICE_THRESHOLDS.police;
    const educationNeeded = activePop >= SERVICE_THRESHOLDS.education;
    const armyNeeded = activePop >= SERVICE_THRESHOLDS.army;

    // Школьники ~ 15% от активных жителей
    const estimatedStudents = Math.round(activePop * 0.15);
    const schoolSeatRatio = (!educationNeeded || estimatedStudents === 0)
      ? 1
      : Math.min(1, totalSchoolCapacity / estimatedStudents);

    this.serviceStats = {
      activePopulation: activePop,
      estimatedStudents,
      totalSchoolCapacity: Math.round(totalSchoolCapacity),
      busFleetRatio,
      metroFleetRatio: !metroNeeded || totalTransportNeed === 0 ? 1 : Math.min(1, metroFleetSupply / (totalTransportNeed * 0.5)),
      railFleetRatio: !railNeeded || totalTransportNeed === 0 ? 1 : Math.min(1, railFleetSupply / (totalTransportNeed * 0.5))
    };

    let happinessSum = 0;
    let residentialCount = 0;

    for (const b of map.buildings) {
      const def = GameRegistry.getBuilding(b.defId);
      const st = this.getOrCreateBuildingState(b.uid, def);
      const isRes = def?.category === 'residential' || (def?.residents || 0) > 0;
      if (!isRes || st.status === 'closed') continue;

      residentialCount += 1;
      const inParks = providers.parks.some(p => this.isBuildingInRadius(b, p.building, p.radius));
      const inBusStop = providers.transport.some(p => this.isBuildingInRadius(b, p.building, p.radius));
      const inAmbulance = !ambulanceNeeded || providers.ambulance.some(p => this.isBuildingInRadius(b, p.building, p.radius));
      const inPolice = !policeNeeded || providers.police.some(p => this.isBuildingInRadius(b, p.building, p.radius));
      const inSchool = !educationNeeded || providers.education.some(p => this.isBuildingInRadius(b, p.building, p.radius));
      const inMetro = !metroNeeded || providers.metro.some(p => this.isBuildingInRadius(b, p.building, p.radius));
      const inRail = !railNeeded || providers.rail.some(p => this.isBuildingInRadius(b, p.building, p.radius));
      const inArmy = !armyNeeded || providers.army.some(p => this.isBuildingInRadius(b, p.building, p.radius));

      st.serviceCoverage = {
        parks: inParks,
        transport: inBusStop && busFleetRatio >= 0.6,
        ambulance: inAmbulance,
        police: inPolice,
        education: inSchool && schoolSeatRatio >= 0.7,
        metro: inMetro,
        rail: inRail,
        army: inArmy
      };

      // Рассчитываем локальную радость дома (0..100%)
      let happy = 85;
      if (st.efficiency < 1) happy -= 25;
      if (!inParks) {
        happy -= 10;
        st.warnings.push('Нет парка рядом (радиус 5 кл.)');
      }
      if (!inBusStop || busFleetRatio < 0.6) {
        happy -= 12;
        st.warnings.push('Нехватка общественного транспорта');
      }
      if (!inAmbulance) {
        happy -= 14;
        st.warnings.push('Нет покрытия скорой помощи');
      }
      if (!inPolice) {
        happy -= 14;
        st.warnings.push('Нет покрытия милиции');
      }
      if (!inSchool || schoolSeatRatio < 0.7) {
        happy -= 12;
        st.warnings.push('Нехватка школ / мест для учеников');
      }
      if (!inMetro) {
        happy -= 10;
        st.warnings.push('Нет станции метро в радиусе');
      }
      if (!inRail) {
        happy -= 10;
        st.warnings.push('Нет ж/д станции в радиусе');
      }
      if (!inArmy) {
        happy -= 15;
        st.warnings.push('Недостаточная военная защита (нужна база)');
      }

      st.happiness = Math.max(0, Math.min(100, Math.round(happy)));
      happinessSum += st.happiness;
    }

    this.cityHappiness = residentialCount > 0
      ? Math.round(happinessSum / residentialCount)
      : 75;
  }

  exportState() {
    const nets = {};
    for (const key of Object.keys(this.layers)) {
      nets[key] = Array.from(this.layers[key]);
    }
    const bState = {};
    for (const [uid, val] of this.buildingState.entries()) {
      bState[uid] = val;
    }
    return {
      width: this.width,
      height: this.height,
      cityHappiness: this.cityHappiness,
      activePopulation: this.activePopulation,
      layers: nets,
      buildingState: bState
    };
  }

  importState(data) {
    if (!data) return;
    this.resize(data.width || this.width, data.height || this.height);
    this.cityHappiness = data.cityHappiness ?? 75;
    this.activePopulation = data.activePopulation ?? 0;
    if (data.layers) {
      for (const key of Object.keys(this.layers)) {
        if (Array.isArray(data.layers[key])) {
          this.layers[key] = new Uint8Array(data.layers[key]);
        }
      }
    }
    this.buildingState.clear();
    if (data.buildingState) {
      for (const [uid, val] of Object.entries(data.buildingState)) {
        this.buildingState.set(Number(uid), val);
      }
    }
  }
}
