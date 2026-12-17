import { DEFAULT_CONFIG } from './config.js';
import { DetailingCarScene as RealisticCarScene } from './car3d.js';

const USE_CLASSIC_3D = new URLSearchParams(window.location.search).get('mode') === 'classic';

const STORAGE_KEYS = {
  CONFIG: 'gran_detailing_config_v1',
  BOOKINGS: 'gran_detailing_bookings_v1',
  MY_BOOKING_ID: 'gran_detailing_my_booking_v1',
  POLISH_UNLOCKED: 'gran_detailing_polish_won_v1'
};

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function formatMoney(amount) {
  const rounded = Math.max(0, Math.round(amount));
  return rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ₽';
}

function roundTo50(val) {
  return Math.round(val / 50) * 50;
}

function formatDuration(hours) {
  if (hours <= 0) return '0 ч';
  const h = Math.round(hours * 2) / 2;
  const hStr = Number.isInteger(h) ? String(h) : h.toFixed(1);
  if (h <= 7) return `~${hStr} ч (в день визита)`;
  if (h <= 14) return `~${hStr} ч (1–2 дня)`;
  if (h <= 24) return `~${hStr} ч (2 дня)`;
  return `~${hStr} ч (3 дня)`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Интерактивный 2D-симулятор полировки капота крупным планом («Отполируй капот пальцем за скидку 10%»)
 */
class HoodPolishInteractive {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = canvas.width;
    this.height = canvas.height;
    this.onProgress = options.onProgress || (() => {});
    this.onComplete = options.onComplete || (() => {});

    this.paintHex = options.paintHex || '#214F94';

    this.glossCanvas = document.createElement('canvas');
    this.glossCanvas.width = this.width;
    this.glossCanvas.height = this.height;

    this.matteCanvas = document.createElement('canvas');
    this.matteCanvas.width = this.width;
    this.matteCanvas.height = this.height;

    this.gridCols = 34;
    this.gridRows = 24;
    this.clearedGrid = new Uint8Array(this.gridCols * this.gridRows);
    this.progress = 0;
    this.completed = false;

    this.isPointerDown = false;
    this.pointerPos = { x: this.width * 0.5, y: this.height * 0.54 };
    this.prevPos = null;
    this.padAngle = 0;
    this.hasInteracted = false;
    this.sparkles = [];

    this.buildGlossLayer();
    this.buildMatteSwirlLayer();
    this.bindEvents();
    this.renderFrame();
  }

  setPaintHex(hex) {
    this.paintHex = hex;
    this.buildGlossLayer();
    this.renderFrame();
  }

  buildGlossLayer() {
    const ctx = this.glossCanvas.getContext('2d');
    const w = this.width;
    const h = this.height;

    // Глубокий керамический металлик капота
    const baseColor = this.paintHex;
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.36, 30, w * 0.5, h * 0.52, w * 0.72);
    grad.addColorStop(0, this.lightenHex(baseColor, 44));
    grad.addColorStop(0.48, baseColor);
    grad.addColorStop(1, this.lightenHex(baseColor, -26));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Металлик-зерно в глубине лака
    for (let i = 0; i < 420; i++) {
      const fx = (Math.sin(i * 78.233) * 0.5 + 0.5) * w;
      const fy = (Math.sin(i * 41.167 + 1.7) * 0.5 + 0.5) * h;
      const alpha = 0.06 + (i % 5) * 0.025;
      ctx.fillStyle = `rgba(210, 232, 255, ${alpha})`;
      ctx.fillRect(fx, fy, 1.6, 1.6);
    }

    // Силовые рёбра капота (power dome)
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(w * 0.24, h * 0.04);
    ctx.quadraticCurveTo(w * 0.27, h * 0.52, w * 0.31, h * 0.95);
    ctx.moveTo(w * 0.76, h * 0.04);
    ctx.quadraticCurveTo(w * 0.73, h * 0.52, w * 0.69, h * 0.95);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(w * 0.07, h * 0.06);
    ctx.quadraticCurveTo(w * 0.09, h * 0.54, w * 0.14, h * 0.96);
    ctx.moveTo(w * 0.93, h * 0.06);
    ctx.quadraticCurveTo(w * 0.91, h * 0.54, w * 0.86, h * 0.96);
    ctx.stroke();
    ctx.restore();

    // Зеркальное отражение потолочных LED-сот детейлинг-бокса в отполированном лаке!
    ctx.save();
    ctx.shadowColor = 'rgba(220, 242, 255, 0.92)';
    ctx.shadowBlur = 18;
    ctx.strokeStyle = 'rgba(248, 252, 255, 0.94)';
    ctx.lineWidth = 5.5;

    // Внешние световые рельсы потолка
    ctx.beginPath();
    ctx.moveTo(w * 0.21, h * 0.12);
    ctx.lineTo(w * 0.26, h * 0.88);
    ctx.moveTo(w * 0.79, h * 0.12);
    ctx.lineTo(w * 0.74, h * 0.88);
    ctx.stroke();

    // Два ярких гексагона светового туннеля в центре капота
    this.strokeHexagon(ctx, w * 0.5, h * 0.36, 72, 46);
    this.strokeHexagon(ctx, w * 0.5, h * 0.64, 68, 44);

    // Янтарный инспекционный блик
    ctx.shadowColor = 'rgba(245, 165, 36, 0.85)';
    ctx.strokeStyle = 'rgba(255, 196, 82, 0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.10);
    ctx.lineTo(w * 0.5, h * 0.90);
    ctx.stroke();
    ctx.restore();

    // Плашка «Керамика 9H» в нижнем углу чистого слоя
    ctx.fillStyle = 'rgba(16, 22, 30, 0.76)';
    ctx.fillRect(16, h - 42, 256, 28);
    ctx.fillStyle = '#9ef0c0';
    ctx.font = '700 12.5px sans-serif';
    ctx.fillText('ПОСЛЕ: ЗЕРКАЛЬНЫЙ ЛАК + КЕРАМИКА', 26, h - 24);
  }

  strokeHexagon(ctx, cx, cy, rx, ry) {
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2 - Math.PI / 6;
      const px = cx + Math.cos(ang) * rx;
      const py = cy + Math.sin(ang) * ry;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }

  buildMatteSwirlLayer() {
    const ctx = this.matteCanvas.getContext('2d');
    const w = this.width;
    const h = this.height;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);

    // Мутный окисленный налёт и заматованный лак
    const hazeGrad = ctx.createLinearGradient(0, 0, w, h);
    hazeGrad.addColorStop(0, 'rgba(92, 104, 120, 0.93)');
    hazeGrad.addColorStop(0.5, 'rgba(110, 122, 138, 0.91)');
    hazeGrad.addColorStop(1, 'rgba(82, 94, 110, 0.94)');
    ctx.fillStyle = hazeGrad;
    ctx.fillRect(0, 0, w, h);

    // Расплывчатое мутное пятно света на необработанном лаке
    const dullSpot = ctx.createRadialGradient(w * 0.5, h * 0.48, 12, w * 0.5, h * 0.48, 210);
    dullSpot.addColorStop(0, 'rgba(232, 238, 246, 0.46)');
    dullSpot.addColorStop(0.55, 'rgba(195, 206, 220, 0.18)');
    dullSpot.addColorStop(1, 'rgba(120, 132, 148, 0)');
    ctx.fillStyle = dullSpot;
    ctx.fillRect(0, 0, w, h);

    // Концентрическая «паутинка» голограмм и микроцарапин от моек
    ctx.save();
    for (let i = 0; i < 290; i++) {
      const r = 18 + ((i * 19) % 270);
      const a0 = (i * 1.37) % (Math.PI * 2);
      const span = 0.26 + (i % 7) * 0.08;
      const cx = w * 0.5 + Math.sin(i * 3.1) * 34;
      const cy = h * 0.48 + Math.cos(i * 2.7) * 26;
      ctx.strokeStyle = `rgba(236, 242, 250, ${0.14 + (i % 4) * 0.055})`;
      ctx.lineWidth = 0.9 + (i % 2) * 0.45;
      ctx.beginPath();
      ctx.arc(cx, cy, r, a0, a0 + span);
      ctx.stroke();
    }

    // Прямые продольные риски от песка и щёток
    for (let j = 0; j < 95; j++) {
      const x1 = ((j * 73) % w);
      const y1 = ((j * 53) % h);
      const len = 26 + (j % 5) * 16;
      const ang = ((j * 0.61) % 1.2) - 0.6;
      ctx.strokeStyle = 'rgba(230, 236, 244, 0.22)';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 + Math.cos(ang) * len, y1 + Math.sin(ang) * len);
      ctx.stroke();
    }
    ctx.restore();

    // Метка на матовом слое (стирается машинкой!)
    ctx.fillStyle = 'rgba(20, 25, 33, 0.78)';
    ctx.fillRect(16, 16, 298, 28);
    ctx.fillStyle = '#fbbf24';
    ctx.font = '700 12.5px sans-serif';
    ctx.fillText('ДО: МАТОВЫЙ НАЛЁТ И ПАУТИНКА РИСОК', 26, 34);
  }

  lightenHex(hex, delta) {
    const clean = hex.replace('#', '');
    const num = parseInt(clean, 16);
    const r = Math.max(0, Math.min(255, ((num >> 16) & 255) + delta));
    const g = Math.max(0, Math.min(255, ((num >> 8) & 255) + delta));
    const b = Math.max(0, Math.min(255, (num & 255) + delta));
    return `rgb(${r}, ${g}, ${b})`;
  }

  reset() {
    this.clearedGrid.fill(0);
    this.progress = 0;
    this.completed = false;
    this.hasInteracted = false;
    this.sparkles = [];
    this.buildMatteSwirlLayer();
    this.onProgress(0);
    this.renderFrame();
  }

  getCanvasCoords(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.width / Math.max(rect.width, 1);
    const scaleY = this.height / Math.max(rect.height, 1);
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  }

  bindEvents() {
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.canvas.setPointerCapture?.(e.pointerId);
      this.isPointerDown = true;
      this.hasInteracted = true;
      const pt = this.getCanvasCoords(e.clientX, e.clientY);
      this.prevPos = pt;
      this.pointerPos = pt;
      this.polishAt(pt.x, pt.y);
      this.renderFrame();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.isPointerDown) return;
      e.preventDefault();
      const pt = this.getCanvasCoords(e.clientX, e.clientY);
      this.strokeBetween(this.prevPos || pt, pt);
      this.prevPos = pt;
      this.pointerPos = pt;
      this.renderFrame();
    });

    const endStroke = () => {
      this.isPointerDown = false;
      this.prevPos = null;
      this.renderFrame();
    };
    this.canvas.addEventListener('pointerup', endStroke);
    this.canvas.addEventListener('pointercancel', endStroke);
  }

  strokeBetween(p0, p1) {
    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const steps = Math.max(1, Math.ceil(dist / 14));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      this.polishAt(p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t);
    }
  }

  polishAt(x, y) {
    const radius = 64;
    this.padAngle += 0.48;
    const mCtx = this.matteCanvas.getContext('2d');
    mCtx.save();
    mCtx.globalCompositeOperation = 'destination-out';
    const brush = mCtx.createRadialGradient(x, y, radius * 0.25, x, y, radius);
    brush.addColorStop(0, 'rgba(0, 0, 0, 0.98)');
    brush.addColorStop(0.65, 'rgba(0, 0, 0, 0.78)');
    brush.addColorStop(1, 'rgba(0, 0, 0, 0)');
    mCtx.fillStyle = brush;
    mCtx.beginPath();
    mCtx.arc(x, y, radius, 0, Math.PI * 2);
    mCtx.fill();
    mCtx.restore();

    // Блики свежего глянца за кругом
    if (this.sparkles.length < 28) {
      this.sparkles.push({
        x: x + (Math.random() - 0.5) * 64,
        y: y + (Math.random() - 0.5) * 64,
        life: 1.0
      });
    }

    // Обновляем сетку покрытия центральной рабочей зоны капота
    const padX = this.width * 0.07;
    const padY = this.height * 0.07;
    const usableW = this.width - padX * 2;
    const usableH = this.height - padY * 2;
    const effectiveR = radius * 0.78;

    let clearedCount = 0;
    const totalCells = this.gridCols * this.gridRows;

    for (let r = 0; r < this.gridRows; r++) {
      const cy = padY + ((r + 0.5) / this.gridRows) * usableH;
      for (let c = 0; c < this.gridCols; c++) {
        const idx = r * this.gridCols + c;
        if (!this.clearedGrid[idx]) {
          const cx = padX + ((c + 0.5) / this.gridCols) * usableW;
          if (Math.hypot(cx - x, cy - y) <= effectiveR) {
            this.clearedGrid[idx] = 1;
          }
        }
        if (this.clearedGrid[idx]) clearedCount++;
      }
    }

    // При очистке 76% площади доводим до 100% и убираем микроостатки по углам
    const rawRatio = clearedCount / totalCells;
    const normalized = Math.min(100, Math.round((rawRatio / 0.76) * 100));

    if (normalized !== this.progress) {
      this.progress = normalized;
      this.onProgress(this.progress);
    }

    if (this.progress >= 100 && !this.completed) {
      this.completed = true;
      const mCtxFull = this.matteCanvas.getContext('2d');
      mCtxFull.clearRect(0, 0, this.width, this.height);
      this.onComplete();
    }
  }

  renderFrame() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Нижний зеркальный слой капота
    ctx.drawImage(this.glossCanvas, 0, 0);

    // 2. Верхний стираемый слой матового налёта и царапин
    ctx.drawImage(this.matteCanvas, 0, 0);

    // 3. Микро-блики вдоль следа полировки
    for (let i = this.sparkles.length - 1; i >= 0; i--) {
      const sp = this.sparkles[i];
      ctx.fillStyle = `rgba(255, 248, 220, ${sp.life * 0.85})`;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
      sp.life -= 0.12;
      if (sp.life <= 0) this.sparkles.splice(i, 1);
    }

    // 4. Визуальный круг эксцентриковой полировальной машинки
    if (!this.completed) {
      const px = this.pointerPos.x;
      const py = this.pointerPos.y;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(this.padAngle);

      // Мягкий поролоновый полировальный диск
      ctx.strokeStyle = 'rgba(245, 165, 36, 0.92)';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(245, 165, 36, 0.14)';
      ctx.beginPath();
      ctx.arc(0, 0, 48, 0, Math.PI * 2);
      ctx.fill();

      // Опорная тарелка эксцентрика с метками вращения
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#141922';
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (!this.hasInteracted) {
        ctx.save();
        ctx.fillStyle = 'rgba(16, 20, 28, 0.86)';
        const bw = 274;
        const bh = 36;
        ctx.fillRect(px - bw / 2, py + 64, bw, bh);
        ctx.strokeStyle = 'rgba(245, 165, 36, 0.7)';
        ctx.strokeRect(px - bw / 2, py + 64, bw, bh);
        ctx.fillStyle = '#fff5de';
        ctx.font = '700 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Проведите пальцем или мышкой', px, py + 86);
        ctx.restore();
      }
    }
  }
}

