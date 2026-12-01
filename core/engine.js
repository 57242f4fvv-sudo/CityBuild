export class GameEngine {
  constructor() {
    // 0 = пауза, 1 = 1x, 2 = 2x, 3 = 3x, 5 = 5x
    this.speed = 1;
    this.lastSpeedBeforePause = 1;

    // Длительность 1 игрового дня в реальных секундах на скорости 1x
    this.baseDaySeconds = 3.0;
    this.dayAccumulator = 0;

    // Календарь: 30 дней в месяце, 12 месяцев (360 дней) в году
    this.totalDays = 1;
    this.day = 1;     // 1..30
    this.month = 1;   // 1..12
    this.year = 1;    // 1..∞

    this.listeners = {
      onDay: [],
      onMonth: [],
      onYear: []
    };
  }

  on(eventName, fn) {
    if (this.listeners[eventName]) {
      this.listeners[eventName].push(fn);
    }
  }

  emit(eventName, payload) {
    const list = this.listeners[eventName] || [];
    for (const fn of list) {
      fn(payload);
    }
  }

  setSpeed(newSpeed) {
    if (newSpeed === 0) {
      if (this.speed !== 0) this.lastSpeedBeforePause = this.speed;
      this.speed = 0;
      return;
    }
    this.speed = newSpeed;
  }

  togglePause() {
    if (this.speed === 0) {
      this.speed = this.lastSpeedBeforePause || 1;
    } else {
      this.lastSpeedBeforePause = this.speed;
      this.speed = 0;
    }
  }

  advanceCalendar(days = 1) {
    for (let i = 0; i < days; i++) {
      this.totalDays += 1;
      this.day += 1;

      const isMonthEnd = this.day > 30;
      if (isMonthEnd) {
        this.day = 1;
        this.month += 1;
      }

      const isYearEnd = this.month > 12;
      if (isYearEnd) {
        this.month = 1;
        this.year += 1;
      }

      this.emit('onDay', {
        totalDays: this.totalDays,
        day: this.day,
        month: this.month,
        year: this.year,
        isMonthEnd,
        isYearEnd
      });

      if (isMonthEnd) {
        this.emit('onMonth', {
          totalDays: this.totalDays,
          month: this.month - 1 || 12,
          year: isYearEnd ? this.year - 1 : this.year
        });
      }

      if (isYearEnd) {
        this.emit('onYear', {
          totalDays: this.totalDays,
          year: this.year - 1
        });
      }
    }
  }

  update(dtSeconds) {
    if (this.speed <= 0) return;
    const safeDt = Math.min(dtSeconds, 0.25);
    this.dayAccumulator += safeDt * this.speed;

    while (this.dayAccumulator >= this.baseDaySeconds) {
      this.dayAccumulator -= this.baseDaySeconds;
      this.advanceCalendar(1);
    }
  }

  getDateLabel() {
    return `Год ${this.year}, Месяц ${this.month}, День ${this.day}`;
  }

  exportState() {
    return {
      speed: this.speed,
      totalDays: this.totalDays,
      day: this.day,
      month: this.month,
      year: this.year
    };
  }

  importState(data) {
    if (!data) return;
    this.speed = data.speed ?? 1;
    this.totalDays = data.totalDays ?? 1;
    this.day = data.day ?? 1;
    this.month = data.month ?? 1;
    this.year = data.year ?? 1;
    this.dayAccumulator = 0;
  }
}
