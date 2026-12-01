import { GameRegistry } from './registry.js';

export class EconomySystem {
  constructor(initialMoney = 50000) {
    this.money = initialMoney;
    this.lastDailyDelta = 0;
    this.warehouse = {};
    this.boughtUnprocessed = {};

    // Редактируемые коэффициенты баланса города
    this.config = {
      marketSaleDiscount: 0.05,          // -5% при продаже непереработанного купленного сырья
      houseBaseUpkeep: 10,               // базовая плата за весь дом в сутки
      housePerResidentUpkeep: 0.4,       // плата за каждого жителя дома в сутки
      houseTaxPerResident: 2.0,          // прибыль/налог с дома только за реально живущих людей
      storageBaseUpkeepPerUnit: 0.03,    // плата за размер/вместимость склада в сутки
      storageStoredUpkeepPerUnit: 0.08,  // плата за каждую единицу хранимого ресурса в сутки
      schoolEmptySeatUpkeep: 0.15,       // плата за пустое место в школе
      schoolStudentUpkeep: 0.35,         // плата за реального учащегося
      armyBaseUpkeep: 1200,              // ощутимое содержание военной базы в сутки
      armyPerSoldierUpkeep: 1.5          // содержание бойцов армии в сутки
    };

    this.marketPrices = {
      ore: 20,
      refined_ore: 38
    };
  }

  getResourcePrice(resourceId) {
    const regRes = GameRegistry.getResource?.(resourceId);
    if (regRes && typeof regRes.basePrice === 'number') {
      return regRes.basePrice;
    }
    return this.marketPrices[resourceId] ?? 10;
  }

  getWarehouseCapacity(map, utilitySystem) {
    let cap = 0;
    for (const b of map.buildings) {
      const def = GameRegistry.getBuilding(b.defId);
      const st = utilitySystem.getOrCreateBuildingState(b.uid, def);
      if (!def || st.status === 'closed' || !def.storage) continue;
      cap += (def.storage.capacity || 0) * st.efficiency;
    }
    return Math.floor(cap);
  }

  getWarehouseUsed() {
    let sum = 0;
    for (const amount of Object.values(this.warehouse)) {
      sum += amount || 0;
    }
    return sum;
  }

  addToWarehouse(resourceId, amount, { fromMarket = false } = {}) {
    if (amount <= 0) return 0;
    this.warehouse[resourceId] = (this.warehouse[resourceId] || 0) + amount;
    if (fromMarket) {
      this.boughtUnprocessed[resourceId] = (this.boughtUnprocessed[resourceId] || 0) + amount;
    }
    return amount;
  }

  buyResource(resourceId, amount, map, utilitySystem) {
    const qty = Math.max(0, Math.floor(amount));
    if (qty === 0) return { ok: false, reason: 'Количество должно быть больше 0' };

    const capacity = this.getWarehouseCapacity(map, utilitySystem);
    const used = this.getWarehouseUsed();
    const freeSpace = Math.max(0, capacity - used);

    if (freeSpace <= 0) {
      return { ok: false, reason: 'Нет свободного места на складе' };
    }

    const actualQty = Math.min(qty, freeSpace);
    const unitPrice = this.getResourcePrice(resourceId);
    const totalCost = actualQty * unitPrice;

    if (this.money < totalCost) {
      return { ok: false, reason: 'Недостаточно средств' };
    }

    this.money -= totalCost;
    this.addToWarehouse(resourceId, actualQty, { fromMarket: true });

    return {
      ok: true,
      bought: actualQty,
      spent: totalCost,
      truncatedByStorage: actualQty < qty
    };
  }

  sellResource(resourceId, amount) {
    const qty = Math.max(0, Math.floor(amount));
    const available = this.warehouse[resourceId] || 0;
    const sellQty = Math.min(qty, available);
    if (sellQty <= 0) return { ok: false, reason: 'Нет ресурса на складе' };

    const boughtPool = this.boughtUnprocessed[resourceId] || 0;
    const discountedQty = Math.min(sellQty, boughtPool);
    const normalQty = sellQty - discountedQty;

    const basePrice = this.getResourcePrice(resourceId);
    const salePrice = basePrice * (1 - this.config.marketSaleDiscount);

    const revenue = normalQty * basePrice + discountedQty * salePrice;

    this.warehouse[resourceId] = available - sellQty;
    this.boughtUnprocessed[resourceId] = Math.max(0, boughtPool - discountedQty);
    this.money += revenue;

    return {
      ok: true,
      sold: sellQty,
      revenue,
      discountedQty
    };
  }