/* ================= ОСНОВНОЕ ПРИЛОЖЕНИЕ ================= */

const state = {
  config: loadConfig(),
  selectedZones: new Set(['hood', 'front_bumper', 'fenders', 'headlights', 'mirrors']),
  customZones: [],
  addZoneDrawerOpen: false,
  selectedServices: new Set(['ppf']),
  rareServicesExpanded: false,
  selectedClassId: 'sedan',
  selectedPaintId: 'sapphire',
  polishUnlocked: localStorage.getItem(STORAGE_KEYS.POLISH_UNLOCKED) === '1',
  uploadedPhotoDataUrl: null,
  uploadedPhotoName: '',
  bookings: loadBookings(),
  myBookingId: localStorage.getItem(STORAGE_KEYS.MY_BOOKING_ID) || null,
  cabinetUnlocked: false
};

let carScene = null;
let hoodPolisher = null;
let toastTimer = null;

function mergeServicesConfig(savedServices) {
  const defaults = deepClone(DEFAULT_CONFIG.services);
  if (!Array.isArray(savedServices) || !savedServices.length) return defaults;

  const defaultById = new Map(defaults.map((s) => [s.id, s]));
  const merged = savedServices.map((srv) => {
    const def = defaultById.get(srv.id);
    return {
      ...(def || {}),
      ...srv,
      popular: typeof srv.popular === 'boolean' ? srv.popular : (def ? def.popular !== false : true)
    };
  });

  const existingIds = new Set(merged.map((s) => s.id));
  for (const def of defaults) {
    if (!existingIds.has(def.id)) {
      merged.push(def);
    }
  }
  return merged;
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CONFIG);
    if (!raw) return deepClone(DEFAULT_CONFIG);
    const parsed = JSON.parse(raw);
    return {
      ...deepClone(DEFAULT_CONFIG),
      ...parsed,
      studio: { ...DEFAULT_CONFIG.studio, ...(parsed.studio || {}) },
      legal152FZ: { ...DEFAULT_CONFIG.legal152FZ, ...(parsed.legal152FZ || {}) },
      promo: { ...DEFAULT_CONFIG.promo, ...(parsed.promo || {}) },
      carClasses: parsed.carClasses || deepClone(DEFAULT_CONFIG.carClasses),
      services: mergeServicesConfig(parsed.services),
      zones: parsed.zones || deepClone(DEFAULT_CONFIG.zones),
      extraZonePresets: Array.isArray(parsed.extraZonePresets) && parsed.extraZonePresets.length
        ? parsed.extraZonePresets
        : deepClone(DEFAULT_CONFIG.extraZonePresets)
    };
  } catch {
    return deepClone(DEFAULT_CONFIG);
  }
}

function saveConfig() {
  try {
    localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(state.config));
  } catch {
    // Игнорируем переполнение хранилища
  }
}

function loadBookings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.BOOKINGS);
    if (!raw) return deepClone(DEFAULT_CONFIG.demoBookings);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : deepClone(DEFAULT_CONFIG.demoBookings);
  } catch {
    return deepClone(DEFAULT_CONFIG.demoBookings);
  }
}

function saveBookings() {
  try {
    localStorage.setItem(STORAGE_KEYS.BOOKINGS, JSON.stringify(state.bookings));
  } catch {
    // Без падения при ограничении квоты
  }
}

function showToast(text) {
  const el = document.getElementById('appToast');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2900);
}

/**
 * Расчёт итоговой сметы и длительности работ по выбранным зонам, услугам, классу и скидке
 */
function calculateEstimate() {
  const cfg = state.config;
  const carClass = cfg.carClasses.find((c) => c.id === state.selectedClassId) || cfg.carClasses[0];
  const activeServices = cfg.services.filter((s) => state.selectedServices.has(s.id));
  const allZones = [...cfg.zones, ...state.customZones];
  const activeZones = allZones.filter((z) => state.selectedZones.has(z.id));

  const lines = [];
  let subtotal = 0;
  let totalHours = 0;
  let hasCustomEstimateNote = false;

  const zoneServices = activeServices.filter((s) => s.mode === 'zones');
  const packageServices = activeServices.filter(
    (s) => s.mode === 'interior_package' || s.mode === 'fixed_package'
  );

  // 1. Зональные услуги (PPF, Полировка + керамика, Антихром / тонировка)
  if (zoneServices.length > 0 && activeZones.length > 0) {
    for (const zone of activeZones) {
      if (zone.isFreeText) {
        lines.push({ name: `${zone.name} (своя зона)`, price: 0, priceText: 'По осмотру' });
        hasCustomEstimateNote = true;
        continue;
      }

      let zoneSum = 0;
      let zoneHrs = 0;

      for (const srv of zoneServices) {
        const factor = zone.exterior ? srv.rateMultiplier : (srv.interiorFactor ?? 0.45);
        zoneSum += roundTo50(zone.basePrice * factor * carClass.priceMultiplier);
        zoneHrs += zone.hours * srv.timeMultiplier * carClass.timeMultiplier;
      }

      if (zoneSum > 0) {
        const label = zoneServices.length === 1
          ? zone.name
          : `${zone.name} (${zoneServices.map((s) => s.shortName).join(' + ')})`;
        lines.push({ name: label, price: zoneSum });
        subtotal += zoneSum;
        totalHours += zoneHrs;
      }
    }

    // Базовый сбор за молдинги для Антихрома, если выбрано мало мелких зон
    for (const srv of zoneServices) {
      if (srv.minBaseFee) {
        const fee = roundTo50(srv.minBaseFee * carClass.priceMultiplier);
        lines.push({ name: `${srv.shortName}: подготовка молдингов`, price: fee });
        subtotal += fee;
        totalHours += 1.0;
      }
    }
  } else if (activeZones.length > 0 && packageServices.length > 0) {
    for (const zone of activeZones) {
      if (zone.isFreeText) {
        lines.push({ name: `${zone.name} (своя зона)`, price: 0, priceText: 'По осмотру' });
        hasCustomEstimateNote = true;
      } else if (zone.isCustom) {
        lines.push({ name: zone.name, price: 0, priceText: 'В заявке' });
      }
    }
  }

  // 2. Пакетные услуги (химчистка салона и дополнительные услуги бокса)
  for (const pkg of packageServices) {
    const pkgPrice = roundTo50((pkg.packageBasePrice || 0) * carClass.priceMultiplier);
    const pkgHours = (pkg.packageHours || 2) * carClass.timeMultiplier;
    const pkgLabel = pkg.mode === 'interior_package'
      ? `${pkg.name} (полный цикл + озонация)`
      : pkg.name;
    lines.push({ name: pkgLabel, price: pkgPrice });
    subtotal += pkgPrice;
    totalHours += pkgHours;
  }

  const discountPercent = state.polishUnlocked ? Number(cfg.promo.discountPercent || 0) : 0;
  const discountAmount = discountPercent > 0 ? roundTo50((subtotal * discountPercent) / 100) : 0;
  const finalTotal = Math.max(0, subtotal - discountAmount);

  return {
    carClass,
    activeServices,
    activeZones,
    lines,
    subtotal,
    discountPercent,
    discountAmount,
    finalTotal,
    totalHours,
    hasCustomEstimateNote,
    durationText: formatDuration(totalHours)
  };
}

/* ================= РЕНДЕР ИНТЕРФЕЙСА КЛИЕНТА ================= */

function renderStudioBranding() {
  const { studio, promo } = state.config;
  document.title = `${studio.name} · 3D-расчёт и запись`;
  document.getElementById('uiStudioName').textContent = studio.name;
  document.getElementById('uiStudioAddress').textContent = studio.address;
  document.getElementById('uiStudioPhoneText').textContent = studio.phone;

  const cleanHref = 'tel:' + studio.phone.replace(/[^\d+]/g, '');
  document.getElementById('uiStudioPhoneLink').setAttribute('href', cleanHref);
  document.getElementById('uiBookingsCount').textContent = String(state.bookings.length);

  // Промо-карточка полировки капота
  const card = document.getElementById('polishPromoCard');
  const badge = document.getElementById('polishCardBadge');
  const activeCode = document.getElementById('polishActiveCode');
  const title = document.getElementById('polishCardTitle');
  const btnText = document.getElementById('btnOpenPolishText');
  const miniBtn = document.getElementById('btnMobilePolishQuick');

  const pct = promo.discountPercent;
  miniBtn.textContent = `−${pct}%`;

  if (state.polishUnlocked) {
    card.classList.add('is-unlocked');
    badge.textContent = `Бонус открыт · −${pct}%`;
    activeCode.textContent = `Скидка −${pct}% (${promo.promoCode}) в смете`;
    activeCode.hidden = false;
    title.textContent = `Капот отполирован: скидка ${pct}% уже учтена`;
    btnText.textContent = 'Повторить полировку';
  } else {
    card.classList.remove('is-unlocked');
    badge.textContent = `Интерактив · −${pct}%`;
    activeCode.hidden = true;
    title.textContent = `Отполируй капот пальцем за скидку ${pct}%`;
    btnText.textContent = 'Отполировать капот';
  }
}

function renderCarClassesAndPaints() {
  const classWrap = document.getElementById('carClassSwitcher');
  classWrap.innerHTML = state.config.carClasses.map((cls) => {
    const active = cls.id === state.selectedClassId ? 'is-active' : '';
    return `<button type="button" class="class-btn ${active}" data-class-id="${escapeHtml(cls.id)}">${escapeHtml(cls.name)}</button>`;
  }).join('');

  classWrap.querySelectorAll('[data-class-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-class-id');
      state.selectedClassId = id;
      const cls = state.config.carClasses.find((c) => c.id === id);
      if (carScene && cls) {
        if (typeof carScene.setCarClass === 'function') {
          carScene.setCarClass(id);
        } else {
          carScene.setCarClassVisual(cls.visual);
        }
      }
      renderCarClassesAndPaints();
      renderEstimate();
    });
  });

  const paintWrap = document.getElementById('paintColorSwitcher');
  paintWrap.innerHTML = state.config.paintColors.map((p) => {
    const active = p.id === state.selectedPaintId ? 'is-active' : '';
    return `<button type="button" class="paint-dot ${active}" style="background:${escapeHtml(p.hex)}" data-paint-id="${escapeHtml(p.id)}" title="Цвет кузова: ${escapeHtml(p.name)}" aria-label="Цвет кузова ${escapeHtml(p.name)}"></button>`;
  }).join('');

  paintWrap.querySelectorAll('[data-paint-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-paint-id');
      const paint = state.config.paintColors.find((p) => p.id === id);
      if (!paint) return;
      state.selectedPaintId = id;
      if (carScene) carScene.setPaintColor(paint.hex);
      if (hoodPolisher) hoodPolisher.setPaintHex(paint.hex);
      renderCarClassesAndPaints();
    });
  });
}