  // Переселение жителей между домами и приток/отток из города по радости
  updatePopulationMigration(map, utilitySystem) {
    const houses = [];
    for (const b of map.buildings) {
      const def = GameRegistry.getBuilding(b.defId);
      const st = utilitySystem.getOrCreateBuildingState(b.uid, def);
      const isRes = def?.category === 'residential' || (def?.residents || 0) > 0;
      if (!isRes) continue;
      if (st.status === 'closed') {
        st.currentResidents = 0;
        continue;
      }
      const maxCap = Math.round((def.residents || 0) * st.efficiency);
      if (st.currentResidents > maxCap) {
        st.currentResidents = maxCap;
      }
      houses.push({ building: b, def, state: st, maxCap });
    }

    // 1. Внутригородской переезд: из домов с радостью < 55% люди переезжают в дома с радостью >= 70%
    let movingPool = 0;
    for (const h of houses) {
      if (h.state.happiness < 55 && h.state.currentResidents > 0) {
        const leave = Math.max(1, Math.ceil(h.state.currentResidents * 0.05));
        const actualLeave = Math.min(h.state.currentResidents, leave);
        h.state.currentResidents -= actualLeave;
        movingPool += actualLeave;
      }
    }

    const attractiveHouses = houses
      .filter(h => h.state.happiness >= 70 && h.state.currentResidents < h.maxCap)
      .sort((a, b) => b.state.happiness - a.state.happiness);

    for (const h of attractiveHouses) {
      if (movingPool <= 0) break;
      const space = h.maxCap - h.state.currentResidents;
      const settled = Math.min(space, movingPool);
      h.state.currentResidents += settled;
      movingPool -= settled;
    }
    // Кто не нашёл благополучный дом в городе — уезжает из города

    // 2. Внешний приток или отток жителей в зависимости от радости конкретного дома
    for (const h of houses) {
      if (h.state.happiness >= 65 && h.state.currentResidents < h.maxCap) {
        const growthRate = h.state.happiness >= 80 ? 0.06 : 0.03;
        const arrive = Math.max(1, Math.ceil(h.maxCap * growthRate));
        h.state.currentResidents = Math.min(h.maxCap, h.state.currentResidents + arrive);
      } else if (h.state.happiness < 45 && h.state.currentResidents > 0) {
        const out = Math.max(1, Math.ceil(h.state.currentResidents * 0.04));
        h.state.currentResidents = Math.max(0, h.state.currentResidents - out);
      }
    }
  }

  getBuildingStats(building, utilitySystem, context = {}) {
    const def = GameRegistry.getBuilding(building.defId) || {};
    const st = utilitySystem.getOrCreateBuildingState(building.uid, def);
    const eff = st.status === 'closed' ? 0 : st.efficiency;

    const maxResidents = def.residents || 0;
    const maxJobs = def.jobs || 0;

    const isResidential = def.category === 'residential' || maxResidents > 0;
    const isStorage = Boolean(def.storage);

    const activeResidents = isResidential
      ? (st.status === 'closed' ? 0 : Math.min(Math.round(maxResidents * eff), st.currentResidents ?? 0))
      : 0;
    const activeJobs = Math.round(maxJobs * eff);

    let upkeep = 0;
    let income = 0;

    if (isResidential) {
      const houseBase = def.houseUpkeep ?? this.config.houseBaseUpkeep;
      const perResidentUpkeep = def.residentUpkeep ?? this.config.housePerResidentUpkeep;
      const perResidentIncome = def.residentIncome ?? this.config.houseTaxPerResident;

      upkeep = st.status === 'closed'
        ? 0
        : houseBase + activeResidents * perResidentUpkeep;
      income = activeResidents * perResidentIncome;
    } else if (isStorage) {
      const cap = (def.storage.capacity || 0) * eff;
      const storedTotal = context.totalStored ?? this.getWarehouseUsed();
      const storedShare = context.storedShare ?? (
        this.getWarehouseUsed() > 0 ? storedTotal / this.getWarehouseUsed() : 0
      );
      const storedInThis = Math.round(storedTotal * storedShare);

      const sizeRate = def.storage.sizeUpkeepRate ?? this.config.storageBaseUpkeepPerUnit;
      const itemRate = def.storage.itemUpkeepRate ?? this.config.storageStoredUpkeepPerUnit;

      upkeep = cap * sizeRate + storedInThis * itemRate;
    } else if (def.serviceType === 'education') {
      const schoolCap = Math.round((def.serviceCapacity ?? def.capacity ?? 0) * eff);
      const students = Math.min(schoolCap, utilitySystem.serviceStats?.estimatedStudents ?? 0);
      const emptySeats = Math.max(0, schoolCap - students);
      upkeep = st.status === 'closed'
        ? 0
        : (def.upkeep || 0) * eff +
          students * this.config.schoolStudentUpkeep +
          emptySeats * this.config.schoolEmptySeatUpkeep;
    } else if (def.serviceType === 'army') {
      const pop = utilitySystem.activePopulation || 0;
      const soldiers = Math.round(pop * 0.01); // 1% от населения в составе гарнизона
      upkeep = st.status === 'closed'
        ? 0
        : (def.upkeep ?? this.config.armyBaseUpkeep) * eff +
          soldiers * this.config.armyPerSoldierUpkeep;
    } else {
      // Станции сетей, остановки, парки, полиция, скорая, коммерция и промышленность
      upkeep = (def.upkeep || 0) * eff;
      if (typeof def.calcProfit === 'function') {
        income = def.calcProfit({
          building,
          def,
          state: st,
          efficiency: eff,
          economy: this,
          ...context
        }) || 0;
      } else if (def.category === 'commercial' || def.category === 'industry') {
        income = (def.baseIncome || 0) * eff;
      }
    }

    const netProfit = Math.round(income - upkeep);
    const needs = utilitySystem.getBuildingNeeds(building, def, st);

    return {
      uid: building.uid,
      defId: building.defId,
      name: def.name || building.defId,
      category: def.category || 'general',
      status: st.status,
      efficiency: eff,
      happiness: st.happiness,
      daysLowSupply: st.daysLowSupply,
      warnings: [...st.warnings],
      needs,
      supply: def.supply || {},
      residents: { active: activeResidents, max: maxResidents },
      workers: { active: activeJobs, max: maxJobs },
      income: Math.round(income),
      upkeep: Math.round(upkeep),
      netProfit
    };
  }