function renderZoneControls() {
  const presetsWrap = document.getElementById('presetButtons');
  presetsWrap.innerHTML = state.config.presets.map((pr) => {
    const isExactMatch = pr.zones.length > 0 &&
      pr.zones.length === state.selectedZones.size &&
      pr.zones.every((z) => state.selectedZones.has(z));
    const activeClass = isExactMatch ? 'is-active' : '';
    return `<button type="button" class="preset-btn ${activeClass}" data-preset-id="${escapeHtml(pr.id)}">${escapeHtml(pr.name)}</button>`;
  }).join('');

  presetsWrap.querySelectorAll('[data-preset-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pr = state.config.presets.find((p) => p.id === btn.getAttribute('data-preset-id'));
      if (!pr) return;
      state.selectedZones = new Set(pr.zones);
      if (pr.id === 'clear') {
        state.customZones = [];
      } else {
        for (const cz of state.customZones) {
          state.selectedZones.add(cz.id);
        }
      }
      if (carScene) carScene.setSelectedZones(state.selectedZones);
      renderZoneControls();
      renderEstimate();
    });
  });

  const chipsWrap = document.getElementById('zoneChipsContainer');
  const baseChipsHtml = state.config.zones.map((z) => {
    const selected = state.selectedZones.has(z.id) ? 'is-selected' : '';
    return `
      <button type="button" class="zone-chip ${selected}" data-zone-chip="${escapeHtml(z.id)}" aria-pressed="${state.selectedZones.has(z.id)}">
        <span class="zone-chip-dot"></span>
        <span>${escapeHtml(z.name)}</span>
      </button>
    `;
  }).join('');

  const customChipsHtml = state.customZones.map((cz) => {
    const selected = state.selectedZones.has(cz.id) ? 'is-selected' : '';
    return `
      <div class="zone-chip zone-chip-custom ${selected}" data-zone-chip="${escapeHtml(cz.id)}">
        <button type="button" class="zone-custom-main" data-toggle-custom="${escapeHtml(cz.id)}" aria-pressed="${state.selectedZones.has(cz.id)}">
          <span class="zone-chip-dot"></span>
          <span>${escapeHtml(cz.name)}</span>
        </button>
        <button type="button" class="zone-chip-remove" data-remove-custom-zone="${escapeHtml(cz.id)}" aria-label="Удалить зону ${escapeHtml(cz.name)}">×</button>
      </div>
    `;
  }).join('');

  const addBtnOpenClass = state.addZoneDrawerOpen ? 'is-open' : '';
  const addChipHtml = `
    <button type="button" class="zone-chip zone-chip-add ${addBtnOpenClass}" id="btnToggleAddZone" aria-expanded="${state.addZoneDrawerOpen}">
      <span class="zone-add-plus">+</span>
      <span>Добавить</span>
    </button>
  `;

  chipsWrap.innerHTML = baseChipsHtml + customChipsHtml + addChipHtml;

  chipsWrap.querySelectorAll('button[data-zone-chip]').forEach((chip) => {
    chip.addEventListener('click', () => {
      toggleZone(chip.getAttribute('data-zone-chip'));
    });
  });

  chipsWrap.querySelectorAll('[data-toggle-custom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleZone(btn.getAttribute('data-toggle-custom'));
    });
  });

  chipsWrap.querySelectorAll('[data-remove-custom-zone]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-remove-custom-zone');
      state.customZones = state.customZones.filter((z) => z.id !== id);
      state.selectedZones.delete(id);
      renderZoneControls();
      renderEstimate();
    });
  });

  document.getElementById('btnToggleAddZone').addEventListener('click', () => {
    state.addZoneDrawerOpen = !state.addZoneDrawerOpen;
    renderZoneControls();
    if (state.addZoneDrawerOpen) {
      document.getElementById('inputCustomZoneName').focus();
    }
  });

  renderCustomZoneDrawer();

  const count = state.selectedZones.size;
  const total = state.config.zones.length + state.customZones.length;
  const extraCount = state.customZones.filter((z) => state.selectedZones.has(z.id)).length;
  const counterEl = document.getElementById('zonesCounterText');
  if (count === 0) {
    counterEl.textContent = 'Нажмите на детали 3D-машины или выберите пресет';
  } else if (extraCount > 0) {
    counterEl.textContent = `Выбрано деталей: ${count} из ${total} (включая доп. зоны: ${extraCount})`;
  } else {
    counterEl.textContent = `Выбрано деталей: ${count} из ${total}`;
  }
}

function addPresetExtraZone(preset) {
  const existing = state.customZones.find((z) => z.id === preset.id);
  if (existing) {
    state.customZones = state.customZones.filter((z) => z.id !== preset.id);
    state.selectedZones.delete(preset.id);
  } else {
    state.customZones.push({
      id: preset.id,
      name: preset.name,
      basePrice: preset.basePrice,
      hours: preset.hours,
      exterior: preset.exterior !== false,
      isCustom: true,
      isFreeText: false
    });
    state.selectedZones.add(preset.id);
  }
  renderZoneControls();
  renderEstimate();
}

function renderCustomZoneDrawer() {
  const drawer = document.getElementById('customZoneDrawer');
  drawer.hidden = !state.addZoneDrawerOpen;
  if (!state.addZoneDrawerOpen) return;

  const suggestionsWrap = document.getElementById('extraZoneSuggestions');
  const presets = state.config.extraZonePresets || [];
  suggestionsWrap.innerHTML = presets.map((pr) => {
    const isAdded = state.customZones.some((z) => z.id === pr.id);
    const activeCls = isAdded ? 'is-added' : '';
    const mark = isAdded ? '✓' : '+';
    return `
      <button type="button" class="extra-zone-pill ${activeCls}" data-extra-zone-id="${escapeHtml(pr.id)}">
        <span>${mark} ${escapeHtml(pr.name)}</span>
      </button>
    `;
  }).join('');

  suggestionsWrap.querySelectorAll('[data-extra-zone-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pr = presets.find((p) => p.id === btn.getAttribute('data-extra-zone-id'));
      if (pr) addPresetExtraZone(pr);
    });
  });
}

function setupCustomZoneDrawer() {
  document.getElementById('btnCloseZoneDrawer').addEventListener('click', () => {
    state.addZoneDrawerOpen = false;
    renderZoneControls();
  });

  document.getElementById('customZoneForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('inputCustomZoneName');
    const rawName = input.value.trim().replace(/\s+/g, ' ');
    if (!rawName) {
      input.focus();
      return;
    }

    const lower = rawName.toLowerCase();
    const baseMatch = state.config.zones.find((z) => z.name.toLowerCase() === lower);
    if (baseMatch) {
      state.selectedZones.add(baseMatch.id);
      if (carScene) carScene.setSelectedZones(state.selectedZones);
      input.value = '';
      renderZoneControls();
      renderEstimate();
      showToast(`Зона «${baseMatch.name}» отмечена в списке`);
      return;
    }

    const presetMatch = (state.config.extraZonePresets || []).find((p) => p.name.toLowerCase() === lower);
    if (presetMatch) {
      if (!state.customZones.some((z) => z.id === presetMatch.id)) {
        addPresetExtraZone(presetMatch);
      } else {
        state.selectedZones.add(presetMatch.id);
        renderZoneControls();
        renderEstimate();
      }
      input.value = '';
      return;
    }

    const customMatch = state.customZones.find((z) => z.name.toLowerCase() === lower);
    if (customMatch) {
      state.selectedZones.add(customMatch.id);
      input.value = '';
      renderZoneControls();
      renderEstimate();
      return;
    }

    const newId = 'custom_' + Date.now();
    state.customZones.push({
      id: newId,
      name: rawName,
      basePrice: 0,
      hours: 1.0,
      exterior: true,
      isCustom: true,
      isFreeText: true
    });
    state.selectedZones.add(newId);
    input.value = '';
    renderZoneControls();
    renderEstimate();
    showToast(`Добавлена зона «${rawName}»`);
  });
}

function toggleZone(zoneId) {
  if (!zoneId) return;
  const allZones = [...state.config.zones, ...state.customZones];
  const zoneObj = allZones.find((z) => z.id === zoneId);
  if (state.selectedZones.has(zoneId)) {
    state.selectedZones.delete(zoneId);
  } else {
    state.selectedZones.add(zoneId);
  }

  if (carScene) {
    carScene.setSelectedZones(state.selectedZones);
  }

  if (zoneObj) {
    const actionWord = state.selectedZones.has(zoneId) ? 'добавлена в расчёт' : 'убрана из расчёта';
    document.getElementById('stageZoneToast').textContent = `${zoneObj.name}: ${actionWord}`;
  }

  renderZoneControls();
  renderEstimate();
}

function buildServiceCardHtml(srv) {
  const selected = state.selectedServices.has(srv.id) ? 'is-selected' : '';
  return `
    <button type="button" class="service-card ${selected}" data-service-id="${escapeHtml(srv.id)}" aria-pressed="${state.selectedServices.has(srv.id)}">
      <div class="service-card-top">
        <span class="service-name">${escapeHtml(srv.name)}</span>
        <span class="service-check">✓</span>
      </div>
      <p class="service-desc">${escapeHtml(srv.description)}</p>
    </button>
  `;
}

function bindServiceCardClicks(container) {
  container.querySelectorAll('[data-service-id]').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.getAttribute('data-service-id');
      if (state.selectedServices.has(id)) {
        if (state.selectedServices.size === 1) {
          showToast('Оставьте хотя бы одну услугу для расчёта сметы');
          return;
        }
        state.selectedServices.delete(id);
      } else {
        state.selectedServices.add(id);
        // При выборе химчистки автоматически подсвечиваем зону салона
        if (id === 'interior_clean' && !state.selectedZones.has('interior')) {
          state.selectedZones.add('interior');
          if (carScene) carScene.setSelectedZones(state.selectedZones);
          renderZoneControls();
        }
      }
      renderServices();
      renderEstimate();
    });
  });
}

function renderServices() {
  const popularServices = state.config.services.filter((s) => s.popular !== false);
  const rareServices = state.config.services.filter((s) => s.popular === false);

  const mainWrap = document.getElementById('servicesContainer');
  mainWrap.innerHTML = popularServices.map(buildServiceCardHtml).join('');
  bindServiceCardClicks(mainWrap);

  const toggleBtn = document.getElementById('btnToggleRareServices');
  const rareWrap = document.getElementById('rareServicesContainer');
  const toggleLabel = document.getElementById('rareServicesToggleLabel');
  const selectedBadge = document.getElementById('rareServicesSelectedBadge');

  if (!rareServices.length) {
    toggleBtn.hidden = true;
    rareWrap.hidden = true;
    return;
  }

  toggleBtn.hidden = false;
  toggleBtn.setAttribute('aria-expanded', String(state.rareServicesExpanded));
  toggleBtn.classList.toggle('is-open', state.rareServicesExpanded);
  toggleLabel.textContent = state.rareServicesExpanded
    ? 'Свернуть доп. услуги'
    : `Ещё услуги (${rareServices.length})`;

  const selectedRareCount = rareServices.filter((s) => state.selectedServices.has(s.id)).length;
  if (selectedRareCount > 0) {
    selectedBadge.hidden = false;
    selectedBadge.textContent = `выбрано: ${selectedRareCount}`;
  } else {
    selectedBadge.hidden = true;
  }

  rareWrap.hidden = !state.rareServicesExpanded;
  rareWrap.innerHTML = rareServices.map(buildServiceCardHtml).join('');
  bindServiceCardClicks(rareWrap);
}

function setupRareServicesToggle() {
  document.getElementById('btnToggleRareServices').addEventListener('click', () => {
    state.rareServicesExpanded = !state.rareServicesExpanded;
    renderServices();
  });
}

function renderEstimate() {
  const est = calculateEstimate();

  const srvText = est.activeServices.map((s) => s.shortName).join(' + ') || 'Услуга не выбрана';
  document.getElementById('estimateMetaLine').textContent = `${est.carClass.fullName} · ${srvText}`;
  document.getElementById('estimateDurationBadge').textContent = est.durationText;

  const linesWrap = document.getElementById('estimateLinesContainer');
  if (est.lines.length === 0) {
    linesWrap.innerHTML = `<div class="estimate-empty">Выберите хотя бы одну зону на 3D-автомобиле, чтобы увидеть расчёт по деталям.</div>`;
  } else {
    linesWrap.innerHTML = est.lines.map((line) => {
      const priceStr = line.priceText ? escapeHtml(line.priceText) : formatMoney(line.price);
      const noteCls = line.priceText ? 'is-note' : '';
      return `
        <div class="estimate-item">
          <span class="estimate-item-name">${escapeHtml(line.name)}</span>
          <span class="estimate-item-price ${noteCls}">${priceStr}</span>
        </div>
      `;
    }).join('');
  }

  document.getElementById('estimateSubtotalValue').textContent = formatMoney(est.subtotal);

  const discountRow = document.getElementById('estimateDiscountRow');
  const oldPriceEl = document.getElementById('estimateOldPrice');
  const mobileOldEl = document.getElementById('mobileStickyOldPrice');
  const mobileDiscChip = document.getElementById('mobileStickyDiscountChip');

  if (est.discountAmount > 0) {
    discountRow.hidden = false;
    document.getElementById('estimateDiscountLabel').textContent =
      `Скидка за полировку капота (−${est.discountPercent}%, ${state.config.promo.promoCode})`;
    document.getElementById('estimateDiscountValue').textContent = `−${formatMoney(est.discountAmount)}`;
    oldPriceEl.hidden = false;
    oldPriceEl.textContent = formatMoney(est.subtotal);
    mobileOldEl.hidden = false;
    mobileOldEl.textContent = formatMoney(est.subtotal);
    mobileDiscChip.hidden = false;
    mobileDiscChip.textContent = `−${est.discountPercent}%`;
  } else {
    discountRow.hidden = true;
    oldPriceEl.hidden = true;
    mobileOldEl.hidden = true;
    mobileDiscChip.hidden = true;
  }

  const formattedFinal = formatMoney(est.finalTotal);
  document.getElementById('estimateTotalValue').textContent = formattedFinal;
  const baseTimeText = est.totalHours > 0
    ? `Время работы в боксе: ${est.durationText}`
    : 'Выберите зоны для расчёта времени';
  document.getElementById('estimateTimeDetail').textContent = est.hasCustomEstimateNote
    ? `${baseTimeText} · своя зона уточняется по осмотру`
    : baseTimeText;

  document.getElementById('btnSubmitPriceTag').textContent = formattedFinal;
  document.getElementById('mobileStickyTotal').textContent = formattedFinal;
  document.getElementById('mobileStickyMeta').textContent =
    `${est.activeZones.length} дет. · ${est.carClass.name} · ${est.durationText}`;
}

function renderMyBookingTracker() {
  const card = document.getElementById('myBookingCard');
  if (!state.myBookingId) {
    card.hidden = true;
    return;
  }

  const booking = state.bookings.find((b) => b.id === state.myBookingId);
  if (!booking) {
    card.hidden = true;
    return;
  }

  card.hidden = false;
  document.getElementById('myBookingIdText').textContent = `#${booking.id}`;
  document.getElementById('myBookingCarSummary').textContent =
    `${booking.carModel} · ${booking.carClassName} · ${formatMoney(booking.totalPrice)}`;

  const statuses = state.config.bookingStatuses;
  const currentIdx = Math.max(0, statuses.findIndex((s) => s.id === booking.status));
  const currentStatusObj = statuses[currentIdx] || statuses[0];

  document.getElementById('myBookingStatusBadge').textContent = currentStatusObj.label;
  document.getElementById('myBookingHintText').textContent = currentStatusObj.hint;

  const stepper = document.getElementById('myBookingStepper');
  stepper.innerHTML = statuses.map((st, idx) => {
    let cls = '';
    if (idx < currentIdx) cls = 'is-done';
    else if (idx === currentIdx) cls = 'is-current';
    return `<div class="step-node ${cls}">${escapeHtml(st.label)}</div>`;
  }).join('');
}