  evaluateDay(map, utilitySystem, world) {
    // Сначала обновляем переселение жителей по итогам радости
    this.updatePopulationMigration(map, utilitySystem);

    let dailyDelta = 0;

    const storageBuildings = map.buildings.filter(b => {
      const def = GameRegistry.getBuilding(b.defId);
      const st = utilitySystem.getOrCreateBuildingState(b.uid, def);
      return def?.storage && st.status !== 'closed';
    });

    const totalStorageCap = storageBuildings.reduce((acc, b) => {
      const def = GameRegistry.getBuilding(b.defId);
      const st = utilitySystem.getOrCreateBuildingState(b.uid, def);
      return acc + (def.storage.capacity || 0) * st.efficiency;
    }, 0);

    const totalStored = this.getWarehouseUsed();

    for (const b of map.buildings) {
      const def = GameRegistry.getBuilding(b.defId);
      const st = utilitySystem.getOrCreateBuildingState(b.uid, def);
      if (!def) continue;

      let storedShare = 0;
      if (def.storage && totalStorageCap > 0 && st.status !== 'closed') {
        storedShare = ((def.storage.capacity || 0) * st.efficiency) / totalStorageCap;
      }

      const stats = this.getBuildingStats(b, utilitySystem, {
        world,
        totalStored,
        storedShare
      });

      dailyDelta += stats.netProfit;

      if (st.status === 'closed' || stats.efficiency <= 0) continue;

      // Добыча руды на рудном слое
      if (def.extractor && world?.deposits) {
        const { resource, depositType, amount = 10 } = def.extractor;
        const hasDeposit = b.cells.some(c => {
          const idx = (b.y + c.y) * world.width + (b.x + c.x);
          return !depositType || world.deposits[idx] === depositType;
        });

        if (hasDeposit) {
          const produced = Math.floor(amount * stats.efficiency);
          const cap = this.getWarehouseCapacity(map, utilitySystem);
          const free = Math.max(0, cap - this.getWarehouseUsed());
          this.addToWarehouse(resource, Math.min(produced, free), { fromMarket: false });
        }
      }

      // Переработка сырья
      if (def.refinery) {
        const { input, inputAmount = 5, output, outputAmount = 5 } = def.refinery;
        const needIn = stats.efficiency >= 1
          ? inputAmount
          : Math.max(1, Math.floor(inputAmount * stats.efficiency));

        if ((this.warehouse[input] || 0) >= needIn) {
          this.warehouse[input] -= needIn;
          if (this.boughtUnprocessed[input]) {
            this.boughtUnprocessed[input] = Math.max(0, this.boughtUnprocessed[input] - needIn);
          }

          const outQty = Math.max(1, Math.round(outputAmount * stats.efficiency));
          const cap = this.getWarehouseCapacity(map, utilitySystem);
          const free = Math.max(0, cap - this.getWarehouseUsed());
          this.addToWarehouse(output, Math.min(outQty, free), { fromMarket: false });
        }
      }
    }

    this.money = Math.round((this.money + dailyDelta) * 100) / 100;
    this.lastDailyDelta = dailyDelta;
    return dailyDelta;
  }

  exportState() {
    return {
      money: this.money,
      lastDailyDelta: this.lastDailyDelta,
      warehouse: { ...this.warehouse },
      boughtUnprocessed: { ...this.boughtUnprocessed }
    };
  }

  importState(data) {
    if (!data) return;
    this.money = data.money ?? 50000;
    this.lastDailyDelta = data.lastDailyDelta ?? 0;
    this.warehouse = { ...(data.warehouse || {}) };
    this.boughtUnprocessed = { ...(data.boughtUnprocessed || {}) };
  }
}