function renderPolicy152FZ() {
  const { studio, legal152FZ } = state.config;
  const box = document.getElementById('policyLegalContent');
  box.innerHTML = `
    <p>Редакция от ${escapeHtml(legal152FZ.policyDate)} г.</p>
    <h4>1. Оператор персональных данных</h4>
    <p>
      Оператором персональных данных выступает <strong>${escapeHtml(legal152FZ.operatorName)}</strong>
      (бренд «${escapeHtml(studio.name)}», ИНН ${escapeHtml(legal152FZ.inn)}, ОГРНИП ${escapeHtml(legal152FZ.ogrnip)}),
      адрес места ведения деятельности: ${escapeHtml(studio.address)}.
    </p>
    <h4>2. Какие данные обрабатываются</h4>
    <p>
      При оформлении расчёта и записи в детейлинг-бокс пользователь добровольно передаёт:
      контактный номер телефона, марку и модель автомобиля, желаемую дату визита, загруженное фото кузова
      или дефекта ЛКП, а также параметры выбранной сметы услуг.
    </p>
    <h4>3. Цели обработки по 152-ФЗ</h4>
    <p>
      Данные используются исключительно для подтверждения записи в бокс, уточнения деталей сметы мастером-приёмщиком
      и информирования о статусе готовности автомобиля к выдаче. Передача данных третьим лицам и рекламным сетям не ведётся.
    </p>
    <h4>4. Срок хранения и отзыв согласия</h4>
    <p>
      Персональные данные хранятся на защищённых серверах на территории РФ в течение срока гарантийного обслуживания
      выполненных работ либо до момента отзыва согласия клиентом по адресу электронной почты
      <strong>${escapeHtml(legal152FZ.privacyEmail)}</strong> или по телефону ${escapeHtml(studio.phone)}.
    </p>
  `;
}

/* ================= МАСКА ТЕЛЕФОНА И ФОРМА ЗАПИСИ ================= */

function formatRussianPhone(rawValue) {
  let digits = rawValue.replace(/\D/g, '');
  if (!digits) return '';
  if (digits[0] === '8') digits = '7' + digits.slice(1);
  else if (digits[0] === '9') digits = '7' + digits;
  else if (digits[0] !== '7') digits = '7' + digits;

  digits = digits.slice(0, 11);
  let out = '+7';
  if (digits.length > 1) out += ' (' + digits.slice(1, 4);
  if (digits.length >= 4) out += ') ' + digits.slice(4, 7);
  if (digits.length >= 7) out += '-' + digits.slice(7, 9);
  if (digits.length >= 9) out += '-' + digits.slice(9, 11);
  return out;
}

function setupBookingForm() {
  const phoneInput = document.getElementById('inputClientPhone');
  const dateInput = document.getElementById('inputVisitDate');
  const photoInput = document.getElementById('inputCarPhoto');
  const previewBar = document.getElementById('photoPreviewBar');
  const previewImg = document.getElementById('photoPreviewImg');
  const previewName = document.getElementById('photoPreviewName');
  const removePhotoBtn = document.getElementById('btnRemovePhoto');
  const form = document.getElementById('bookingForm');
  const errBox = document.getElementById('bookingFormError');

  // Завтрашняя дата по умолчанию
  const tomorrow = new Date(Date.now() + 86400000);
  const yyyy = tomorrow.getFullYear();
  const mm = String(tomorrow.getMonth() + 1).padStart(2, '0');
  const dd = String(tomorrow.getDate()).padStart(2, '0');
  dateInput.value = `${yyyy}-${mm}-${dd}`;
  dateInput.min = `${yyyy}-${mm}-${dd}`;

  phoneInput.addEventListener('focus', () => {
    if (!phoneInput.value.trim()) phoneInput.value = '+7 (';
  });

  phoneInput.addEventListener('input', () => {
    phoneInput.value = formatRussianPhone(phoneInput.value);
  });

  photoInput.addEventListener('change', () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      // Сжимаем до аккуратной миниатюры 380px для мгновенного превью и хранения в CRM
      const img = new Image();
      img.onload = () => {
        const maxW = 380;
        const scale = Math.min(1, maxW / Math.max(img.width, 1));
        const cw = Math.max(1, Math.round(img.width * scale));
        const ch = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        c.getContext('2d').drawImage(img, 0, 0, cw, ch);
        const compressed = c.toDataURL('image/jpeg', 0.82);

        state.uploadedPhotoDataUrl = compressed;
        state.uploadedPhotoName = file.name;
        previewImg.src = compressed;
        previewName.textContent = file.name;
        previewBar.hidden = false;
        document.getElementById('photoUploadText').textContent = 'Заменить фото';
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });

  removePhotoBtn.addEventListener('click', () => {
    state.uploadedPhotoDataUrl = null;
    state.uploadedPhotoName = '';
    photoInput.value = '';
    previewBar.hidden = true;
    document.getElementById('photoUploadText').textContent = 'Прикрепить фото скола / кузова';
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    errBox.hidden = true;

    const phoneDigits = phoneInput.value.replace(/\D/g, '');
    const carModel = document.getElementById('inputCarModel').value.trim();
    const visitDate = dateInput.value;
    const comment = document.getElementById('inputComment').value.trim();
    const consent = document.getElementById('inputConsent152').checked;
    const est = calculateEstimate();

    if (est.lines.length === 0 && est.activeZones.length === 0) {
      errBox.textContent = 'Выберите хотя бы одну зону на 3D-машине перед отправкой заявки.';
      errBox.hidden = false;
      return;
    }
    if (phoneDigits.length < 11) {
      errBox.textContent = 'Введите полный номер телефона в формате +7 (900) 000-00-00.';
      errBox.hidden = false;
      phoneInput.focus();
      return;
    }
    if (!carModel) {
      errBox.textContent = 'Укажите марку и модель вашего автомобиля.';
      errBox.hidden = false;
      document.getElementById('inputCarModel').focus();
      return;
    }
    if (!consent) {
      errBox.textContent = 'Подтвердите согласие на обработку персональных данных по 152-ФЗ.';
      errBox.hidden = false;
      return;
    }

    const nextNum = 1043 + state.bookings.length;
    const newBooking = {
      id: `GR-${nextNum}`,
      createdAt: 'Только что',
      clientPhone: phoneInput.value,
      carModel,
      carClassId: est.carClass.id,
      carClassName: est.carClass.name,
      serviceNames: est.activeServices.map((s) => s.shortName),
      zoneNames: est.activeZones.map((z) => z.name),
      discountApplied: est.discountAmount > 0,
      discountPercent: est.discountPercent,
      totalPrice: est.finalTotal,
      durationText: est.durationText,
      preferredDate: visitDate,
      comment: comment || 'Расчёт отправлен через 3D-конфигуратор',
      status: 'new',
      photoDataUrl: state.uploadedPhotoDataUrl
    };

    state.bookings.unshift(newBooking);
    state.myBookingId = newBooking.id;
    saveBookings();
    try {
      localStorage.setItem(STORAGE_KEYS.MY_BOOKING_ID, newBooking.id);
    } catch {
      // ignore
    }

    renderStudioBranding();
    renderMyBookingTracker();
    renderOwnerCabinet();

    showToast(`Заявка #${newBooking.id} принята! Отслеживайте статус в блоке «Моя запись».`);
    document.getElementById('myBookingCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

/* ================= КАБИНЕТ ВЛАДЕЛЬЦА (CRM + ТАРИФЫ + ЭКСПОРТ CONFIG.JS) ================= */

function openOwnerCabinetDirect() {
  state.cabinetUnlocked = true;
  document.getElementById('pinModal').hidden = true;
  document.getElementById('clientWorkspace').hidden = true;
  document.getElementById('mobileStickyBar').hidden = true;
  document.getElementById('ownerCabinetView').hidden = false;
  renderOwnerCabinet();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function closeOwnerCabinet() {
  document.getElementById('ownerCabinetView').hidden = true;
  document.getElementById('clientWorkspace').hidden = false;
  document.getElementById('mobileStickyBar').hidden = window.innerWidth >= 1024;
  if (carScene) carScene.handleResize();
}

function renderOwnerCabinet() {
  if (document.getElementById('ownerCabinetView').hidden) return;

  // 1. Статистика по заявкам
  const totalCount = state.bookings.length;
  const inBoxCount = state.bookings.filter((b) => b.status === 'in_box' || b.status === 'confirmed').length;
  const totalRevenue = state.bookings.reduce((acc, b) => acc + Number(b.totalPrice || 0), 0);

  document.getElementById('cabinetStatsStrip').innerHTML = `
    <div class="stat-tile">
      <span class="stat-tile-label">Всего заявок в CRM</span>
      <strong class="stat-tile-value">${totalCount}</strong>
    </div>
    <div class="stat-tile">
      <span class="stat-tile-label">Подтверждено / в боксе</span>
      <strong class="stat-tile-value">${inBoxCount}</strong>
    </div>
    <div class="stat-tile">
      <span class="stat-tile-label">Сумма смет в работе</span>
      <strong class="stat-tile-value">${formatMoney(totalRevenue)}</strong>
    </div>
  `;

  // 2. Карточки заявок с кнопками смены статуса в 1 клик
  const ordersWrap = document.getElementById('ownerOrdersContainer');
  const statuses = state.config.bookingStatuses;

  ordersWrap.innerHTML = state.bookings.map((b) => {
    const isClientCurrent = b.id === state.myBookingId;
    const promoHtml = b.discountApplied
      ? `<span class="order-promo-chip">−${b.discountPercent}% POLISH</span>`
      : '';
    const clientTag = isClientCurrent
      ? `<span class="order-promo-chip" style="background:rgba(56,189,248,0.18);color:#7dd3fc">Активна у клиента</span>`
      : '';
    const photoHtml = b.photoDataUrl
      ? `<div class="order-photo-wrap"><img class="order-photo-thumb" src="${escapeHtml(b.photoDataUrl)}" alt="Фото авто ${escapeHtml(b.carModel)}"></div>`
      : '';

    const statusBtns = statuses.map((st) => {
      const active = st.id === b.status ? 'is-active' : '';
      return `<button type="button" class="status-pill-btn ${active}" data-order-id="${escapeHtml(b.id)}" data-next-status="${escapeHtml(st.id)}">${escapeHtml(st.label)}</button>`;
    }).join('');

    return `
      <article class="order-card">
        <div class="order-card-top">
          <div class="order-id-line">
            <span class="order-code">#${escapeHtml(b.id)}</span>
            <span class="order-date-meta">${escapeHtml(b.createdAt)} · визит: ${escapeHtml(b.preferredDate)}</span>
            ${clientTag}
          </div>
          <div class="order-price-block">
            <span class="order-price-val">${formatMoney(b.totalPrice)}</span>
            ${promoHtml}
          </div>
        </div>

        <div class="order-main-body">
          ${photoHtml}
          <div class="order-details-col">
            <div class="order-car-title">${escapeHtml(b.carModel)} · ${escapeHtml(b.carClassName)}</div>
            <a class="order-client-phone" href="tel:${escapeHtml(b.clientPhone.replace(/[^\d+]/g, ''))}">${escapeHtml(b.clientPhone)}</a>
            <div class="order-tags-line"><strong>Услуги:</strong> ${escapeHtml((b.serviceNames || []).join(', '))}</div>
            <div class="order-tags-line"><strong>Зоны:</strong> ${escapeHtml((b.zoneNames || []).join(', '))}</div>
            ${b.comment ? `<div class="order-comment-note">Комментарий: ${escapeHtml(b.comment)}</div>` : ''}
          </div>
        </div>

        <div class="order-status-switcher">
          ${statusBtns}
        </div>
      </article>
    `;
  }).join('');

  ordersWrap.querySelectorAll('[data-order-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const orderId = btn.getAttribute('data-order-id');
      const nextStatus = btn.getAttribute('data-next-status');
      const target = state.bookings.find((item) => item.id === orderId);
      if (!target) return;
      target.status = nextStatus;

      // Если клиент ещё не отправлял свою заявку, привязываем переключённую заявку к «Моя запись» для наглядной синхронизации
      if (!state.myBookingId) {
        state.myBookingId = target.id;
        try {
          localStorage.setItem(STORAGE_KEYS.MY_BOOKING_ID, target.id);
        } catch {
          // ignore
        }
      }

      saveBookings();
      renderOwnerCabinet();
      renderMyBookingTracker();
      const stObj = statuses.find((s) => s.id === nextStatus);
      showToast(`Статус заявки #${orderId} изменён на «${stObj ? stObj.label : nextStatus}»`);
    });
  });

  // 3. Заполнение полей настроек студии и тарифов
  const { studio, legal152FZ, promo } = state.config;
  document.getElementById('cfgStudioName').value = studio.name;
  document.getElementById('cfgStudioPhone').value = studio.phone;
  document.getElementById('cfgStudioAddress').value = studio.address;
  document.getElementById('cfgOperatorName').value = legal152FZ.operatorName;
  document.getElementById('cfgOperatorInn').value = legal152FZ.inn;
  document.getElementById('cfgDiscountPercent').value = promo.discountPercent;
  document.getElementById('cfgOwnerPin').value = studio.ownerPin;

  // Классы кузова
  const clsContainer = document.getElementById('cfgClassesContainer');
  clsContainer.innerHTML = state.config.carClasses.map((cls, idx) => `
    <label class="field">
      <span class="field-label">${escapeHtml(cls.name)} (× коэф.)</span>
      <input type="number" step="0.05" min="0.5" max="3" value="${cls.priceMultiplier}" data-cfg-class-idx="${idx}">
    </label>
  `).join('');

  clsContainer.querySelectorAll('[data-cfg-class-idx]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-cfg-class-idx'));
      const val = parseFloat(inp.value);
      if (!Number.isNaN(val) && val > 0) {
        state.config.carClasses[idx].priceMultiplier = val;
        applyOwnerConfigChange();
      }
    });
  });

  // Тарифы услуг
  const srvContainer = document.getElementById('cfgServicesContainer');
  srvContainer.innerHTML = state.config.services.map((srv, idx) => {
    const isPkg = srv.mode === 'interior_package' || srv.mode === 'fixed_package';
    const label = isPkg ? `${srv.shortName} (пакет, ₽)` : `${srv.shortName} (× от PPF)`;
    const val = isPkg ? srv.packageBasePrice : srv.rateMultiplier;
    const step = isPkg ? '500' : '0.02';
    return `
      <label class="field">
        <span class="field-label">${escapeHtml(label)}</span>
        <input type="number" step="${step}" min="0" value="${val}" data-cfg-srv-idx="${idx}">
      </label>
    `;
  }).join('');

  srvContainer.querySelectorAll('[data-cfg-srv-idx]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-cfg-srv-idx'));
      const srv = state.config.services[idx];
      const val = parseFloat(inp.value);
      if (!Number.isNaN(val) && val >= 0) {
        if (srv.mode === 'interior_package' || srv.mode === 'fixed_package') {
          srv.packageBasePrice = Math.round(val);
        } else {
          srv.rateMultiplier = val;
        }
        applyOwnerConfigChange();
      }
    });
  });

  // Базовые тарифы 10 зон
  const zonesContainer = document.getElementById('cfgZonesContainer');
  zonesContainer.innerHTML = state.config.zones.map((z, idx) => `
    <label class="field">
      <span class="field-label">${escapeHtml(z.name)} (₽)</span>
      <input type="number" step="500" min="0" value="${z.basePrice}" data-cfg-zone-idx="${idx}">
    </label>
  `).join('');

  zonesContainer.querySelectorAll('[data-cfg-zone-idx]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-cfg-zone-idx'));
      const val = parseInt(inp.value, 10);
      if (!Number.isNaN(val) && val >= 0) {
        state.config.zones[idx].basePrice = val;
        applyOwnerConfigChange();
      }
    });
  });
}

function applyOwnerConfigChange() {
  saveConfig();
  renderStudioBranding();
  renderPolicy152FZ();
  renderEstimate();
}

function setupOwnerCabinetListeners() {
  document.getElementById('btnOpenCabinet').addEventListener('click', () => {
    if (!document.getElementById('ownerCabinetView').hidden) {
      closeOwnerCabinet();
      return;
    }
    if (state.cabinetUnlocked) {
      openOwnerCabinetDirect();
    } else {
      document.getElementById('pinErrorMsg').hidden = true;
      document.getElementById('inputOwnerPin').value = state.config.studio.ownerPin || '0000';
      document.getElementById('pinModal').hidden = false;
    }
  });

  document.getElementById('btnClosePinModal').addEventListener('click', () => {
    document.getElementById('pinModal').hidden = true;
  });

  document.getElementById('pinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const entered = document.getElementById('inputOwnerPin').value.trim();
    const expected = String(state.config.studio.ownerPin || '0000');
    if (entered === expected) {
      openOwnerCabinetDirect();
    } else {
      document.getElementById('pinErrorMsg').hidden = false;
    }
  });

  document.getElementById('btnCloseCabinet').addEventListener('click', () => {
    closeOwnerCabinet();
  });

  // Реактивное сохранение текстовых полей профиля студии
  const bindTextCfg = (id, setter) => {
    document.getElementById(id).addEventListener('input', (e) => {
      setter(e.target.value);
      applyOwnerConfigChange();
    });
  };

  bindTextCfg('cfgStudioName', (v) => { state.config.studio.name = v; });
  bindTextCfg('cfgStudioPhone', (v) => { state.config.studio.phone = v; });
  bindTextCfg('cfgStudioAddress', (v) => { state.config.studio.address = v; });
  bindTextCfg('cfgOperatorName', (v) => { state.config.legal152FZ.operatorName = v; });
  bindTextCfg('cfgOperatorInn', (v) => { state.config.legal152FZ.inn = v; });
  bindTextCfg('cfgOwnerPin', (v) => { state.config.studio.ownerPin = v || '0000'; });
  bindTextCfg('cfgDiscountPercent', (v) => {
    const n = Math.max(0, Math.min(50, parseInt(v, 10) || 0));
    state.config.promo.discountPercent = n;
  });

  // Экспорт готового config.js под студию клиента
  document.getElementById('btnExportConfig').addEventListener('click', () => {
    const exportedContent =
      `/**\n * КОНФИГУРАЦИЯ СТУДИИ: ${state.config.studio.name}\n * Сгенерировано во встроенном кабинете владельца.\n */\n\n` +
      `export const DEFAULT_CONFIG = ${JSON.stringify(state.config, null, 2)};\n`;

    const blob = new Blob([exportedContent], { type: 'application/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'config.js';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Файл config.js сформирован и скачан');
  });

  // Сброс настроек к эталонным
  document.getElementById('btnResetConfig').addEventListener('click', () => {
    state.config = deepClone(DEFAULT_CONFIG);
    localStorage.removeItem(STORAGE_KEYS.CONFIG);
    renderStudioBranding();
    renderCarClassesAndPaints();
    renderZoneControls();
    renderServices();
    renderEstimate();
    renderPolicy152FZ();
    renderOwnerCabinet();
    showToast('Тарифы и реквизиты сброшены к заводским значениям');
  });
}

/* ================= МОДАЛЬНЫЕ ОКНА И ПОЛИРОВКА КАПОТА ================= */

function setupModalsAndPolish() {
  const polishModal = document.getElementById('polishModal');
  const policyModal = document.getElementById('policyModal');

  const updatePolishUi = (pct) => {
    document.getElementById('polishPercentText').textContent = `${pct}%`;
    document.getElementById('polishProgressFill').style.width = `${pct}%`;
    const rewardStatus = document.getElementById('polishRewardStatus');
    const disc = state.config.promo.discountPercent;
    if (pct >= 100 || state.polishUnlocked) {
      rewardStatus.classList.add('is-won');
      rewardStatus.textContent = `Зеркальный блеск 100%! Скидка −${disc}% (${state.config.promo.promoCode}) активирована в смете`;
    } else {
      rewardStatus.classList.remove('is-won');
      rewardStatus.textContent = `Доведите блеск до 100%, чтобы активировать скидку −${disc}% в смете`;
    }
  };

  const openPolishModal = () => {
    polishModal.hidden = false;
    if (!hoodPolisher) {
      const paint = state.config.paintColors.find((p) => p.id === state.selectedPaintId);
      hoodPolisher = new HoodPolishInteractive(document.getElementById('polishHoodCanvas'), {
        paintHex: paint ? paint.hex : '#183868',
        onProgress: (pct) => updatePolishUi(pct),
        onComplete: () => {
          state.polishUnlocked = true;
          try {
            localStorage.setItem(STORAGE_KEYS.POLISH_UNLOCKED, '1');
          } catch {
            // ignore
          }
          updatePolishUi(100);
          renderStudioBranding();
          renderEstimate();
          showToast(`Готово! Скидка −${state.config.promo.discountPercent}% применена к вашему расчёту.`);
        }
      });
    } else {
      hoodPolisher.renderFrame();
    }
    updatePolishUi(hoodPolisher.progress);
  };

  document.getElementById('btnOpenPolishModal').addEventListener('click', openPolishModal);
  document.getElementById('btnMobilePolishQuick').addEventListener('click', openPolishModal);

  document.getElementById('btnClosePolishModal').addEventListener('click', () => {
    polishModal.hidden = true;
  });
  document.getElementById('btnApplyPolishClose').addEventListener('click', () => {
    polishModal.hidden = true;
  });
  document.getElementById('btnResetPolish').addEventListener('click', () => {
    state.polishUnlocked = false;
    localStorage.removeItem(STORAGE_KEYS.POLISH_UNLOCKED);
    if (hoodPolisher) hoodPolisher.reset();
    updatePolishUi(0);
    renderStudioBranding();
    renderEstimate();
  });

  // Политика 152-ФЗ
  document.getElementById('btnOpenPolicyModal').addEventListener('click', () => {
    renderPolicy152FZ();
    policyModal.hidden = false;
  });
  document.getElementById('btnClosePolicyModal').addEventListener('click', () => {
    policyModal.hidden = true;
  });
  document.getElementById('btnAcceptPolicy').addEventListener('click', () => {
    document.getElementById('inputConsent152').checked = true;
    policyModal.hidden = true;
  });

  // Закрытие модалок по клику на тёмный фон или клавише Escape
  for (const modal of [polishModal, policyModal, document.getElementById('pinModal')]) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      polishModal.hidden = true;
      policyModal.hidden = true;
      document.getElementById('pinModal').hidden = true;
    }
  });

  // Мобильная кнопка перехода к форме записи
  document.getElementById('btnMobileScrollBook').addEventListener('click', () => {
    document.getElementById('bookingSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

/* ================= ЗАПУСК 3D-СЦЕНЫ И PWA ================= */

async function initThreeScene() {
  const container = document.getElementById('carCanvasContainer');
  const initialPaint = state.config.paintColors.find((p) => p.id === state.selectedPaintId);
  let SceneCtor = RealisticCarScene;
  if (USE_CLASSIC_3D) {
    try {
      const mod = await import('./car3d-procedural.js');
      if (mod && mod.DetailingCarScene) SceneCtor = mod.DetailingCarScene;
    } catch {}
  }

  carScene = new SceneCtor(container, {
    initialZones: Array.from(state.selectedZones),
    initialPaintHex: initialPaint ? initialPaint.hex : '#183868',
    initialClassId: state.selectedClassId,
    onZoneToggle: (zoneId) => {
      toggleZone(zoneId);
    },
    onZoneHover: (zoneId) => {
      const toast = document.getElementById('stageZoneToast');
      if (!zoneId) {
        toast.textContent = 'Вращайте авто и нажимайте на детали кузова';
        return;
      }
      const zObj = state.config.zones.find((z) => z.id === zoneId);
      if (zObj) {
        const mark = state.selectedZones.has(zoneId) ? 'выбрана' : 'нажмите для выбора';
        toast.textContent = `${zObj.name} · ${mark}`;
      }
    }
  });

  // Кнопки быстрых ракурсов камеры: 3/4, Спереди, Сбоку, Сзади, Салон
  document.querySelectorAll('[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cam]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      const camPreset = btn.getAttribute('data-cam');
      carScene.setCameraPreset(camPreset);

      if (camPreset === 'interior') {
        document.getElementById('stageZoneToast').textContent = 'Режим салона: крыша прозрачна, можно выбрать интерьер';
      } else {
        document.getElementById('stageZoneToast').textContent = 'Вращайте авто и нажимайте на детали кузова';
      }
    });
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function bootstrap() {
  renderStudioBranding();
  renderCarClassesAndPaints();
  renderZoneControls();
  setupCustomZoneDrawer();
  renderServices();
  setupRareServicesToggle();
  renderEstimate();
  renderPolicy152FZ();
  renderMyBookingTracker();
  setupBookingForm();
  setupModalsAndPolish();
  setupOwnerCabinetListeners();
  initThreeScene();
  registerServiceWorker();
}

bootstrap();
