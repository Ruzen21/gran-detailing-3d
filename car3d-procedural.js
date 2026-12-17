import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';

/**
 * 3D-сцена детейлинг-бокса и три отдельных монолитных 3D-автомобиля:
 * - 'sedan'     : Спортивный бизнес-седан (в духе BMW M5 / Audi RS7 / Porsche Panamera)
 * - 'crossover' : Городской кроссовер (в духе BMW X5 / Porsche Cayenne / Geely Monjaro)
 * - 'suv'       : Рамный внедорожник (в духе Mercedes G-Class / Tank 300 / Land Cruiser)
 *
 * Все 10 кликабельных зон на каждом кузове:
 * hood, front_bumper, fenders, headlights, mirrors, doors, roof, rear_bumper, wheels, interior
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function smootherstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Вычисляет высоту выреза колёсной арки y(z) с равномерным концентрическим зазором вокруг шины.
 * Поддерживает круглую/суперэллиптическую арку ('round') и трапециевидную внедорожную ('trapezoid').
 */
function evalArchCutoutY(z, zAxle, archCfg, ySill) {
  const dz = Math.abs(z - zAxle);
  if (dz >= archCfg.halfSpanZ) return ySill;
  const u = dz / archCfg.halfSpanZ; // 0 в центре оси, 1 у края порога

  if (archCfg.shape === 'trapezoid') {
    // Плоская верхняя полка + скруглённое плечо + наклонные стойки (G-Class / Tank 300)
    const flatU = 0.42;
    let profile;
    if (u <= flatU) {
      profile = 1.0 - 0.015 * (u / flatU) * (u / flatU);
    } else {
      const s = (u - flatU) / (1 - flatU);
      const knee = smoothstep(0, 0.22, s);
      const linearDrop = 1.0 - 0.985 * Math.pow(s, 1.08);
      const roundShoulder = Math.pow(Math.max(0, 1 - s * s), 0.52);
      profile = lerp(roundShoulder, linearDrop, knee * 0.72);
    }
    return ySill + (archCfg.topY - ySill) * clamp(profile, 0, 1);
  }

  // Суперэллиптический профиль даёт ровный радиальный зазор ~3.6–4.0 см вокруг всего колеса
  const profile = Math.pow(Math.max(0, 1 - u * u), archCfg.power || 0.42);
  return ySill + (archCfg.topY - ySill) * profile;
}

/**
 * Вычисляет боковое расширение (фендер / губу) вокруг колёсной арки
 */
function evalArchFlareX(z, y, zAxle, archCfg, ySill) {
  const expandSpan = archCfg.halfSpanZ + archCfg.flareWidthZ;
  const dz = Math.abs(z - zAxle);
  if (dz >= expandSpan) return 0;

  const archY = evalArchCutoutY(z, zAxle, archCfg, ySill);
  const outerArchY = evalArchCutoutY(
    z,
    zAxle,
    {
      ...archCfg,
      halfSpanZ: expandSpan,
      topY: archCfg.topY + archCfg.flareHeightY
    },
    ySill
  );

  if (y < archY - 0.02 || y > outerArchY + 0.05) return 0;
  const bandSpan = Math.max(0.055, outerArchY - archY);
  const tBand = clamp((y - archY) / bandSpan, 0, 1);

  if (archCfg.shape === 'trapezoid') {
    // Мощный расширитель крыла с выраженной верхней полкой
    const shelf = 1.0 - smoothstep(0.58, 1.0, tBand);
    const lipRound = 0.88 + 0.12 * Math.sin(clamp(tBand / 0.6, 0, 1) * Math.PI);
    const endFade = 1.0 - smoothstep(0.86, 1.0, dz / expandSpan);
    return archCfg.flareAmountX * shelf * lipRound * endFade;
  }

  // Плавная мускулистая отбортовка арки седана/кроссовера
  const bell = Math.sin(clamp(1 - tBand * 0.88, 0, 1) * Math.PI * 0.62);
  const endFade = 1.0 - smoothstep(0.78, 1.0, dz / expandSpan);
  return archCfg.flareAmountX * bell * endFade;
}

/**
 * Строит индексированную BufferGeometry по полной сетке вершин rows[i][col] = [x, y, z]
 * и возвращает мастер-позиции и гладкие C1-нормали для бесшовного разбиения на детали кузова.
 */
function computeMasterHullGrid(rows) {
  const rCount = rows.length;
  const cCount = rows[0].length;
  const vertCount = rCount * cCount;
  const positions = new Float32Array(vertCount * 3);

  let ptr = 0;
  for (let i = 0; i < rCount; i++) {
    const row = rows[i];
    for (let c = 0; c < cCount; c++) {
      const p = row[c];
      positions[ptr++] = p[0];
      positions[ptr++] = p[1];
      positions[ptr++] = p[2];
    }
  }

  const indices = [];
  for (let i = 0; i < rCount - 1; i++) {
    for (let c = 0; c < cCount - 1; c++) {
      const a = i * cCount + c;
      const b = (i + 1) * cCount + c;
      const d = i * cCount + (c + 1);
      const e = (i + 1) * cCount + (c + 1);
      indices.push(a, b, e, a, e, d);
    }
  }

  const masterGeo = new THREE.BufferGeometry();
  masterGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  masterGeo.setIndex(indices);
  masterGeo.computeVertexNormals();

  // Гарантируем строгую симметрию нормалей на центральной оси x = 0
  const normals = masterGeo.attributes.normal.array;
  const midCol = (cCount - 1) >> 1;
  for (let i = 0; i < rCount; i++) {
    const idx = (i * cCount + midCol) * 3;
    normals[idx] = 0;
    const len = Math.hypot(normals[idx + 1], normals[idx + 2]) || 1;
    normals[idx + 1] /= len;
    normals[idx + 2] /= len;
  }

  return {
    rCount,
    cCount,
    midCol,
    positions,
    normals
  };
}

/**
 * Извлекает подсетку квадов из мастер-кузова с сохранением ТОЧНЫХ общих вершин и C1-нормалей.
 * Благодаря этому соседние панели (капот, крылья, двери, бамперы, крыша) не имеют ни щелей, ни изломов блика.
 */
function extractHullSubGeometry(master, predicate, options = {}) {
  const { rCount, cCount, positions, normals } = master;
  const normalOffset = options.normalOffset || 0;
  const recomputeNormals = Boolean(options.recomputeNormals);

  const remap = new Int32Array(rCount * cCount).fill(-1);
  const subPos = [];
  const subNrm = [];
  const subUv = [];
  const subIdx = [];

  const getVert = (vIdx) => {
    let mapped = remap[vIdx];
    if (mapped !== -1) return mapped;
    mapped = subPos.length / 3;
    remap[vIdx] = mapped;

    const px = positions[vIdx * 3];
    const py = positions[vIdx * 3 + 1];
    const pz = positions[vIdx * 3 + 2];
    const nx = normals[vIdx * 3];
    const ny = normals[vIdx * 3 + 1];
    const nz = normals[vIdx * 3 + 2];

    subPos.push(
      px + nx * normalOffset,
      py + ny * normalOffset,
      pz + nz * normalOffset
    );
    subNrm.push(nx, ny, nz);

    const row = Math.floor(vIdx / cCount);
    const col = vIdx % cCount;
    subUv.push(col / (cCount - 1), row / (rCount - 1));
    return mapped;
  };

  for (let i = 0; i < rCount - 1; i++) {
    for (let c = 0; c < cCount - 1; c++) {
      if (!predicate(i, c)) continue;
      const a = getVert(i * cCount + c);
      const b = getVert((i + 1) * cCount + c);
      const e = getVert((i + 1) * cCount + (c + 1));
      const d = getVert(i * cCount + (c + 1));
      subIdx.push(a, b, e, a, e, d);
    }
  }

  if (subIdx.length === 0) return null;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(subPos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(subUv, 2));
  geo.setIndex(subIdx);

  if (recomputeNormals) {
    geo.computeVertexNormals();
  } else {
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(subNrm, 3));
  }
  return geo;
}

/**
 * Извлекает точный топологический контур границы зоны по маске квадов.
 * Контур смещается на +1.8 мм вдоль нормали, исключая z-fighting и рисуя чистое лекало PPF / расшивку кузова.
 */
function buildZonePerimeterGeometry(master, predicate, normalOffset = 0.0018) {
  const { rCount, cCount, positions, normals } = master;
  const qRows = rCount - 1;
  const qCols = cCount - 1;
  const mask = new Uint8Array(qRows * qCols);

  for (let i = 0; i < qRows; i++) {
    for (let c = 0; c < qCols; c++) {
      if (predicate(i, c)) mask[i * qCols + c] = 1;
    }
  }

  const linePos = [];
  const pushEdge = (v0, v1) => {
    for (const v of [v0, v1]) {
      linePos.push(
        positions[v * 3] + normals[v * 3] * normalOffset,
        positions[v * 3 + 1] + normals[v * 3 + 1] * normalOffset,
        positions[v * 3 + 2] + normals[v * 3 + 2] * normalOffset
      );
    }
  };

  for (let i = 0; i < qRows; i++) {
    for (let c = 0; c < qCols; c++) {
      if (!mask[i * qCols + c]) continue;

      const v00 = i * cCount + c;
      const v10 = (i + 1) * cCount + c;
      const v01 = i * cCount + (c + 1);
      const v11 = (i + 1) * cCount + (c + 1);

      if (i === 0 || !mask[(i - 1) * qCols + c]) pushEdge(v00, v01);
      if (i === qRows - 1 || !mask[(i + 1) * qCols + c]) pushEdge(v10, v11);
      if (c === 0 || !mask[i * qCols + (c - 1)]) pushEdge(v00, v10);
      if (c === qCols - 1 || !mask[i * qCols + (c + 1)]) pushEdge(v01, v11);
    }
  }

  if (linePos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
  return geo;
}

/**
 * Строит гладкую поверхность по произвольной сетке rows[i][j] = [x, y, z] с автопроверкой направления нормали
 */
function buildGridGeometry(rows, outwardHintVec) {
  const rCount = rows.length;
  const cCount = rows[0].length;
  const pos = new Float32Array(rCount * cCount * 3);
  let p = 0;
  for (let i = 0; i < rCount; i++) {
    for (let j = 0; j < cCount; j++) {
      pos[p++] = rows[i][j][0];
      pos[p++] = rows[i][j][1];
      pos[p++] = rows[i][j][2];
    }
  }

  const ci = Math.min(rCount - 2, Math.floor((rCount - 1) / 2));
  const cj = Math.min(cCount - 2, Math.floor((cCount - 1) / 2));
  const a0 = (ci * cCount + cj) * 3;
  const b0 = ((ci + 1) * cCount + cj) * 3;
  const c0 = ((ci + 1) * cCount + (cj + 1)) * 3;

  const vA = new THREE.Vector3(pos[a0], pos[a0 + 1], pos[a0 + 2]);
  const vB = new THREE.Vector3(pos[b0], pos[b0 + 1], pos[b0 + 2]);
  const vC = new THREE.Vector3(pos[c0], pos[c0 + 1], pos[c0 + 2]);
  const nrm = new THREE.Vector3().subVectors(vB, vA).cross(new THREE.Vector3().subVectors(vC, vA));
  const flip = outwardHintVec ? nrm.dot(outwardHintVec) < 0 : false;

  const idx = [];
  for (let i = 0; i < rCount - 1; i++) {
    for (let j = 0; j < cCount - 1; j++) {
      const a = i * cCount + j;
      const b = (i + 1) * cCount + j;
      const c = (i + 1) * cCount + (j + 1);
      const d = i * cCount + (j + 1);
      if (!flip) idx.push(a, b, c, a, c, d);
      else idx.push(a, c, b, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/* ============================================================================
 * КОНСТАНТЫ ПОПЕРЕЧНОЙ ТОПОЛОГИИ КУЗОВА (симметрично от оси x = 0 до порога/арки)
 * ============================================================================ */
const NV = 32;            // Половина поперечного сечения: colCenter = 32, всего 65 точек по ширине
const J_GRILLE = 7;       // Внутренняя граница фар / край решётки радиатора
const J_SEAM = 10;        // Шов капот-крыло / кромка лобового и крыши / шов багажника
const J_PILLAR = 12;      // Внешняя кромка стоек A/C/D и рейлинга крыши (верхняя рамка боковых окон)
const J_BELT = 19;        // Поясная линия (подоконник дверей / верхнее плечо крыла)
const J_CLAD = 28;        // Граница нижнего пластикового обвеса арок и порогов (для Кроссовера / SUV)
const J_BOT = 32;         // Нижняя кромка порога, бамперов и выреза колёсных арок

/* ============================================================================
 * ПАРАМЕТРИЧЕСКИЕ ЧЕРТЕЖИ ТРЁХ КЛАССОВ АВТОМОБИЛЕЙ
 * Каждая веха M0..M14 задаёт точные опорные сечения от заднего поддона до переднего сплиттера:
 * z: [zCenter, zSeam, zBelt, zBot], y: [yCenter, ySeam, yBelt, yBot], x: [xSeam, xBelt, xBot]
 * ============================================================================ */
const CAR_BLUEPRINTS = {
  /* ------------------------------------------------------------------------
   * 1. СЕДАН ('sedan'): Спортивный трёхобъёмный бизнес-седан (BMW M5 / Audi RS7)
   * ------------------------------------------------------------------------ */
  sedan: {
    id: 'sedan',
    zFrontAxle: 1.43,
    zRearAxle: -1.43,
    wheelRadius: 0.345,
    rimRadius: 0.256,
    tireHalfWidth: 0.136,
    frontTrackX: 0.825,
    rearTrackX: 0.845,
    ySill: 0.158,
    boxiness: 0.12,
    hoodDome: 0.032,
    hoodRibs: 0.014,
    roofCrown: 0.028,
    flankSwell: 0.032,
    doorScoop: 0.022,
    creaseSharpness: 0.012,
    hasPlasticCladding: false,
    cameraTargetY: 0.60,
    cameraFitScale: 1.0,
    archFront: {
      shape: 'round',
      halfSpanZ: 0.392,
      topY: 0.722,
      power: 0.42,
      flareAmountX: 0.024,
      flareWidthZ: 0.085,
      flareHeightY: 0.075
    },
    archRear: {
      shape: 'round',
      halfSpanZ: 0.398,
      topY: 0.730,
      power: 0.42,
      flareAmountX: 0.030,
      flareWidthZ: 0.095,
      flareHeightY: 0.085
    },
    // Вехи от заднего поддона M0 до переднего поддона M14
    milestones: [
      // M0: Задний поддон днища (завёрнут внутрь под диффузор)
      { name: 'rear_under',   steps: 3, ease: 'linear', z: [-2.06, -2.01, -1.92, -1.85], y: [0.162, 0.162, 0.160, 0.158], x: [0.46, 0.68, 0.74], cabin: 0 },
      // M1: Нижняя кромка заднего диффузора и углов бампера
      { name: 'rear_diff_bot',steps: 4, ease: 'smooth', z: [-2.33, -2.26, -2.06, -1.91], y: [0.215, 0.212, 0.195, 0.162], x: [0.58, 0.82, 0.87], cabin: 0 },
      // M2: Верх диффузора / основная полка заднего бампера
      { name: 'rear_bmp_mid', steps: 4, ease: 'smooth', z: [-2.39, -2.31, -2.10, -1.88], y: [0.510, 0.505, 0.485, 0.160], x: [0.61, 0.85, 0.90], cabin: 0 },
      // M3: Нижняя граница задних фонарей
      { name: 'tail_bot',     steps: 3, ease: 'linear', z: [-2.34, -2.27, -2.06, -1.855],y: [0.790, 0.785, 0.780, 0.158], x: [0.60, 0.86, 0.92], cabin: 0 },
      // M4: Верх задних фонарей / задняя кромка крышки багажника (стык с задней аркой z = -1.83)
      { name: 'deck_rear',    steps: 9, breakNode: true,  z: [-2.29, -2.22, -2.02, -1.835],y: [0.910, 0.900, 0.888, 0.158], x: [0.59, 0.865,0.93], cabin: 0 },
      // M5: Основание заднего стекла / начало 3-го объёма багажника (над центром задней оси)
      { name: 'cabin_rear',   steps: 10,breakNode: true,  z: [-1.65, -1.61, -1.52, -1.43], y: [0.995, 0.982, 0.958, 0.158], x: [0.595,0.905,0.955],cabin: 0.15 },
      // M6: Задний край задней двери и плавный скат крыши фастбэка (перед задней аркой z = -1.01)
      { name: 'door_rear',    steps: 10,breakNode: false, z: [-0.76, -0.78, -0.86, -0.99], y: [1.320, 1.298, 0.936, 0.158], x: [0.585,0.885,0.925],cabin: 1.0 },
      // M7: Центральная стойка B-pillar (плавная вершина купола крыши седана)
      { name: 'door_mid',     steps: 9, breakNode: false, z: [-0.10, -0.11, -0.14, -0.14], y: [1.382, 1.358, 0.910, 0.158], x: [0.595,0.880,0.918],cabin: 1.0 },
      // M8: Верхняя скруглённая рамка лобового стекла (начало стремительного наклона лобового)
      { name: 'roof_front',   steps: 10,breakNode: true,  z: [0.18,  0.15,  0.25,  0.25],  y: [1.356, 1.332, 0.892, 0.158], x: [0.602,0.885,0.922],cabin: 1.0 },
      // M9: Основание лобового стекла (cowl) / задняя кромка капота / передний шов передней двери
      { name: 'cowl',         steps: 18,breakNode: true,  z: [0.80,  0.76,  0.71,  0.71],  y: [0.878, 0.868, 0.862, 0.158], x: [0.640,0.895,0.930],cabin: 0.0 },
      // M10: Передняя кромка низкого спортивного капота / верх узких LED-фар
      { name: 'hood_front',   steps: 3, breakNode: true,  z: [2.32,  2.20,  1.92,  1.835], y: [0.655, 0.652, 0.665, 0.158], x: [0.545,0.855,0.915],cabin: 0 },
      // M11: Нижняя кромка узких агрессивных фар седана
      { name: 'optics_bot',   steps: 4, breakNode: false, z: [2.38,  2.26,  1.98,  1.91],  y: [0.576, 0.572, 0.568, 0.160], x: [0.538,0.848,0.895],cabin: 0 },
      // M12: Центральный брус переднего бампера и боковых воздухозаборников
      { name: 'front_bmp_mid',steps: 4, breakNode: false, z: [2.42,  2.31,  2.06,  1.98],  y: [0.395, 0.392, 0.390, 0.162], x: [0.530,0.832,0.875],cabin: 0 },
      // M13: Передний аэро-сплиттер (нижняя губа бампера)
      { name: 'splitter',     steps: 3, breakNode: true,  z: [2.40,  2.29,  2.08,  2.03],  y: [0.178, 0.176, 0.172, 0.162], x: [0.510,0.800,0.845],cabin: 0 },
      // M14: Передний поддон днища
      { name: 'front_under',  steps: 0, ease: 'linear', z: [2.08,  2.02,  1.94,  1.88],  y: [0.158, 0.158, 0.158, 0.158], x: [0.440,0.680,0.730],cabin: 0 }
    ]
  },

  /* ------------------------------------------------------------------------
   * 2. КРОССОВЕР ('crossover'): Двухобъёмный городской SUV (BMW X5 / Cayenne / Monjaro)
   * ------------------------------------------------------------------------ */
  crossover: {
    id: 'crossover',
    zFrontAxle: 1.43,
    zRearAxle: -1.43,
    wheelRadius: 0.388,
    rimRadius: 0.268,
    tireHalfWidth: 0.144,
    frontTrackX: 0.845,
    rearTrackX: 0.860,
    ySill: 0.225,
    boxiness: 0.24,
    hoodDome: 0.028,
    hoodRibs: 0.013,
    roofCrown: 0.026,
    flankSwell: 0.030,
    doorScoop: 0.018,
    creaseSharpness: 0.014,
    hasPlasticCladding: true,
    claddingExtrude: 0.011,
    cameraTargetY: 0.71,
    cameraFitScale: 1.05,
    archFront: {
      shape: 'round',
      halfSpanZ: 0.428,
      topY: 0.818,
      power: 0.43,
      flareAmountX: 0.028,
      flareWidthZ: 0.09,
      flareHeightY: 0.085
    },
    archRear: {
      shape: 'round',
      halfSpanZ: 0.434,
      topY: 0.826,
      power: 0.43,
      flareAmountX: 0.032,
      flareWidthZ: 0.095,
      flareHeightY: 0.09
    },
    milestones: [
      // M0: Задний поддон
      { name: 'rear_under',   steps: 3, ease: 'linear', z: [-2.05, -2.00, -1.93, -1.88], y: [0.225, 0.225, 0.225, 0.225], x: [0.48, 0.70, 0.76], cabin: 0 },
      // M1: Нижняя кромка заднего бампера / серебристой защиты
      { name: 'rear_diff_bot',steps: 4, ease: 'smooth', z: [-2.31, -2.25, -2.08, -1.93], y: [0.285, 0.282, 0.265, 0.228], x: [0.60, 0.84, 0.90], cabin: 0 },
      // M2: Полка заднего бампера под пятой дверью
      { name: 'rear_bmp_mid', steps: 5, ease: 'smooth', z: [-2.37, -2.30, -2.12, -1.91], y: [0.620, 0.615, 0.600, 0.226], x: [0.63, 0.88, 0.935],cabin: 0 },
      // M3: Нижняя граница светодиодной оптики пятой двери
      { name: 'tail_bot',     steps: 3, ease: 'linear', z: [-2.30, -2.24, -2.06, -1.885],y: [0.945, 0.940, 0.935, 0.225], x: [0.62, 0.89, 0.95], cabin: 0 },
      // M4: Основание скошенного стекла пятой двери / верх задних фонарей
      { name: 'deck_rear',    steps: 9, breakNode: true,  z: [-2.23, -2.17, -2.01, -1.87], y: [1.080, 1.072, 1.065, 0.225], x: [0.61, 0.89, 0.96], cabin: 0.08 },
      // M5: Задняя кромка длинной крыши кроссовера (основание верхнего спойлера, D-стойка)
      { name: 'cabin_rear',   steps: 10,breakNode: true,  z: [-1.58, -1.56, -1.50, -1.43], y: [1.590, 1.568, 1.085, 0.225], x: [0.60, 0.915,0.975],cabin: 1.0 },
      // M6: Задний край задней двери (C-стойка, впереди задней арки z = -0.99)
      { name: 'door_rear',    steps: 10,breakNode: false, z: [-0.82, -0.84, -0.90, -0.98], y: [1.646, 1.620, 1.070, 0.225], x: [0.625,0.915,0.955],cabin: 1.0 },
      // M7: Центральная стойка B-pillar
      { name: 'door_mid',     steps: 9, breakNode: false, z: [-0.10, -0.11, -0.14, -0.14], y: [1.662, 1.636, 1.050, 0.225], x: [0.635,0.912,0.950],cabin: 1.0 },
      // M8: Верхняя рамка лобового стекла кроссовера
      { name: 'roof_front',   steps: 10,breakNode: true,  z: [0.24,  0.21,  0.28,  0.28],  y: [1.632, 1.608, 1.036, 0.225], x: [0.640,0.915,0.952],cabin: 1.0 },
      // M9: Основание лобового стекла (cowl) / высокий капот кроссовера
      { name: 'cowl',         steps: 18,breakNode: true,  z: [0.84,  0.80,  0.75,  0.75],  y: [1.038, 1.028, 1.022, 0.225], x: [0.670,0.925,0.960],cabin: 0.0 },
      // M10: Передняя кромка высокого капота / верх матричных фар (у края арки z = +1.86)
      { name: 'hood_front',   steps: 3, breakNode: true,  z: [2.29,  2.19,  1.95,  1.865], y: [0.888, 0.882, 0.878, 0.225], x: [0.580,0.885,0.945],cabin: 0 },
      // M11: Нижняя граница фар / середина крупной решётки радиатора
      { name: 'optics_bot',   steps: 4, breakNode: false, z: [2.36,  2.26,  2.01,  1.93],  y: [0.768, 0.764, 0.764, 0.228], x: [0.575,0.875,0.925],cabin: 0 },
      // M12: Нижняя часть крупной решётки и боковых воздуховодов
      { name: 'front_bmp_mid',steps: 4, breakNode: false, z: [2.40,  2.30,  2.07,  1.99],  y: [0.515, 0.510, 0.508, 0.230], x: [0.565,0.860,0.905],cabin: 0 },
      // M13: Нижняя губа бампера с защитной накладкой
      { name: 'splitter',     steps: 3, breakNode: true,  z: [2.37,  2.27,  2.08,  2.02],  y: [0.250, 0.248, 0.242, 0.228], x: [0.540,0.825,0.875],cabin: 0 },
      // M14: Передний поддон
      { name: 'front_under',  steps: 0, ease: 'linear', z: [2.06,  2.01,  1.94,  1.89],  y: [0.225, 0.225, 0.225, 0.225], x: [0.460,0.700,0.760],cabin: 0 }
    ]
  },

  /* ------------------------------------------------------------------------
   * 3. ВНЕДОРОЖНИК ('suv'): Брутальный рамный квадратный SUV (G-Class / Tank 300)
   * ------------------------------------------------------------------------ */
  suv: {
    id: 'suv',
    zFrontAxle: 1.41,
    zRearAxle: -1.41,
    wheelRadius: 0.422,
    rimRadius: 0.248,
    tireHalfWidth: 0.152,
    frontTrackX: 0.875,
    rearTrackX: 0.875,
    ySill: 0.285,
    boxiness: 0.82,
    hoodDome: 0.042, // Высокое плоское плато капота G-Class
    hoodRibs: 0.008,
    roofCrown: 0.014,
    flankSwell: 0.012,
    doorScoop: 0.006,
    creaseSharpness: 0.018,
    hasPlasticCladding: true,
    claddingExtrude: 0.016,
    cameraTargetY: 0.82,
    cameraFitScale: 1.12,
    archFront: {
      shape: 'trapezoid',
      halfSpanZ: 0.465,
      topY: 0.905,
      flareAmountX: 0.072,
      flareWidthZ: 0.075,
      flareHeightY: 0.085
    },
    archRear: {
      shape: 'trapezoid',
      halfSpanZ: 0.468,
      topY: 0.908,
      flareAmountX: 0.074,
      flareWidthZ: 0.075,
      flareHeightY: 0.085
    },
    milestones: [
      // M0: Задний поддон рамы
      { name: 'rear_under',   steps: 3, ease: 'linear', z: [-2.04, -2.00, -1.95, -1.90], y: [0.285, 0.285, 0.285, 0.285], x: [0.52, 0.74, 0.78], cabin: 0 },
      // M1: Нижняя грань силового заднего бампера
      { name: 'rear_diff_bot',steps: 3, ease: 'linear', z: [-2.34, -2.31, -2.18, -1.94], y: [0.335, 0.335, 0.325, 0.288], x: [0.68, 0.89, 0.92], cabin: 0 },
      // M2: Верхняя полка выступающего силового заднего бампера
      { name: 'rear_bmp_mid', steps: 4, ease: 'linear', z: [-2.36, -2.33, -2.20, -1.92], y: [0.555, 0.555, 0.548, 0.286], x: [0.70, 0.90, 0.925],cabin: 0 },
      // M3: Плоская вертикальная задняя дверь (нижний уровень фонарей)
      { name: 'tail_bot',     steps: 3, ease: 'linear', z: [-2.22, -2.20, -2.13, -1.90], y: [0.630, 0.630, 0.630, 0.285], x: [0.72, 0.89, 0.92], cabin: 0 },
      // M4: Поясная линия почти вертикальной пятой двери и основания заднего стекла
      { name: 'deck_rear',    steps: 9, ease: 'linear', z: [-2.20, -2.18, -2.11, -1.885],y: [1.165, 1.162, 1.158, 0.285], x: [0.73, 0.89, 0.92], cabin: 0.1 },
      // M5: Задняя кромка высокой плоской крыши (почти вертикальная D-стойка!)
      { name: 'cabin_rear',   steps: 10,ease: 'linear', z: [-2.00, -1.98, -1.93, -1.41], y: [1.848, 1.835, 1.160, 0.285], x: [0.76, 0.895,0.922],cabin: 1.0 },
      // M6: Стойка C-pillar / задний шов задней двери (перед задним расширителем арки z = -0.94)
      { name: 'door_rear',    steps: 10,ease: 'linear', z: [-0.88, -0.88, -0.90, -0.935],y: [1.856, 1.842, 1.160, 0.285], x: [0.77, 0.895,0.920],cabin: 1.0 },
      // M7: Вертикальная центральная стойка B-pillar
      { name: 'door_mid',     steps: 9, ease: 'linear', z: [-0.14, -0.14, -0.15, -0.15], y: [1.858, 1.844, 1.158, 0.285], x: [0.775,0.895,0.920],cabin: 1.0 },
      // M8: Верхняя кромка почти вертикального плоского лобового стекла
      { name: 'roof_front',   steps: 7, ease: 'linear', z: [0.50,  0.48,  0.46,  0.46],  y: [1.848, 1.834, 1.156, 0.285], x: [0.770,0.895,0.920],cabin: 1.0 },
      // M9: Основание крутого лобового стекла / высокий плоский капот / петли передней двери
      { name: 'cowl',         steps: 18,ease: 'linear', z: [0.87,  0.86,  0.85,  0.91],  y: [1.162, 1.158, 1.154, 0.285], x: [0.740,0.895,0.920],cabin: 0.0 },
      // M10: Передняя грань плоского капота / верхняя рамка вертикального щита фар и решётки
      { name: 'hood_front',   steps: 4, ease: 'linear', z: [2.21,  2.18,  2.06,  1.885], y: [1.105, 1.098, 1.092, 0.285], x: [0.640,0.875,0.915],cabin: 0 },
      // M11: Нижняя грань вертикального щита круглых фар и решётки радиатора
      { name: 'optics_bot',   steps: 3, ease: 'linear', z: [2.23,  2.20,  2.09,  1.92],  y: [0.675, 0.672, 0.672, 0.286], x: [0.640,0.875,0.915],cabin: 0 },
      // M12: Выступающая верхняя полка силового стального переднего бампера
      { name: 'front_bmp_mid',steps: 4, ease: 'linear', z: [2.39,  2.35,  2.19,  1.97],  y: [0.605, 0.602, 0.595, 0.288], x: [0.660,0.885,0.915],cabin: 0 },
      // M13: Нижняя грань силового переднего бампера и защиты картера
      { name: 'splitter',     steps: 3, ease: 'linear', z: [2.36,  2.32,  2.17,  2.00],  y: [0.320, 0.318, 0.312, 0.288], x: [0.630,0.860,0.895],cabin: 0 },
      // M14: Передний поддон рамы
      { name: 'front_under',  steps: 0, ease: 'linear', z: [2.04,  2.00,  1.94,  1.90],  y: [0.285, 0.285, 0.285, 0.285], x: [0.520,0.740,0.780],cabin: 0 }
    ]
  }
};

/**
 * Монотонная кубическая сплайн-интерполяция Эрмита (Fritsch-Carlson) без осцилляций и угловатых изломов.
 * В узлах с breakNode = true касательная обнуляется/разрывается для чётких кузовных рёбер (cowl, кромка капота, багажник).
 */
function evalHermiteMilestones(milestones, getter) {
  const n = milestones.length;
  const vals = milestones.map(getter);
  const tangents = new Array(n).fill(0);

  for (let k = 0; k < n; k++) {
    if (k === 0) {
      tangents[k] = vals[1] - vals[0];
    } else if (k === n - 1) {
      tangents[k] = vals[n - 1] - vals[n - 2];
    } else if (milestones[k].breakNode) {
      tangents[k] = 0;
    } else {
      const d0 = vals[k] - vals[k - 1];
      const d1 = vals[k + 1] - vals[k];
      if (d0 * d1 <= 0) {
        tangents[k] = 0;
      } else {
        tangents[k] = 0.5 * (d0 + d1);
        const maxSlope = 2.5 * Math.min(Math.abs(d0), Math.abs(d1));
        tangents[k] = clamp(tangents[k], -maxSlope, maxSlope);
      }
    }
  }

  return (segIdx, t, isLinearSeg) => {
    const v0 = vals[segIdx];
    const v1 = vals[segIdx + 1];
    if (isLinearSeg) return lerp(v0, v1, t);
    const m0 = milestones[segIdx].breakNode ? (v1 - v0) * 0.65 : tangents[segIdx];
    const m1 = milestones[segIdx + 1].breakNode ? (v1 - v0) * 0.65 : tangents[segIdx + 1];
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * v0 + h10 * m0 + h01 * v1 + h11 * m1;
  };
}

/**
 * Генерирует полную симметричную монолитную сетку кузова по чертежу bp (CAR_BLUEPRINTS[classId])
 * и возвращает мастер-сетку + словарь индексов всех вех milestoneIdx.
 */
function buildMonolithicBodyGrid(bp) {
  const milestones = bp.milestones;
  const milestoneIdx = {};
  const stations = [];
  const useLinear = bp.id === 'suv';

  const zSplines = [0, 1, 2, 3].map((idx) => evalHermiteMilestones(milestones, (m) => m.z[idx]));
  const ySplines = [0, 1, 2, 3].map((idx) => evalHermiteMilestones(milestones, (m) => m.y[idx]));
  const xSplines = [0, 1, 2].map((idx) => evalHermiteMilestones(milestones, (m) => m.x[idx]));

  for (let m = 0; m < milestones.length - 1; m++) {
    const mA = milestones[m];
    const mB = milestones[m + 1];
    milestoneIdx[mA.name] = stations.length;

    const steps = mA.steps;
    const isWindshieldSeg = mA.name === 'roof_front';
    const isLinearSeg = useLinear || isWindshieldSeg || m === 0 || m === milestones.length - 2;
    for (let s = 0; s < steps; s++) {
      const rawT = s / steps;
      const zVals = zSplines.map((fn) => fn(m, rawT, isLinearSeg));
      const yVals = ySplines.map((fn) => fn(m, rawT, isLinearSeg));

      // Натяжной современный профиль лобового стекла и стоек A: прямой стремительный наклон + мягкое скругление у крыши
      if (isWindshieldSeg && !useLinear) {
        const bow = 0.022 * Math.sin(rawT * Math.PI) * (1 - rawT * 0.45);
        yVals[0] += bow;
        yVals[1] += bow * 0.92;
      }

      stations.push({
        segName: mA.name,
        segT: rawT,
        z: zVals,
        y: yVals,
        x: xSplines.map((fn) => fn(m, rawT, isLinearSeg)),
        cabin: lerp(mA.cabin, mB.cabin, smoothstep(0, 1, rawT))
      });
    }
  }

  const lastM = milestones[milestones.length - 1];
  milestoneIdx[lastM.name] = stations.length;
  stations.push({
    segName: lastM.name,
    segT: 0,
    z: [...lastM.z],
    y: [...lastM.y],
    x: [...lastM.x],
    cabin: lastM.cabin
  });

  // Строим поперечное сечение для каждой продольной станции
  const rows = [];
  const iCowl = milestoneIdx.cowl;
  const iHoodFront = milestoneIdx.hood_front;
  const iDoorRear = milestoneIdx.door_rear;

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const [z0, zSeam, zBelt, zBot] = st.z;
    const [y0, ySeam, yBelt, yBotBase] = st.y;
    const [xSeam, xBelt, xBot] = st.x;
    const cab = st.cabin;
    const boxy = bp.boxiness;

    // Продольный фактор капота (0 у лобового стекла, 1 у носа капота)
    const inHood = i >= iCowl && i <= iHoodFront;
    const hoodTz = inHood ? (i - iCowl) / Math.max(1, iHoodFront - iCowl) : 0;
    const hoodEnv = inHood ? Math.sin(clamp(hoodTz, 0, 1) * Math.PI) : 0;

    // Продольный фактор дверей (для нижней выштамповки борта между арками)
    const inDoors = i >= iDoorRear && i <= iCowl;
    const doorTz = inDoors ? (i - iDoorRear) / Math.max(1, iCowl - iDoorRear) : 0;
    const doorScoopEnv = inDoors ? Math.sin(doorTz * Math.PI) : 0;

    // Вычисляем правую половину сечения j = 0..NV (x >= 0)
    const halfPts = new Array(NV + 1);

    // Высота нижней кромки борта с учётом точного выреза передней и задней колёсных арок
    const archYFront = evalArchCutoutY(zBot, bp.zFrontAxle, bp.archFront, bp.ySill);
    const archYRear = evalArchCutoutY(zBot, bp.zRearAxle, bp.archRear, bp.ySill);
    const isFlankSpan = i >= milestoneIdx.deck_rear && i <= milestoneIdx.hood_front;
    const yBotActual = isFlankSpan
      ? Math.max(yBotBase, archYFront, archYRear)
      : yBotBase;

    for (let j = 0; j <= NV; j++) {
      let px = 0;
      let py = 0;
      let pz = 0;

      if (j <= J_BELT) {
        // Единая C2-гладкая кривая обвода в плане от центра (j = 0) до плечевой линии (j = J_BELT):
        // полностью исключает вертикальные заломы нормалей на переднем/заднем бамперах и стыке капота с крылом!
        const planExp = lerp(2.15, 2.85, boxy);
        const crownExp = lerp(1.95, 2.55, boxy);

        if (j <= J_SEAM) {
          const t = j / J_SEAM; // 0..1
          px = xSeam * t;
          const xNorm = clamp(px / Math.max(0.01, xBelt), 0, 1);

          // Плавный обвод по всей ширине (вне кабины) и точный контур рамки стекла (в кабине)
          const zUnified = lerp(z0, zBelt, Math.pow(xNorm, planExp));
          const zCabin = lerp(z0, zSeam, Math.pow(t, planExp));
          pz = lerp(zUnified, zCabin, cab);

          const yUnified = lerp(y0, yBelt, Math.pow(xNorm, crownExp));
          const yCabin = lerp(y0, ySeam, Math.pow(t, crownExp)) + bp.roofCrown * (1 - t * t);
          py = lerp(yUnified, yCabin, cab);

          // Скульптурный рельеф капота (power dome + продольные силовые рёбра)
          if (inHood) {
            if (bp.id === 'suv') {
              const plateau = 1.0 - smoothstep(0.64, 0.84, t);
              py += bp.hoodDome * plateau * Math.sin(Math.pow(hoodTz, 0.75) * Math.PI);
            } else {
              const dome = bp.hoodDome * (1 - t * t) * hoodEnv;
              const ribDist = Math.abs(t - 0.56);
              const rib = bp.hoodRibs * Math.exp(-(ribDist * ribDist) / 0.016) * hoodEnv;
              py += dome + rib;
            }
          }
        } else {
          // ЗОНА СТОЕК, БОКОВОГО ОСТЕКЛЕНИЯ, ВЕРХНЕЙ ПОЛКИ КРЫЛЬЕВ И ОПТИКИ (J_SEAM .. J_BELT)
          const s = (j - J_SEAM) / (J_BELT - J_SEAM); // 0..1
          const pillarFrac = (J_PILLAR - J_SEAM) / (J_BELT - J_SEAM);

          let xCab;
          let yCab;
          if (s <= pillarFrac) {
            const u = s / pillarFrac;
            xCab = lerp(xSeam, lerp(xSeam, xBelt, 0.24), smoothstep(0, 1, u));
            yCab = lerp(ySeam, ySeam - (ySeam - yBelt) * 0.075, u * u);
          } else {
            const u = (s - pillarFrac) / (1 - pillarFrac);
            const glassStartX = lerp(xSeam, xBelt, 0.24);
            const glassStartY = ySeam - (ySeam - yBelt) * 0.075;
            xCab = lerp(glassStartX, xBelt, Math.pow(u, lerp(0.88, 0.96, boxy))) +
              0.012 * (1 - boxy * 0.6) * Math.sin(u * Math.PI);
            yCab = lerp(glassStartY, yBelt, u);
          }

          // Линейно-гладкое приращение X без нулевой производной на J_SEAM
          const xDeck = lerp(xSeam, xBelt, s);
          const xNorm = clamp(xDeck / Math.max(0.01, xBelt), 0, 1);
          const yDeck = lerp(y0, yBelt, Math.pow(xNorm, crownExp)) +
            0.009 * (1 - boxy * 0.5) * Math.sin(s * Math.PI);

          const zUnified = lerp(z0, zBelt, Math.pow(xNorm, planExp));
          const zCabin = lerp(zSeam, zBelt, smoothstep(0, 1, s));

          px = lerp(xDeck, xCab, cab);
          py = lerp(yDeck, yCab, cab);
          pz = lerp(zUnified, zCabin, cab);
        }
      } else {
        // 3. БОРТ КУЗОВА (крылья, двери, боковины бамперов, вырезы и расширители колёсных арок)
        const f = (j - J_BELT) / (J_BOT - J_BELT); // 0 у поясной линии, 1 у нижней кромки/арки
        pz = lerp(zBelt, zBot, smoothstep(0, 1, f));
        py = lerp(yBelt, yBotActual, f);

        const baseFlankX = lerp(xBelt, xBot, smoothstep(0, 1, f));
        // Плечевая выштамповка (острое продольное ребро под линией остекления)
        const creaseDist = (f - 0.14) / 0.11;
        const shoulderCrease = bp.creaseSharpness * Math.exp(-(creaseDist * creaseDist));
        // Общий объём борта
        const swell = bp.flankSwell * Math.sin(f * Math.PI * 0.85);
        // Светоловушка (подштамповка) в нижней трети дверей
        const scoop = -bp.doorScoop * doorScoopEnv * Math.sin(clamp((f - 0.36) / 0.52, 0, 1) * Math.PI);

        // Расширение колёсных арок (точно вдоль контура передней и задней арки)
        let archFlare = 0;
        if (isFlankSpan) {
          archFlare = Math.max(
            evalArchFlareX(pz, py, bp.zFrontAxle, bp.archFront, bp.ySill),
            evalArchFlareX(pz, py, bp.zRearAxle, bp.archRear, bp.ySill)
          );
        }

        // Рельеф пластикового обвеса по периметру арок и порогов для Кроссовера / Внедорожника
        let cladStep = 0;
        if (bp.hasPlasticCladding && j >= J_CLAD && i >= milestoneIdx.rear_diff_bot && i <= milestoneIdx.splitter) {
          const ct = smoothstep(J_CLAD - 0.5, J_CLAD + 1.2, j);
          cladStep = (bp.claddingExtrude || 0.012) * ct;
        }

        px = baseFlankX + shoulderCrease + swell + scoop + archFlare + cladStep;
      }

      halfPts[j] = [px, py, pz];
    }

    // Собираем полное симметричное сечение: от левого по ходу борта (-X?.. нет, col=0 => x < 0, col=2*NV => x > 0)
    const fullRow = new Array(2 * NV + 1);
    fullRow[NV] = [0, halfPts[0][1], halfPts[0][2]];
    for (let j = 1; j <= NV; j++) {
      const pt = halfPts[j];
      fullRow[NV - j] = [-pt[0], pt[1], pt[2]];
      fullRow[NV + j] = [pt[0], pt[1], pt[2]];
    }
    rows.push(fullRow);
  }

  return {
    master: computeMasterHullGrid(rows),
    rows,
    milestoneIdx
  };
}

/**
 * Классифицирует каждый квад (i, col) монолитного кузова по его принадлежности к одной из зон
 * и типу материала (крашеный металл, остекление, чёрный пластик/решётка, оптика).
 */
function classifyHullQuad(bp, mIdx, i, col) {
  // j = 0..NV-1 — расстояние квада от центральной оси автомобиля к борту
  const j = col >= NV ? col - NV : (NV - 1 - col);

  const iRearDiffBot = mIdx.rear_diff_bot;
  const iRearBmpMid = mIdx.rear_bmp_mid;
  const iTailBot = mIdx.tail_bot;
  const iDeckRear = mIdx.deck_rear;
  const iCabinRear = mIdx.cabin_rear;
  const iDoorRear = mIdx.door_rear;
  const iDoorMid = mIdx.door_mid;
  const iRoofFront = mIdx.roof_front;
  const iCowl = mIdx.cowl;
  const iHoodFront = mIdx.hood_front;
  const iOpticsBot = mIdx.optics_bot;
  const iFrontBmpMid = mIdx.front_bmp_mid;
  const iSplitter = mIdx.splitter;

  // 1. Задний поддон и диффузор
  if (i < iRearDiffBot) {
    return { zone: 'rear_bumper', surface: 'dark_trim' };
  }
  if (i < iRearBmpMid) {
    if (j < J_SEAM) return { zone: 'rear_bumper', surface: 'dark_trim' };
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'rear_bumper', surface: 'cladding' };
    return { zone: 'rear_bumper', surface: 'paint' };
  }

  // 2. Задний бампер до линии фонарей
  if (i < iTailBot) {
    if (bp.id === 'suv') {
      // На рамном SUV M2..M3 — нижняя часть плоской задней двери и углы кузова
      if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'rear_bumper', surface: 'cladding' };
      return { zone: 'rear_bumper', surface: 'paint' };
    }
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'rear_bumper', surface: 'cladding' };
    return { zone: 'rear_bumper', surface: 'paint' };
  }

  // 3. Полоса задней оптики (iTailBot .. iDeckRear)
  if (i < iDeckRear) {
    if (bp.id === 'suv') {
      // У рамного внедорожника вертикально-квадратные фонари по углам кузова (j = 10..19), в центре — дверь с запаской
      if (j >= J_SEAM && j < J_BELT) return { zone: 'headlights', surface: 'taillight' };
      if (j < J_SEAM) return { zone: 'rear_bumper', surface: 'paint' };
      if (j >= J_CLAD) return { zone: 'fenders', surface: 'cladding' };
      return { zone: 'fenders', surface: 'paint' };
    }
    // У Седана и Кроссовера — современная сплошная 3D LED-балка во всю ширину кормы
    if (j < J_BELT) return { zone: 'headlights', surface: 'taillight' };
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'rear_bumper', surface: 'cladding' };
    return { zone: 'rear_bumper', surface: 'paint' };
  }

  // 4. Задняя палуба багажника (Седан) / Стекло пятой двери (Кроссовер & Внедорожник) + Задние крылья (iDeckRear .. iCabinRear)
  if (i < iCabinRear) {
    if (bp.id === 'sedan') {
      if (j < J_SEAM) return { zone: 'rear_bumper', surface: 'paint' }; // Крышка багажника седана
      return { zone: 'fenders', surface: 'paint' };
    }
    // Кроссовер и Внедорожник (двухобъёмный кузов): здесь идёт заднее стекло пятой двери и задние стойки D-pillar!
    if (j < J_SEAM) return { zone: 'roof', surface: 'glass' };
    if (j < J_PILLAR) return { zone: 'roof', surface: 'paint_roof' };
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'fenders', surface: 'cladding' };
    return { zone: 'fenders', surface: 'paint' };
  }

  // 5. Задняя часть кабины и задние крылья над аркой (iCabinRear .. iDoorRear)
  if (i < iDoorRear) {
    if (bp.id === 'sedan') {
      // Покатое заднее стекло фастбэк-седана + стойки C + заднее треугольное окошко
      if (j < J_SEAM) return { zone: 'roof', surface: 'glass' };
      if (j < J_PILLAR) return { zone: 'roof', surface: 'paint_roof' };
      if (j < J_BELT) {
        // Изгиб Хофмайстера: задняя половина — широкая крашеная стойка C, передняя — задняя форточка
        const tSeg = (i - iCabinRear) / Math.max(1, iDoorRear - iCabinRear);
        if (tSeg < 0.45) return { zone: 'roof', surface: 'paint_roof' };
        return { zone: 'roof', surface: 'glass' };
      }
      return { zone: 'fenders', surface: 'paint' };
    }

    // Кроссовер и Внедорожник: полноценная крыша над багажным отсеком + боковое окно багажника!
    if (j < J_PILLAR) return { zone: 'roof', surface: 'paint_roof' };
    if (j < J_BELT) {
      const tSeg = (i - iCabinRear) / Math.max(1, iDoorRear - iCabinRear);
      if (tSeg < 0.16) return { zone: 'roof', surface: 'paint_roof' }; // Стойка D
      if (tSeg > 0.88) return { zone: 'roof', surface: 'pillar_black' }; // Стойка C
      return { zone: 'roof', surface: 'glass' };
    }
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'fenders', surface: 'cladding' };
    return { zone: 'fenders', surface: 'paint' };
  }

  // 6. Задние и передние двери + крыша + боковые окна + лобовое стекло (iDoorRear .. iCowl)
  if (i < iCowl) {
    // Верх кабины (крыша либо лобовое стекло)
    if (j < J_SEAM) {
      if (i >= iRoofFront) return { zone: 'roof', surface: 'glass' }; // Лобовое стекло
      return { zone: 'roof', surface: 'paint_roof' };                 // Панель крыши
    }
    // Продольные дуги крыши и передние стойки A-pillar
    if (j < J_PILLAR) {
      return { zone: 'roof', surface: 'paint_roof' };
    }
    // Боковое остекление передних и задних дверей + аккуратная узкая чёрная стойка B-pillar + уголок зеркала
    if (j < J_BELT) {
      if (i === iDoorMid) return { zone: 'roof', surface: 'pillar_black' };
      if (i === iCowl - 1 && j >= J_BELT - 3) return { zone: 'mirrors', surface: 'pillar_black' };
      return { zone: 'roof', surface: 'glass' };
    }
    // Филёнки передних и задних дверей
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'doors', surface: 'cladding' };
    return { zone: 'doors', surface: 'paint' };
  }

  // 7. Передний объём: капот и передние крылья с колёсной аркой (iCowl .. iHoodFront)
  if (i < iHoodFront) {
    if (j < J_SEAM) return { zone: 'hood', surface: 'paint' };
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'fenders', surface: 'cladding' };
    return { zone: 'fenders', surface: 'paint' };
  }

  // 8. Пояс передней оптики и верхней решётки радиатора (iHoodFront .. iOpticsBot)
  if (i < iOpticsBot) {
    if (j < J_GRILLE) return { zone: 'front_bumper', surface: 'grille_hole' };
    if (j < J_BELT) return { zone: 'headlights', surface: 'headlight' };
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'front_bumper', surface: 'cladding' };
    return { zone: 'front_bumper', surface: 'paint' };
  }

  // 9. Основной брус переднего бампера, решётка радиатора и утопленные боковые воздуховоды (iOpticsBot .. iFrontBmpMid)
  if (i < iFrontBmpMid) {
    if (bp.id === 'crossover' && j < J_GRILLE) {
      return { zone: 'front_bumper', surface: 'grille_hole' };
    }
    if (bp.id === 'sedan' && j < J_GRILLE && i < iOpticsBot + 2) {
      return { zone: 'front_bumper', surface: 'grille_hole' };
    }
    // Утопленные боковые спортивные воздухозаборники точно по геометрии кузова (без накладных ступенек!)
    if (bp.id === 'sedan' && i >= iOpticsBot + 1 && j >= J_SEAM + 1 && j <= J_BELT - 2) {
      return { zone: 'front_bumper', surface: 'grille_hole' };
    }
    if (bp.id === 'crossover' && i >= iOpticsBot + 1 && j >= J_BELT - 4 && j <= J_BELT - 2) {
      return { zone: 'front_bumper', surface: 'grille_hole' };
    }
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'front_bumper', surface: 'cladding' };
    return { zone: 'front_bumper', surface: 'paint' };
  }

  // 10. Нижняя часть переднего бампера, сплиттер и поддон
  if (i < iSplitter) {
    if (j < J_GRILLE) return { zone: 'front_bumper', surface: 'dark_trim' };
    if (bp.hasPlasticCladding && j >= J_CLAD) return { zone: 'front_bumper', surface: 'cladding' };
    return { zone: 'front_bumper', surface: 'paint' };
  }

  return { zone: 'front_bumper', surface: 'dark_trim' };
}

/**
 * Процедурная студийная HDR/PMREM карта детейлинг-бокса (световой туннель 5500K + настенные стрипбоксы + янтарный блик)
 */
function createDetailingEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x141a24);

  const room = new THREE.Mesh(
    new THREE.BoxGeometry(26, 14, 30),
    new THREE.MeshBasicMaterial({ color: 0x1f2836, side: THREE.BackSide })
  );
  room.position.y = 5;
  envScene.add(room);

  const floorEnv = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 30),
    new THREE.MeshBasicMaterial({ color: 0x0b0f15 })
  );
  floorEnv.rotation.x = -Math.PI / 2;
  floorEnv.position.y = -1.8;
  envScene.add(floorEnv);

  const brightWhite = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.4, 4.55, 4.8) });
  const softFillWhite = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.85, 2.0, 2.25) });
  const warmAmberStrip = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.3, 2.0, 0.58) });

  const addStrip = (w, h, d, x, y, z, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    envScene.add(m);
  };

  // Потолочные продольные и поперечные LED-линии детейлинг-туннеля
  addStrip(0.28, 0.1, 12.0, -1.6, 5.5, 0, brightWhite);
  addStrip(0.28, 0.1, 12.0, 1.6, 5.5, 0, brightWhite);
  addStrip(0.22, 0.1, 10.6, 0, 5.6, 0, brightWhite);
  for (let z = -5; z <= 5; z += 2.0) {
    addStrip(3.4, 0.1, 0.22, 0, 5.5, z, brightWhite);
  }

  // Широкие боковые настенные софтбоксы (формируют ровный дорогой блик по дверям и аркам)
  addStrip(0.12, 1.25, 12.0, -5.8, 1.75, 0, brightWhite);
  addStrip(0.12, 1.25, 12.0, 5.8, 1.75, 0, brightWhite);
  addStrip(0.12, 0.5, 12.0, -5.8, 3.45, 0, softFillWhite);
  addStrip(0.12, 0.5, 12.0, 5.8, 3.45, 0, softFillWhite);

  // Передний и задний заполняющий свет
  addStrip(5.8, 1.3, 0.12, 0, 2.3, 8.4, softFillWhite);
  addStrip(5.8, 1.3, 0.12, 0, 2.3, -8.4, softFillWhite);

  // Тёплый инспекционный акцент студии
  addStrip(0.16, 0.22, 8.8, -4.8, 4.25, 1.0, warmAmberStrip);
  addStrip(0.16, 0.22, 8.8, 4.8, 4.25, -1.0, warmAmberStrip);

  const renderTarget = pmrem.fromScene(envScene, 0.024);
  pmrem.dispose();
  return renderTarget.texture;
}

/**
 * Мягкая контактная тень AO под автомобилем на подиуме
 */
function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  ctx.save();
  ctx.translate(256, 256);
  ctx.scale(0.54, 1.0);
  const grad = ctx.createRadialGradient(0, 0, 36, 0, 0, 228);
  grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.96)');
  grad.addColorStop(0.60, 'rgba(0, 0, 0, 0.80)');
  grad.addColorStop(0.84, 'rgba(0, 0, 0, 0.30)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 228, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Цифровая панорамная панель приборов и мультимедиа в салоне
 */
function createDashboardScreenTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#090f17';
  ctx.fillRect(0, 0, 512, 128);

  // Шкалы цифровой приборки
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(105, 66, 38, Math.PI * 0.8, Math.PI * 2.2);
  ctx.stroke();

  ctx.strokeStyle = '#f5a524';
  ctx.beginPath();
  ctx.arc(198, 66, 38, Math.PI * 0.8, Math.PI * 2.0);
  ctx.stroke();

  ctx.fillStyle = '#f1f5f9';
  ctx.font = '700 23px sans-serif';
  ctx.fillText('0', 98, 74);
  ctx.font = '600 14px sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('P · READY', 166, 72);

  // Экран мультимедиа
  ctx.fillStyle = '#111d2c';
  ctx.fillRect(272, 18, 218, 92);
  ctx.strokeStyle = '#f5a524';
  ctx.lineWidth = 2;
  ctx.strokeRect(272, 18, 218, 92);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 18px sans-serif';
  ctx.fillText('ГРАНЬ STUDIO 3D', 292, 54);
  ctx.fillStyle = '#38bdf8';
  ctx.font = '600 13.5px sans-serif';
  ctx.fillText('PPF 200μm · CERAMIC 9H', 292, 84);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class DetailingCarScene {
  constructor(container, options = {}) {
    this.container = container;
    this.onZoneToggle = options.onZoneToggle || (() => {});
    this.onZoneHover = options.onZoneHover || (() => {});

    this.selectedZones = new Set(options.initialZones || []);
    this.hoveredZone = null;
    this.basePaintHex = options.initialPaintHex || '#214F94';
    this.currentClassId = CAR_BLUEPRINTS[options.initialClassId] ? options.initialClassId : 'sedan';

    this.interiorViewActive = false;
    this.glassTargetOpacity = 0.76;
    this.roofTargetOpacity = 1.0;
    this.currentGlassOpacity = 0.76;
    this.currentRoofOpacity = 1.0;

    // Кэш собранных 3D-моделей по классам ('sedan' | 'crossover' | 'suv')
    this.modelsByClass = new Map();
    this.activeModel = null;

    // Анимация плавного появления кузова при переключении класса и перелёт камеры
    this.classSwitchAnim = 1.0;
    this.cameraTween = null;
    this.disposed = false;

    this.dashboardTex = createDashboardScreenTexture();

    this.initEngine();
    this.buildStudioStage();
    this.activateCarClass(this.currentClassId, true);
    this.setupInteractions();

    this.clock = new THREE.Clock();
    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
  }

  initEngine() {
    const width = Math.max(this.container.clientWidth || 360, 280);
    const height = Math.max(this.container.clientHeight || 300, 220);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f1319);
    this.scene.fog = new THREE.FogExp2(0x0f1319, 0.086);

    this.camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 50);
    this.activePreset = 'hero';
    this.userMovedCamera = false;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    this.envMap = createDetailingEnvironment(this.renderer);
    this.scene.environment = this.envMap;

    // Студийный свет детейлинг-бокса
    const hemi = new THREE.HemisphereLight(0xdce8f8, 0x161e2a, 0.88);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.9);
    keyLight.position.set(4.4, 6.8, 5.0);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8ddff, 1.15);
    fillLight.position.set(-4.8, 3.8, -3.6);
    this.scene.add(fillLight);

    const rimAmber = new THREE.SpotLight(0xffb443, 2.1, 18, Math.PI * 0.36, 0.65, 1.0);
    rimAmber.position.set(-3.8, 3.4, 4.6);
    rimAmber.target.position.set(0, 0.65, 0);
    this.scene.add(rimAmber);
    this.scene.add(rimAmber.target);

    const rearFill = new THREE.DirectionalLight(0xe4eeff, 1.15);
    rearFill.position.set(1.6, 3.2, -6.0);
    this.scene.add(rearFill);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.enablePan = false;
    this.controls.minDistance = 2.1;
    this.controls.maxDistance = 9.6;
    this.controls.minPolarAngle = 0.22;
    this.controls.maxPolarAngle = Math.PI * 0.482;
    this.controls.target.set(0, 0.62, 0.05);

    this.carStageRoot = new THREE.Group();
    this.scene.add(this.carStageRoot);

    this.applyImmediatePreset('hero');

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.onWindowResize = () => this.handleResize();
    window.addEventListener('resize', this.onWindowResize);
  }

  buildStudioStage() {
    const stageGroup = new THREE.Group();

    // Тёмный эпоксидный пол бокса с плавным растворением в fog (без линии горизонта)
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(28, 64),
      new THREE.MeshStandardMaterial({
        color: 0x0e1218,
        roughness: 0.64,
        metalness: 0.18,
        envMapIntensity: 0.24
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.031;
    floor.raycast = () => {};
    stageGroup.add(floor);

    // Потолочная световая LED-рамка детейлинг-бокса (высота 2.66 м с запасом над высоким внедорожником)
    const ledFrameGroup = new THREE.Group();
    ledFrameGroup.position.y = 2.66;
    const ledBarMat = new THREE.MeshBasicMaterial({
      color: 0xf0f6ff,
      transparent: true,
      opacity: 0.88
    });
    const ledHousingMat = new THREE.MeshBasicMaterial({ color: 0x1b232f });

    const addCeilingBeam = (w, h, d, x, y, z) => {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.05, h, d + 0.05), ledHousingMat);
      housing.position.set(x, y + 0.025, z);
      housing.raycast = () => {};
      ledFrameGroup.add(housing);

      const diffuser = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.65, d), ledBarMat);
      diffuser.position.set(x, y, z);
      diffuser.raycast = () => {};
      ledFrameGroup.add(diffuser);
    };

    addCeilingBeam(0.085, 0.036, 5.4, -1.42, 0, 0);
    addCeilingBeam(0.085, 0.036, 5.4, 1.42, 0, 0);
    addCeilingBeam(0.065, 0.036, 5.0, 0, 0, 0);
    for (const zPos of [-2.66, -1.33, 0, 1.33, 2.66]) {
      addCeilingBeam(2.92, 0.036, 0.078, 0, 0, zPos);
    }
    stageGroup.add(ledFrameGroup);

    // Фоновые вертикальные световые пилоны стен бокса
    const wallPillarMat = new THREE.MeshBasicMaterial({
      color: 0x3b4d66,
      transparent: true,
      opacity: 0.34
    });
    for (const px of [-3.7, 0, 3.7]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.4, 0.08), wallPillarMat);
      pillar.position.set(px, 1.65, -5.9);
      pillar.raycast = () => {};
      stageGroup.add(pillar);
    }

    // Круглый поворотный подиум: верхняя плоскость строго на высоте y = 0.000!
    const podiumMat = new THREE.MeshPhysicalMaterial({
      color: 0x181f2a,
      roughness: 0.22,
      metalness: 0.46,
      clearcoat: 0.65,
      clearcoatRoughness: 0.14
    });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(3.02, 3.14, 0.03, 72), podiumMat);
    podium.position.y = -0.015;
    podium.raycast = () => {};
    stageGroup.add(podium);

    // Янтарное LED-кольцо по периметру подиума
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.97, 3.015, 96),
      new THREE.MeshBasicMaterial({
        color: 0xf5a524,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.74
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.0012;
    ring.raycast = () => {};
    stageGroup.add(ring);

    // Внутреннее разметочное кольцо подиума
    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(2.28, 2.295, 96),
      new THREE.MeshBasicMaterial({
        color: 0x39475c,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.52
      })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.0012;
    innerRing.raycast = () => {};
    stageGroup.add(innerRing);

    // Контактная тень под кузовом
    this.contactShadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(5.05, 5.48),
      new THREE.MeshBasicMaterial({
        map: createContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.92
      })
    );
    this.contactShadowMesh.rotation.x = -Math.PI / 2;
    this.contactShadowMesh.position.y = 0.002;
    this.contactShadowMesh.raycast = () => {};
    stageGroup.add(this.contactShadowMesh);

    this.scene.add(stageGroup);
  }

  /* ==========================================================================
   * СБОРКА ПОЛНОЦЕННОЙ 3D-МОДЕЛИ ВЫБРАННОГО КУЗОВА ('sedan' | 'crossover' | 'suv')
   * ========================================================================== */
  buildCarModelForClass(classId) {
    const bp = CAR_BLUEPRINTS[classId] || CAR_BLUEPRINTS.sedan;
    const model = {
      classId: bp.id,
      bp,
      root: new THREE.Group(),
      zoneMeshes: new Map(),
      zoneOutlines: new Map(),
      interactiveTargets: [],
      fadingRoofMaterials: [],
      fadingGlassMaterials: []
    };

    const registerPart = (zoneId, mesh, opts = {}) => {
      mesh.userData.zoneId = zoneId;
      mesh.userData.highlightable = opts.highlightable !== false;
      mesh.userData.isRoofFade = Boolean(opts.isRoofFade);

      if (!model.zoneMeshes.has(zoneId)) {
        model.zoneMeshes.set(zoneId, []);
        model.zoneOutlines.set(zoneId, []);
      }
      model.zoneMeshes.get(zoneId).push(mesh);
      model.interactiveTargets.push(mesh);

      if (opts.outlineGeometry) {
        const lineMat = new THREE.LineBasicMaterial({
          color: 0xffdf85,
          transparent: true,
          opacity: 0.0,
          depthTest: true
        });
        const outline = new THREE.LineSegments(opts.outlineGeometry, lineMat);
        outline.raycast = () => {};
        model.root.add(outline);
        model.zoneOutlines.get(zoneId).push(outline);
      } else if (opts.autoOutline && mesh.geometry) {
        const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, opts.edgeThreshold || 38);
        const lineMat = new THREE.LineBasicMaterial({
          color: 0xffdf85,
          transparent: true,
          opacity: 0.0,
          depthTest: true
        });
        const outline = new THREE.LineSegments(edgesGeo, lineMat);
        outline.raycast = () => {};
        mesh.add(outline);
        model.zoneOutlines.get(zoneId).push(outline);
      }
      return mesh;
    };

    const makeBodyPaintMat = (extra = {}) => {
      const mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(this.basePaintHex),
        metalness: 0.78,
        roughness: 0.16,
        clearcoat: 1.0,
        clearcoatRoughness: 0.045,
        envMapIntensity: 1.85,
        ...extra
      });
      mat.userData.isBodyPaint = true;
      mat.userData.baseColor = new THREE.Color(this.basePaintHex);
      mat.userData.baseEmissive = new THREE.Color(0x000000);
      return mat;
    };

    // 1. Генерируем единую монолитную сетку кузова и классификацию каждого квада
    const { master, rows, milestoneIdx } = buildMonolithicBodyGrid(bp);
    const qRows = master.rCount - 1;
    const qCols = master.cCount - 1;
    const quadTable = new Array(qRows);
    for (let i = 0; i < qRows; i++) {
      quadTable[i] = new Array(qCols);
      for (let c = 0; c < qCols; c++) {
        quadTable[i][c] = classifyHullQuad(bp, milestoneIdx, i, c);
      }
    }

    // Базовые некрашеные материалы (highlightable: false — никогда не желтеют при выборе зоны!)
    const mattePlasticMat = new THREE.MeshStandardMaterial({
      color: 0x161a21,
      roughness: 0.62,
      metalness: 0.16
    });
    const glossBlackTrimMat = new THREE.MeshPhysicalMaterial({
      color: 0x0e1218,
      roughness: 0.14,
      metalness: 0.55,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05
    });
    const darkGrilleBaseMat = new THREE.MeshStandardMaterial({
      color: 0x0b0e13,
      roughness: 0.45,
      metalness: 0.35
    });

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0c1622,
      metalness: 0.12,
      roughness: 0.035,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: this.currentGlassOpacity,
      envMapIntensity: 2.15,
      side: THREE.DoubleSide
    });
    model.fadingGlassMaterials.push(glassMat);

    // 2. Извлекаем крашеные кузовные зоны из монолитной сетки с общими C1-нормалями + точными линиями расшивки
    const shutlineMat = new THREE.LineBasicMaterial({
      color: 0x06090e,
      transparent: true,
      opacity: 0.58,
      depthTest: true
    });

    const paintedZones = ['hood', 'front_bumper', 'fenders', 'doors', 'rear_bumper'];
    for (const zId of paintedZones) {
      const pred = (i, c) => quadTable[i][c].zone === zId && quadTable[i][c].surface === 'paint';
      const geo = extractHullSubGeometry(master, pred);
      if (geo) {
        const outlineGeo = buildZonePerimeterGeometry(master, pred, 0.0020);
        const mesh = new THREE.Mesh(geo, makeBodyPaintMat());
        registerPart(zId, mesh, { highlightable: true, outlineGeometry: outlineGeo });
        model.root.add(mesh);

        // Тонкая заводская тёмная расшивка зазоров между панелями кузова
        const seamGeo = buildZonePerimeterGeometry(master, pred, 0.0009);
        if (seamGeo) {
          const seamLines = new THREE.LineSegments(seamGeo, shutlineMat);
          seamLines.raycast = () => {};
          model.root.add(seamLines);
        }
      }
    }

    // Межкомнатный вертикальный зазор между передней и задней дверью (по линии B-pillar)
    this.addMidDoorShutline(model, rows, milestoneIdx.door_mid, shutlineMat);

    // 3. Панель крыши и крашеные стойки A/C/D (с плавным исчезновением в режиме «Салон»)
    const roofPred = (i, c) => quadTable[i][c].zone === 'roof' && quadTable[i][c].surface === 'paint_roof';
    const roofGeo = extractHullSubGeometry(master, roofPred);
    if (roofGeo) {
      const roofOutlineGeo = buildZonePerimeterGeometry(master, roofPred, 0.0020);
      const roofMat = makeBodyPaintMat({
        transparent: this.currentRoofOpacity < 0.99,
        opacity: this.currentRoofOpacity
      });
      model.fadingRoofMaterials.push(roofMat);
      const roofMesh = new THREE.Mesh(roofGeo, roofMat);
      registerPart('roof', roofMesh, {
        highlightable: true,
        isRoofFade: true,
        outlineGeometry: roofOutlineGeo
      });
      model.root.add(roofMesh);
    }

    // 4. Ветровое, заднее и боковые стёкла + чёрные глянцевые стойки B/C (точная геометрия оранжереи без зазоров)
    const glassPred = (i, c) => quadTable[i][c].surface === 'glass';
    const glassGeo = extractHullSubGeometry(master, glassPred, { normalOffset: -0.0025 });
    if (glassGeo) {
      const glassMesh = new THREE.Mesh(glassGeo, glassMat);
      // Позволяем лучу в обычном режиме не блокировать интерьер, но сам стеклянный купол относится к зоне крыши/остекления при необходимости
      glassMesh.raycast = () => {};
      model.root.add(glassMesh);
    }

    const blackPillarPred = (i, c) => quadTable[i][c].surface === 'pillar_black';
    const blackPillarGeo = extractHullSubGeometry(master, blackPillarPred, { normalOffset: -0.001 });
    if (blackPillarGeo) {
      const pillarMat = glossBlackTrimMat.clone();
      pillarMat.transparent = this.currentRoofOpacity < 0.99;
      pillarMat.opacity = this.currentRoofOpacity;
      model.fadingRoofMaterials.push(pillarMat);
      const pillarMesh = new THREE.Mesh(blackPillarGeo, pillarMat);
      pillarMesh.raycast = () => {};
      model.root.add(pillarMesh);
    }

    // 5. Некрашеный защитный обвес арок и порогов (cladding), диффузор и ниши решёток (кликабельны в свои зоны, но НЕ желтеют!)
    for (const zId of ['front_bumper', 'fenders', 'doors', 'rear_bumper']) {
      const cladPred = (i, c) =>
        quadTable[i][c].zone === zId &&
        (quadTable[i][c].surface === 'cladding' || quadTable[i][c].surface === 'dark_trim');
      const cladGeo = extractHullSubGeometry(master, cladPred, { recomputeNormals: true });
      if (cladGeo) {
        const cladMesh = new THREE.Mesh(cladGeo, mattePlasticMat);
        registerPart(zId, cladMesh, { highlightable: false });
        model.root.add(cladMesh);
      }
    }

    // Утопленная тёмная основа решётки радиатора (точно по контуру отверстия решётки)
    const grillePred = (i, c) => quadTable[i][c].surface === 'grille_hole';
    const grilleHoleGeo = extractHullSubGeometry(master, grillePred, {
      normalOffset: -0.022,
      recomputeNormals: true
    });
    if (grilleHoleGeo) {
      const grilleBase = new THREE.Mesh(grilleHoleGeo, darkGrilleBaseMat);
      registerPart('front_bumper', grilleBase, { highlightable: false });
      model.root.add(grilleBase);
    }

    // 6. Внутренняя герметичная ванна шасси, отбортовки колёсных арок (4.5 см толщина кромки!) и глухие подкрылки
    this.buildWatertightUnderbodyAndWheelWells(model, rows, milestoneIdx);

    // 7. Заподлицо встроенная передняя и задняя LED-оптика (headlights)
    this.buildFlushOpticsZone(model, master, rows, milestoneIdx, quadTable, registerPart);

    // 8. Характерные кузовные детали конкретного класса (решётки, сплиттер/защита, спойлеры, пороги, рейлинги, запаска SUV, ручки)
    this.buildClassSpecificExteriorDetails(model, rows, milestoneIdx, registerPart, makeBodyPaintMat, mattePlasticMat, glossBlackTrimMat);

    // 9. Боковые зеркала с плотной посадкой в уголок передней двери (mirrors)
    this.buildMirrorsForClass(model, rows, milestoneIdx, registerPart, makeBodyPaintMat, glossBlackTrimMat);

    // 10. Колёса в сборе (шины касаются ровно y = 0.000, диски соответствуют стилю Седана / Кроссовера / SUV)
    this.buildWheelsForClass(model, registerPart);

    // 11. Детализированный салон внутри капсулы кузова (interior)
    this.buildInteriorForClass(model, milestoneIdx, registerPart);

    return model;
  }

  addMidDoorShutline(model, rows, iDoorMid, shutlineMat) {
    const linePts = [];
    for (const side of [-1, 1]) {
      for (let j = J_BELT; j < J_BOT; j++) {
        const c0 = side > 0 ? NV + j : NV - j;
        const c1 = side > 0 ? NV + j + 1 : NV - (j + 1);
        const p0 = rows[iDoorMid][c0];
        const p1 = rows[iDoorMid][c1];
        linePts.push(p0[0] + side * 0.0012, p0[1], p0[2]);
        linePts.push(p1[0] + side * 0.0012, p1[1], p1[2]);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
    const line = new THREE.LineSegments(geo, shutlineMat);
    line.raycast = () => {};
    model.root.add(line);
  }

  /**
   * Строит герметичную внутреннюю отбортовку всех колёсных арок, днище и глухие барабаны подкрылков,
   * чтобы ни с одного ракурса под крыльями и бамперами не было просветов или «бумажных» краёв.
   */
  buildWatertightUnderbodyAndWheelWells(model, rows, mIdx) {
    const bp = model.bp;
    const linerMat = new THREE.MeshStandardMaterial({
      color: 0x0a0d12,
      roughness: 0.82,
      metalness: 0.12,
      side: THREE.DoubleSide
    });

    const iStart = mIdx.rear_diff_bot;
    const iEnd = mIdx.splitter;

    // Для правого (col = 0, x < 0) и левого (col = 2*NV, x > 0) борта заворачиваем нижнюю кромку кузова внутрь на 5.5 см
    // и смыкаем с центральной плитой днища — получается монолитная заводская отбортовка арок и порогов!
    for (const side of [-1, 1]) {
      const edgeCol = side > 0 ? 2 * NV : 0;
      const flangeRows = [];
      for (let i = iStart; i <= iEnd; i++) {
        const pOuter = rows[i][edgeCol];
        const xIn1 = pOuter[0] - side * 0.058;
        const xCore = side * 0.44;
        const yCore = Math.min(pOuter[1], bp.ySill + 0.04);
        flangeRows.push([
          [pOuter[0], pOuter[1], pOuter[2]],
          [xIn1, pOuter[1] + 0.006, pOuter[2]],
          [xCore, yCore, pOuter[2]],
          [0, bp.ySill + 0.01, pOuter[2]]
        ]);
      }
      const flangeGeo = buildGridGeometry(flangeRows, new THREE.Vector3(0, -1, 0));
      const flangeMesh = new THREE.Mesh(flangeGeo, linerMat);
      flangeMesh.raycast = () => {};
      model.root.add(flangeMesh);
    }

    // Глухие цилиндрические чаши колёсных ниш за каждым колесом
    const wellRadius = bp.wheelRadius + 0.045;
    const wellDepth = 0.38;
    const wellGeo = new THREE.CylinderGeometry(wellRadius, wellRadius, wellDepth, 32);
    wellGeo.rotateZ(Math.PI / 2);

    const axles = [
      [-bp.frontTrackX + 0.13, bp.wheelRadius, bp.zFrontAxle],
      [bp.frontTrackX - 0.13, bp.wheelRadius, bp.zFrontAxle],
      [-bp.rearTrackX + 0.13, bp.wheelRadius, bp.zRearAxle],
      [bp.rearTrackX - 0.13, bp.wheelRadius, bp.zRearAxle]
    ];
    for (const [wx, wy, wz] of axles) {
      const well = new THREE.Mesh(wellGeo, linerMat);
      well.position.set(wx, wy, wz);
      well.raycast = () => {};
      model.root.add(well);
    }

    // Внутренний моторный щит и перегородка багажника, чтобы сквозь стёкла не просвечивали колёса
    const bulkheadMat = new THREE.MeshStandardMaterial({ color: 0x10151d, roughness: 0.7 });
    const frontFirewall = new THREE.Mesh(
      new THREE.BoxGeometry(bp.frontTrackX * 1.65, bp.ySill + 0.58, 0.18),
      bulkheadMat
    );
    frontFirewall.position.set(0, bp.ySill + 0.34, rows[mIdx.cowl][NV][2] + 0.05);
    frontFirewall.raycast = () => {};
    model.root.add(frontFirewall);

    const rearBulkhead = new THREE.Mesh(
      new THREE.BoxGeometry(bp.rearTrackX * 1.62, bp.ySill + 0.56, 0.16),
      bulkheadMat
    );
    rearBulkhead.position.set(0, bp.ySill + 0.34, rows[mIdx.cabin_rear][NV][2] - 0.02);
    rearBulkhead.raycast = () => {};
    model.root.add(rearBulkhead);
  }

  /**
   * Заподлицо встроенная передняя и задняя оптика (headlights):
   * поликарбонатный рассеиватель берётся напрямую из монолитной сетки кузова (0 щелей!),
   * внутри утоплен тёмный корпус с фирменными 3D LED DRL для каждого класса авто.
   */
  buildFlushOpticsZone(model, master, rows, mIdx, quadTable, registerPart) {
    const bp = model.bp;

    const frontHousingMat = new THREE.MeshStandardMaterial({
      color: 0x0b1018,
      metalness: 0.65,
      roughness: 0.25
    });

    const frontLensMat = new THREE.MeshPhysicalMaterial({
      color: 0xdff0ff,
      metalness: 0.08,
      roughness: 0.04,
      transparent: true,
      opacity: 0.46,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 2.3
    });
    frontLensMat.userData.baseColor = new THREE.Color(0xdff0ff);
    frontLensMat.userData.baseEmissive = new THREE.Color(0x162942);

    const drlWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xf8fcff,
      emissive: new THREE.Color(0xdcf0ff),
      emissiveIntensity: 2.6,
      roughness: 0.1
    });

    const amberSignalMat = new THREE.MeshStandardMaterial({
      color: 0xffb627,
      emissive: new THREE.Color(0xff9900),
      emissiveIntensity: 2.1,
      roughness: 0.15
    });

    // 1. ПЕРЕДНИЕ ФАРЫ
    const hlPred = (i, c) => quadTable[i][c].surface === 'headlight';
    const hlHousingGeo = extractHullSubGeometry(master, hlPred, {
      normalOffset: -0.028,
      recomputeNormals: true
    });
    if (hlHousingGeo) {
      const housingMesh = new THREE.Mesh(hlHousingGeo, frontHousingMat);
      registerPart('headlights', housingMesh, { highlightable: false });
      model.root.add(housingMesh);
    }

    const hlLensGeo = extractHullSubGeometry(master, hlPred, { normalOffset: 0.0004 });
    if (hlLensGeo) {
      const hlOutline = buildZonePerimeterGeometry(master, hlPred, 0.0022);
      const lensMesh = new THREE.Mesh(hlLensGeo, frontLensMat);
      registerPart('headlights', lensMesh, { highlightable: true, outlineGeometry: hlOutline });
      model.root.add(lensMesh);
    }

    // Внутренняя световая графика передних фар по классу автомобиля
    const iTop = mIdx.hood_front;
    const iBot = mIdx.optics_bot;
    const iMid = Math.round((iTop + iBot) * 0.5);

    const sampleOpticPt = (side, rowFrac, jVal, inset = -0.013) => {
      const rIdx = clamp(lerp(iTop, iBot, rowFrac), 0, rows.length - 1);
      const r0 = Math.floor(rIdx);
      const r1 = Math.min(rows.length - 1, r0 + 1);
      const rt = rIdx - r0;

      const cFloat = side > 0 ? NV + jVal : NV - jVal;
      const c0 = clamp(Math.floor(cFloat), 0, 2 * NV);
      const c1 = clamp(c0 + 1, 0, 2 * NV);
      const ct = cFloat - c0;

      const p00 = rows[r0][c0];
      const p01 = rows[r0][c1];
      const p10 = rows[r1][c0];
      const p11 = rows[r1][c1];

      const x = lerp(lerp(p00[0], p01[0], ct), lerp(p10[0], p11[0], ct), rt);
      const y = lerp(lerp(p00[1], p01[1], ct), lerp(p10[1], p11[1], ct), rt);
      const z = lerp(lerp(p00[2], p01[2], ct), lerp(p10[2], p11[2], ct), rt);
      return new THREE.Vector3(x + side * inset * 0.35, y, z + inset);
    };

    for (const side of [-1, 1]) {
      if (bp.id === 'sedan') {
        // Агрессивные двойные L-лезвия DRL в духе BMW M5 / Audi RS7 + матричные линзы
        for (const [jA, jB] of [[8.0, 12.6], [13.2, 18.0]]) {
          const bladeCurve = new THREE.CatmullRomCurve3([
            sampleOpticPt(side, 0.22, jA, -0.011),
            sampleOpticPt(side, 0.80, jA + 0.5, -0.011),
            sampleOpticPt(side, 0.78, jB, -0.011)
          ]);
          const blade = new THREE.Mesh(new THREE.TubeGeometry(bladeCurve, 14, 0.0075, 8, false), drlWhiteMat);
          blade.raycast = () => {};
          model.root.add(blade);

          const projPos = sampleOpticPt(side, 0.48, (jA + jB) * 0.52, -0.015);
          const proj = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 12), drlWhiteMat);
          proj.scale.set(1.15, 0.8, 0.7);
          proj.position.copy(projPos);
          proj.raycast = () => {};
          model.root.add(proj);
        }
      } else if (bp.id === 'crossover') {
        // Современные двойные шевроны DRL и 4 светодиодных куба в духе BMW X5 / Monjaro
        const topBar = new THREE.CatmullRomCurve3([
          sampleOpticPt(side, 0.20, 7.8, -0.011),
          sampleOpticPt(side, 0.18, 13.0, -0.011),
          sampleOpticPt(side, 0.34, 18.2, -0.011)
        ]);
        const botBar = new THREE.CatmullRomCurve3([
          sampleOpticPt(side, 0.80, 8.2, -0.011),
          sampleOpticPt(side, 0.78, 13.5, -0.011),
          sampleOpticPt(side, 0.68, 18.0, -0.011)
        ]);
        for (const crv of [topBar, botBar]) {
          const tube = new THREE.Mesh(new THREE.TubeGeometry(crv, 16, 0.0085, 8, false), drlWhiteMat);
          tube.raycast = () => {};
          model.root.add(tube);
        }
        for (const jCube of [10.0, 12.6, 15.2]) {
          const cp = sampleOpticPt(side, 0.50, jCube, -0.015);
          const cube = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.026, 0.022), drlWhiteMat);
          cube.position.copy(cp);
          cube.raycast = () => {};
          model.root.add(cube);
        }
      } else {
        // Культовые круглые светодиодные кольца G-Class / Tank 300 с горизонтальной балкой внутри щита!
        const centerPt = sampleOpticPt(side, 0.48, 13.2, -0.010);
        const haloRing = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.013, 12, 36), drlWhiteMat);
        haloRing.position.copy(centerPt);
        haloRing.rotation.y = side * 0.16;
        haloRing.raycast = () => {};
        model.root.add(haloRing);

        const coreLens = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.022, 24), drlWhiteMat);
        coreLens.rotation.x = Math.PI / 2;
        coreLens.rotation.z = side * -0.16;
        coreLens.position.copy(centerPt).add(new THREE.Vector3(0, 0, -0.006));
        coreLens.raycast = () => {};
        model.root.add(coreLens);

        // Горизонтальная светодиодная перекладина сквозь кольцо (в стиле Tank 300 / G-Class LED)
        const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.015, 0.018), drlWhiteMat);
        crossBar.position.copy(centerPt).add(new THREE.Vector3(0, 0, 0.004));
        crossBar.rotation.y = side * 0.16;
        crossBar.raycast = () => {};
        model.root.add(crossBar);

        // Верхние указатели поворота («домики») на передних крыльях в духе Mercedes G-Class
        const topFenderPt = rows[iTop - 1][side > 0 ? NV + 15 : NV - 15];
        const podHousing = new THREE.Mesh(
          new THREE.BoxGeometry(0.058, 0.036, 0.125),
          new THREE.MeshStandardMaterial({ color: 0x161b22, roughness: 0.4 })
        );
        podHousing.position.set(topFenderPt[0], topFenderPt[1] + 0.018, topFenderPt[2] - 0.04);
        podHousing.raycast = () => {};
        model.root.add(podHousing);

        const podLens = new THREE.Mesh(new THREE.BoxGeometry(0.050, 0.026, 0.035), amberSignalMat);
        podLens.position.set(topFenderPt[0], topFenderPt[1] + 0.020, topFenderPt[2] + 0.012);
        podLens.raycast = () => {};
        model.root.add(podLens);
      }
    }

    // 2. ЗАДНИЕ ФОНАРИ (входят в зону оптики headlights)
    const tlPred = (i, c) => quadTable[i][c].surface === 'taillight';
    const tlHousingGeo = extractHullSubGeometry(master, tlPred, {
      normalOffset: -0.018,
      recomputeNormals: true
    });
    if (tlHousingGeo) {
      const tlBack = new THREE.Mesh(
        tlHousingGeo,
        new THREE.MeshStandardMaterial({ color: 0x1e0509, roughness: 0.3, metalness: 0.4 })
      );
      registerPart('headlights', tlBack, { highlightable: false });
      model.root.add(tlBack);
    }

    const tailRubyLensMat = new THREE.MeshPhysicalMaterial({
      color: 0x6b0d1a,
      emissive: new THREE.Color(0x4a0610),
      emissiveIntensity: 0.85,
      metalness: 0.12,
      roughness: 0.06,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.84
    });
    tailRubyLensMat.userData.baseColor = new THREE.Color(0x6b0d1a);
    tailRubyLensMat.userData.baseEmissive = new THREE.Color(0x4a0610);

    const tlLensGeo = extractHullSubGeometry(master, tlPred, { normalOffset: 0.0005 });
    if (tlLensGeo) {
      const tlOutline = buildZonePerimeterGeometry(master, tlPred, 0.0022);
      const tlLens = new THREE.Mesh(tlLensGeo, tailRubyLensMat);
      registerPart('headlights', tlLens, { highlightable: true, outlineGeometry: tlOutline });
      model.root.add(tlLens);
    }

    // Внутренние ярко-красные 3D LED-нити задних фонарей
    const tailLedGlowMat = new THREE.MeshStandardMaterial({
      color: 0xff283b,
      emissive: new THREE.Color(0xff1428),
      emissiveIntensity: 2.6,
      roughness: 0.12
    });

    const iTailMid = Math.round((mIdx.tail_bot + mIdx.deck_rear) * 0.5);
    if (bp.id === 'suv') {
      for (const side of [-1, 1]) {
        const pIn = rows[iTailMid][side > 0 ? NV + 11 : NV - 11];
        const pOut = rows[iTailMid][side > 0 ? NV + 18 : NV - 18];
        const tailCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(pIn[0], pIn[1] + 0.06, pIn[2] + 0.006),
          new THREE.Vector3(pOut[0], pOut[1] + 0.06, pOut[2] + 0.006),
          new THREE.Vector3(pOut[0], pOut[1] - 0.06, pOut[2] + 0.006),
          new THREE.Vector3(pIn[0], pIn[1] - 0.06, pIn[2] + 0.006)
        ], true);
        const ledLoop = new THREE.Mesh(new THREE.TubeGeometry(tailCurve, 20, 0.011, 8, true), tailLedGlowMat);
        ledLoop.raycast = () => {};
        model.root.add(ledLoop);
      }
    } else {
      const barPts = [];
      for (let c = NV - (J_BELT - 1); c <= NV + (J_BELT - 1); c += 2) {
        const pt = rows[iTailMid][c];
        barPts.push(new THREE.Vector3(pt[0], pt[1], pt[2] - 0.004));
      }
      const barCurve = new THREE.CatmullRomCurve3(barPts);
      const ledBar = new THREE.Mesh(
        new THREE.TubeGeometry(barCurve, 36, bp.id === 'crossover' ? 0.015 : 0.012, 8, false),
        tailLedGlowMat
      );
      ledBar.raycast = () => {};
      model.root.add(ledBar);
    }
    void iMid;
  }

  /**
   * Характерные элементы экстерьера для Седана, Кроссовера и Внедорожника:
   * 3D-ламели решёток, воздуховоды, сплиттер / серебристые skid-plates, дверные ручки,
   * спойлер крышки багажника / козырёк 5-й двери, рейлинги, силовые подножки и кофр запаски на SUV.
   */
  buildClassSpecificExteriorDetails(
    model,
    rows,
    mIdx,
    registerPart,
    makeBodyPaintMat,
    mattePlasticMat,
    glossBlackTrimMat
  ) {
    const bp = model.bp;

    const chromeSatinMat = new THREE.MeshPhysicalMaterial({
      color: 0xc4cfdc,
      metalness: 0.88,
      roughness: 0.22,
      clearcoat: 0.65
    });

    const darkChromeMat = new THREE.MeshPhysicalMaterial({
      color: 0x3b4452,
      metalness: 0.86,
      roughness: 0.24,
      clearcoat: 0.7
    });

    const pipeInnerMat = new THREE.MeshBasicMaterial({ color: 0x05070a });

    // Вспомогательная функция точной выборки точки на поверхности монолитного кузова
    const hullPt = (iFloat, signedJ) => {
      const r0 = clamp(Math.floor(iFloat), 0, rows.length - 1);
      const r1 = Math.min(rows.length - 1, r0 + 1);
      const rt = iFloat - r0;

      const colFloat = clamp(NV + signedJ, 0, 2 * NV);
      const c0 = Math.floor(colFloat);
      const c1 = Math.min(2 * NV, c0 + 1);
      const ct = colFloat - c0;

      const a = rows[r0][c0];
      const b = rows[r0][c1];
      const c = rows[r1][c0];
      const d = rows[r1][c1];
      return new THREE.Vector3(
        lerp(lerp(a[0], b[0], ct), lerp(c[0], d[0], ct), rt),
        lerp(lerp(a[1], b[1], ct), lerp(c[1], d[1], ct), rt),
        lerp(lerp(a[2], b[2], ct), lerp(c[2], d[2], ct), rt)
      );
    };

    // 1. ДВЕРНЫЕ РУЧКИ НА ВСЕХ 4 ДВЕРЯХ (плотно сидят на поверхности дверей без зависания в воздухе)
    const iFrontHandle = lerp(mIdx.door_mid, mIdx.cowl, 0.26);
    const iRearHandle = lerp(mIdx.door_rear, mIdx.door_mid, 0.28);
    const jHandle = J_BELT + 2.4;

    for (const side of [-1, 1]) {
      for (const iH of [iFrontHandle, iRearHandle]) {
        const pFront = hullPt(iH + 1.1, side * jHandle);
        const pRear = hullPt(iH - 1.1, side * jHandle);
        const center = pFront.clone().add(pRear).multiplyScalar(0.5);
        const dir = pFront.clone().sub(pRear);
        const len = Math.max(0.14, dir.length());

        if (bp.id === 'sedan') {
          // Утопленные заподлицо тёмно-хромовые спортивные ручки (BMW M5 G90 / RS7)
          const hMesh = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.024, len), darkChromeMat);
          hMesh.position.copy(center).add(new THREE.Vector3(side * 0.004, 0, 0));
          hMesh.rotation.y = Math.atan2(dir.x, dir.z);
          registerPart('doors', hMesh, { highlightable: false });
          model.root.add(hMesh);
        } else if (bp.id === 'crossover') {
          // Скульптурные ручки в цвет кузова с хромированным акцентом
          const hMat = makeBodyPaintMat();
          const hMesh = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.026, len * 1.05), hMat);
          hMesh.position.copy(center).add(new THREE.Vector3(side * 0.011, 0, 0));
          hMesh.rotation.y = Math.atan2(dir.x, dir.z);
          registerPart('doors', hMesh, { highlightable: true });
          model.root.add(hMesh);
        } else {
          // Брутальные хваткие чёрные ручки с кнопкой + наружные петли дверей в духе G-Class!
          const hMesh = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.030, len * 1.08), mattePlasticMat);
          hMesh.position.copy(center).add(new THREE.Vector3(side * 0.014, 0, 0));
          hMesh.rotation.y = Math.atan2(dir.x, dir.z);
          registerPart('doors', hMesh, { highlightable: false });
          model.root.add(hMesh);
        }
      }

      // Наружные петли дверей для рамного Внедорожника
      if (bp.id === 'suv') {
        for (const iHinge of [mIdx.cowl - 0.6, mIdx.door_mid - 0.5]) {
          for (const jHinge of [J_BELT + 2.0, J_BELT + 7.5]) {
            const hp = hullPt(iHinge, side * jHinge);
            const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.024, 0.068), mattePlasticMat);
            hinge.position.copy(hp).add(new THREE.Vector3(side * 0.007, 0, 0));
            hinge.raycast = () => {};
            model.root.add(hinge);
          }
        }
      }
    }

    // 2. РЕШЁТКИ РАДИАТОРА И ПЕРЕДНИЙ ОБВЕС ПО КЛАССУ КУЗОВА
    if (bp.id === 'sedan') {
      // Двойная спортивная решётка радиатора с вертикальными сдвоенными ламелями и чёрной глянцевой окантовкой
      const iGrilleTop = mIdx.hood_front + 0.4;
      const iGrilleBot = mIdx.optics_bot + 1.6;
      for (const side of [-1, 1]) {
        for (const jSlat of [1.4, 2.7, 4.0, 5.3]) {
          const pT = hullPt(iGrilleTop, side * jSlat);
          const pB = hullPt(iGrilleBot, side * jSlat);
          const mid = pT.clone().add(pB).multiplyScalar(0.5);
          const h = pT.distanceTo(pB);
          const slat = new THREE.Mesh(new THREE.BoxGeometry(0.016, h * 0.92, 0.024), glossBlackTrimMat);
          slat.position.copy(mid).add(new THREE.Vector3(0, 0, -0.008));
          slat.rotation.x = Math.atan2(pB.z - pT.z, pT.y - pB.y);
          slat.raycast = () => {};
          model.root.add(slat);
        }

        // Горизонтальное аэро-лезвие внутри утопленного бокового воздухозаборника седана
        const pBladeIn = hullPt(mIdx.optics_bot + 2.4, side * (J_SEAM + 1.2));
        const pBladeOut = hullPt(mIdx.optics_bot + 2.4, side * (J_BELT - 2.2));
        const bladeCurve = new THREE.CatmullRomCurve3([pBladeIn, pBladeOut]);
        const bladeFin = new THREE.Mesh(new THREE.TubeGeometry(bladeCurve, 8, 0.008, 6, false), glossBlackTrimMat);
        bladeFin.raycast = () => {};
        model.root.add(bladeFin);
      }

      // Острый передний карбоново-чёрный сплиттер седана
      const spPts = [];
      for (let s = -J_BELT - 3; s <= J_BELT + 3; s += 2) {
        const pt = hullPt(mIdx.splitter - 0.3, s);
        spPts.push(new THREE.Vector3(pt.x, pt.y - 0.004, pt.z + 0.022));
      }
      const spCurve = new THREE.CatmullRomCurve3(spPts);
      const spLip = new THREE.Mesh(new THREE.TubeGeometry(spCurve, 32, 0.015, 8, false), glossBlackTrimMat);
      registerPart('front_bumper', spLip, { highlightable: false });
      model.root.add(spLip);

      // Задний карбоновый спойлер «утиный хвост» на кромке крышки багажника седана
      const spoilerRows = [];
      for (let s = -J_SEAM + 0.5; s <= J_SEAM - 0.5; s += 1) {
        const pBase = hullPt(mIdx.deck_rear + 0.35, s);
        const pEdge = hullPt(mIdx.deck_rear, s);
        const lift = 0.036 * (1 - Math.pow(s / J_SEAM, 4));
        spoilerRows.push([
          [pBase.x, pBase.y + 0.002, pBase.z],
          [pEdge.x, pEdge.y + lift, pEdge.z - 0.038],
          [pEdge.x, pEdge.y + 0.003, pEdge.z - 0.004]
        ]);
      }
      const spoilerGeo = buildGridGeometry(spoilerRows, new THREE.Vector3(0, 1, -0.4));
      const spoilerMesh = new THREE.Mesh(spoilerGeo, glossBlackTrimMat);
      registerPart('rear_bumper', spoilerMesh, { highlightable: false });
      model.root.add(spoilerMesh);

      // Плавник антенны на крыше
      const finBase = hullPt(mIdx.door_rear - 1.0, 0);
      const sharkFin = this.createSharkFinMesh(glossBlackTrimMat);
      sharkFin.position.set(0, finBase.y - 0.004, finBase.z);
      model.root.add(sharkFin);

      // 4 круглых патрубка спортивного выхлопа и вертикальные рёбра диффузора
      const pDiffCenter = hullPt(mIdx.rear_diff_bot + 1.2, 0);
      for (const fx of [-0.30, -0.15, 0, 0.15, 0.30]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.11, 0.085), glossBlackTrimMat);
        fin.position.set(fx, pDiffCenter.y + 0.03, pDiffCenter.z - 0.01);
        fin.raycast = () => {};
        model.root.add(fin);
      }
      for (const side of [-1, 1]) {
        for (const jEx of [6.4, 8.4]) {
          const pEx = hullPt(mIdx.rear_diff_bot + 0.9, side * jEx);
          const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.039, 0.12, 20), chromeSatinMat);
          pipe.rotation.x = Math.PI / 2;
          pipe.position.set(pEx.x, pEx.y + 0.025, pEx.z - 0.015);
          pipe.raycast = () => {};
          model.root.add(pipe);

          const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.124, 16), pipeInnerMat);
          hole.rotation.x = Math.PI / 2;
          hole.position.set(pEx.x, pEx.y + 0.025, pEx.z - 0.018);
          hole.raycast = () => {};
          model.root.add(hole);
        }
      }
    } else if (bp.id === 'crossover') {
      // Крупная восьмиугольная решётка кроссовера с вертикальными хромированными ламелями и рамкой
      const iGrilleTop = mIdx.hood_front + 0.35;
      const iGrilleBot = mIdx.front_bmp_mid - 0.35;

      const framePts = [];
      for (let s = -J_GRILLE + 0.3; s <= J_GRILLE - 0.3; s += 1.3) framePts.push(hullPt(iGrilleTop, s));
      for (let r = iGrilleTop; r <= iGrilleBot; r += 1.2) framePts.push(hullPt(r, J_GRILLE - 0.3));
      for (let s = J_GRILLE - 0.3; s >= -J_GRILLE + 0.3; s -= 1.3) framePts.push(hullPt(iGrilleBot, s));
      for (let r = iGrilleBot; r >= iGrilleTop; r -= 1.2) framePts.push(hullPt(r, -J_GRILLE + 0.3));
      const frameCurve = new THREE.CatmullRomCurve3(framePts, true);
      const grilleFrame = new THREE.Mesh(new THREE.TubeGeometry(frameCurve, 44, 0.014, 8, true), chromeSatinMat);
      registerPart('front_bumper', grilleFrame, { highlightable: false });
      model.root.add(grilleFrame);

      for (let s = -5.5; s <= 5.5; s += 1.1) {
        const pT = hullPt(iGrilleTop + 0.3, s);
        const pB = hullPt(iGrilleBot - 0.3, s);
        const mid = pT.clone().add(pB).multiplyScalar(0.5);
        const h = pT.distanceTo(pB);
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.016, h * 0.94, 0.026), darkChromeMat);
        bar.position.copy(mid).add(new THREE.Vector3(0, 0, -0.008));
        bar.rotation.x = Math.atan2(pB.z - pT.z, pT.y - pB.y);
        bar.raycast = () => {};
        model.root.add(bar);
      }

      // Серебристые защитные губы (skid plates) спереди и сзади
      for (const [iSkid, zOff] of [[mIdx.splitter - 0.5, 0.012], [mIdx.rear_diff_bot + 0.7, -0.012]]) {
        const skidRows = [];
        for (let s = -6; s <= 6; s += 1) {
          const pTop = hullPt(iSkid + (zOff > 0 ? -0.9 : 0.9), s);
          const pBot = hullPt(iSkid, s);
          skidRows.push([
            [pTop.x, pTop.y, pTop.z + zOff],
            [pBot.x, pBot.y, pBot.z + zOff * 0.6]
          ]);
        }
        const skidGeo = buildGridGeometry(skidRows, new THREE.Vector3(0, 0.2, Math.sign(zOff)));
        const skidMesh = new THREE.Mesh(skidGeo, chromeSatinMat);
        registerPart(zOff > 0 ? 'front_bumper' : 'rear_bumper', skidMesh, { highlightable: false });
        model.root.add(skidMesh);
      }

      // Широкие трапециевидные насадки выхлопа кроссовера
      for (const side of [-1, 1]) {
        const pEx = hullPt(mIdx.rear_diff_bot + 1.0, side * 7.5);
        const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.062, 0.08), chromeSatinMat);
        bezel.position.set(pEx.x, pEx.y + 0.02, pEx.z - 0.01);
        bezel.raycast = () => {};
        model.root.add(bezel);

        const inner = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.038, 0.084), pipeInnerMat);
        inner.position.set(pEx.x, pEx.y + 0.02, pEx.z - 0.013);
        inner.raycast = () => {};
        model.root.add(inner);
      }

      // Верхний аэродинамический козырёк-спойлер крыши над пятой дверью кроссовера!
      const roofSpoilerRows = [];
      for (let s = -J_SEAM; s <= J_SEAM; s += 1) {
        const pFront = hullPt(mIdx.cabin_rear + 1.2, s);
        const pEdge = hullPt(mIdx.cabin_rear, s);
        roofSpoilerRows.push([
          [pFront.x, pFront.y + 0.002, pFront.z],
          [pEdge.x * 0.98, pEdge.y + 0.012, pEdge.z - 0.14],
          [pEdge.x * 0.98, pEdge.y - 0.018, pEdge.z - 0.11],
          [pEdge.x, pEdge.y - 0.004, pEdge.z]
        ]);
      }
      const rSpGeo = buildGridGeometry(roofSpoilerRows, new THREE.Vector3(0, 1, -0.3));
      const rSpMat = makeBodyPaintMat({
        transparent: this.currentRoofOpacity < 0.99,
        opacity: this.currentRoofOpacity
      });
      model.fadingRoofMaterials.push(rSpMat);
      const rSpMesh = new THREE.Mesh(rSpGeo, rSpMat);
      registerPart('roof', rSpMesh, { highlightable: true, isRoofFade: true });
      model.root.add(rSpMesh);

      // Изящные продольные алюминиевые рейлинги на крыше кроссовера
      const railMat = chromeSatinMat.clone();
      railMat.transparent = this.currentRoofOpacity < 0.99;
      railMat.opacity = this.currentRoofOpacity;
      model.fadingRoofMaterials.push(railMat);

      for (const side of [-1, 1]) {
        const railPts = [];
        for (let k = 0; k <= 12; k++) {
          const iR = lerp(mIdx.cabin_rear + 1.5, mIdx.roof_front - 0.4, k / 12);
          const pt = hullPt(iR, side * (J_SEAM - 0.8));
          const archLift = 0.026 * Math.sin((k / 12) * Math.PI) + 0.012;
          railPts.push(new THREE.Vector3(pt.x, pt.y + archLift, pt.z));
        }
        const railCurve = new THREE.CatmullRomCurve3(railPts);
        const railMesh = new THREE.Mesh(new THREE.TubeGeometry(railCurve, 24, 0.016, 8, false), railMat);
        railMesh.raycast = () => {};
        model.root.add(railMesh);
      }

      const finBase = hullPt(mIdx.cabin_rear + 2.2, 0);
      const sharkFin = this.createSharkFinMesh(glossBlackTrimMat, model.fadingRoofMaterials);
      sharkFin.position.set(0, finBase.y - 0.003, finBase.z);
      model.root.add(sharkFin);
    } else {
      // 3. РАМНЫЙ ВНЕДОРОЖНИК ('suv'):
      // Горизонтальные силовые ламели решётки радиатора + кенгурин (bull-bar) + защита картера + подножки + рейлинги + ЗАПАСНОЕ КОЛЕСО В КОФРЕ СЗАДИ!
      const iGrilleTop = mIdx.hood_front + 0.5;
      const iGrilleBot = mIdx.optics_bot - 0.4;
      for (let k = 0; k < 3; k++) {
        const iBar = lerp(iGrilleTop + 0.35, iGrilleBot - 0.35, k / 2);
        const barPts = [];
        for (let s = -J_GRILLE + 0.5; s <= J_GRILLE - 0.5; s += 1) {
          const pt = hullPt(iBar, s);
          barPts.push(new THREE.Vector3(pt.x, pt.y, pt.z - 0.004));
        }
        const barCurve = new THREE.CatmullRomCurve3(barPts);
        const barMesh = new THREE.Mesh(new THREE.TubeGeometry(barCurve, 18, 0.018, 8, false), chromeSatinMat);
        barMesh.raycast = () => {};
        model.root.add(barMesh);
      }

      // Силовая передняя дуга (bull-bar) на переднем бампере внедорожника
      const pBmpL = hullPt(mIdx.front_bmp_mid, -5.2);
      const pBmpC = hullPt(mIdx.front_bmp_mid, 0);
      const pBmpR = hullPt(mIdx.front_bmp_mid, 5.2);
      const bullCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(pBmpL.x, pBmpL.y - 0.02, pBmpL.z + 0.01),
        new THREE.Vector3(pBmpL.x * 0.92, pBmpL.y + 0.24, pBmpL.z + 0.05),
        new THREE.Vector3(pBmpC.x, pBmpC.y + 0.25, pBmpC.z + 0.06),
        new THREE.Vector3(pBmpR.x * 0.92, pBmpR.y + 0.24, pBmpR.z + 0.05),
        new THREE.Vector3(pBmpR.x, pBmpR.y - 0.02, pBmpR.z + 0.01)
      ]);
      const bullBar = new THREE.Mesh(new THREE.TubeGeometry(bullCurve, 28, 0.026, 10, false), glossBlackTrimMat);
      registerPart('front_bumper', bullBar, { highlightable: false });
      model.root.add(bullBar);

      // Стальная изогнутая защита картера (строго повторяет профиль нижнего бампера без торчащих углов!)
      const skidRowsSuv = [];
      for (let s = -5; s <= 5; s += 1) {
        const pTop = hullPt(mIdx.splitter - 0.8, s);
        const pBot = hullPt(mIdx.splitter + 0.6, s);
        skidRowsSuv.push([
          [pTop.x, pTop.y, pTop.z + 0.008],
          [pBot.x, pBot.y, pBot.z + 0.004]
        ]);
      }
      const skidGeoSuv = buildGridGeometry(skidRowsSuv, new THREE.Vector3(0, -0.3, 1));
      const skidFront = new THREE.Mesh(skidGeoSuv, chromeSatinMat);
      registerPart('front_bumper', skidFront, { highlightable: false });
      model.root.add(skidFront);

      // Силовые боковые подножки (running boards) между расширителями передних и задних арок!
      const zStepFront = bp.zFrontAxle - bp.archFront.halfSpanZ - 0.04;
      const zStepRear = bp.zRearAxle + bp.archRear.halfSpanZ + 0.04;
      const stepLen = zStepFront - zStepRear;
      const stepCenterZ = (zStepFront + zStepRear) * 0.5;
      for (const side of [-1, 1]) {
        const board = new THREE.Mesh(
          new THREE.BoxGeometry(0.13, 0.036, stepLen),
          mattePlasticMat
        );
        board.position.set(side * 0.945, bp.ySill - 0.012, stepCenterZ);
        registerPart('doors', board, { highlightable: false });
        model.root.add(board);

        const trimStrip = new THREE.Mesh(
          new THREE.BoxGeometry(0.022, 0.024, stepLen * 0.96),
          chromeSatinMat
        );
        trimStrip.position.set(side * 1.005, bp.ySill - 0.010, stepCenterZ);
        trimStrip.raycast = () => {};
        model.root.add(trimStrip);
      }

      // Высокие экспедиционные рейлинги на плоской крыше внедорожника
      const expRailMat = glossBlackTrimMat.clone();
      expRailMat.transparent = this.currentRoofOpacity < 0.99;
      expRailMat.opacity = this.currentRoofOpacity;
      model.fadingRoofMaterials.push(expRailMat);

      for (const side of [-1, 1]) {
        const rPts = [];
        const iRStart = mIdx.cabin_rear + 1.2;
        const iREnd = mIdx.roof_front - 0.6;
        for (let k = 0; k <= 10; k++) {
          const t = k / 10;
          const pt = hullPt(lerp(iRStart, iREnd, t), side * (J_SEAM - 0.5));
          const h = (k === 0 || k === 10) ? 0.005 : 0.058;
          rPts.push(new THREE.Vector3(pt.x, pt.y + h, pt.z));
        }
        const rCurve = new THREE.CatmullRomCurve3(rPts);
        const rTube = new THREE.Mesh(new THREE.TubeGeometry(rCurve, 26, 0.019, 8, false), expRailMat);
        rTube.raycast = () => {};
        model.root.add(rTube);

        // Опорные стойки экспедиционного рейлинга
        for (const tFoot of [0.33, 0.67]) {
          const fp = hullPt(lerp(iRStart, iREnd, tFoot), side * (J_SEAM - 0.5));
          const foot = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.058, 0.055), expRailMat);
          foot.position.set(fp.x, fp.y + 0.028, fp.z);
          foot.raycast = () => {};
          model.root.add(foot);
        }
      }

      // КОФР ЗАПАСНОГО КОЛЕСА НА ЗАДНЕЙ ДВЕРИ ВНЕДОРОЖНИКА (иконичная деталь G-Class / Tank 300!)
      const pTailCenter = hullPt((mIdx.tail_bot + mIdx.deck_rear) * 0.5, 0);
      const spareGroup = new THREE.Group();
      // Слегка смещён или по центру пятой двери (по центру выглядит максимально симметрично и мощно)
      spareGroup.position.set(0, pTailCenter.y - 0.02, pTailCenter.z - 0.01);

      // Кронштейн крепления к пятой двери
      const mountBase = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.33, 0.09, 32), mattePlasticMat);
      mountBase.rotation.x = Math.PI / 2;
      mountBase.position.z = -0.04;
      registerPart('rear_bumper', mountBase, { highlightable: false });
      spareGroup.add(mountBase);

      // Хромированный/нержавеющий внешний бандаж кофра запаски
      const bandMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.395, 0.395, 0.21, 44, 1, true), chromeSatinMat);
      bandMesh.rotation.x = Math.PI / 2;
      bandMesh.position.z = -0.135;
      registerPart('rear_bumper', bandMesh, { highlightable: false });
      spareGroup.add(bandMesh);

      // Глянцевая крышка кофра запаски в цвет кузова (отлично оклеивается PPF!)
      const coverCapGeo = new THREE.CylinderGeometry(0.382, 0.395, 0.045, 44);
      coverCapGeo.rotateX(Math.PI / 2);
      const coverCap = new THREE.Mesh(coverCapGeo, makeBodyPaintMat());
      coverCap.position.z = -0.235;
      registerPart('rear_bumper', coverCap, { highlightable: true, autoOutline: true, edgeThreshold: 32 });
      spareGroup.add(coverCap);

      // Декоративное центральное кольцо на крышке кофра
      const badgeRing = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.010, 10, 28), chromeSatinMat);
      badgeRing.position.z = -0.260;
      badgeRing.raycast = () => {};
      spareGroup.add(badgeRing);

      model.root.add(spareGroup);
    }
  }

  createSharkFinMesh(baseMat, fadeList = null) {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(-0.14, 0);
    shape.quadraticCurveTo(-0.11, 0.068, -0.15, 0.075);
    shape.quadraticCurveTo(-0.06, 0.055, 0, 0);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.024,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.005,
      bevelSegments: 2
    });
    geo.rotateY(-Math.PI / 2);
    geo.translate(0.012, 0, 0.06);

    const mat = fadeList ? baseMat.clone() : baseMat;
    if (fadeList) {
      mat.transparent = this.currentRoofOpacity < 0.99;
      mat.opacity = this.currentRoofOpacity;
      fadeList.push(mat);
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.raycast = () => {};
    return mesh;
  }

  /**
   * Боковые зеркала (mirrors), плотно закреплённые в переднем треугольнике двери без зазоров,
   * с уникальной формой корпуса для Седана, Кроссовера и Внедорожника.
   */
  buildMirrorsForClass(model, rows, mIdx, registerPart, makeBodyPaintMat, glossBlackTrimMat) {
    const bp = model.bp;
    const iMount = mIdx.cowl - 1;

    const mirrorGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0xdce6f2,
      metalness: 0.98,
      roughness: 0.04
    });
    const turnLedMat = new THREE.MeshStandardMaterial({
      color: 0xffb830,
      emissive: new THREE.Color(0xff9900),
      emissiveIntensity: 1.8
    });

    for (const side of [-1, 1]) {
      const colBelt = side > 0 ? NV + J_BELT : NV - J_BELT;
      const pAnchor = rows[iMount][colBelt];

      const mGroup = new THREE.Group();
      // Основание ножки заходит на 2.5 см внутрь дверной рамки, гарантируя отсутствие просветов
      mGroup.position.set(pAnchor[0] - side * 0.022, pAnchor[1] + 0.018, pAnchor[2] - 0.04);

      // Ножка зеркала
      const stalkMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.145, 0.032, 0.058),
        glossBlackTrimMat
      );
      stalkMesh.position.set(side * 0.065, 0.024, 0);
      stalkMesh.rotation.z = side * 0.28;
      stalkMesh.rotation.y = side * -0.18;
      registerPart('mirrors', stalkMesh, { highlightable: false });
      mGroup.add(stalkMesh);

      if (bp.id === 'suv') {
        // Крупное вертикально-прямоугольное внедорожное зеркало со скруглёнными фасками
        const suvShape = new THREE.Shape();
        const w = 0.145;
        const h = 0.165;
        const r = 0.026;
        suvShape.moveTo(-w / 2 + r, -h / 2);
        suvShape.lineTo(w / 2 - r, -h / 2);
        suvShape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
        suvShape.lineTo(w / 2, h / 2 - r);
        suvShape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
        suvShape.lineTo(-w / 2 + r, h / 2);
        suvShape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
        suvShape.lineTo(-w / 2, -h / 2 + r);
        suvShape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);

        const capGeo = new THREE.ExtrudeGeometry(suvShape, {
          depth: 0.068,
          bevelEnabled: true,
          bevelThickness: 0.016,
          bevelSize: 0.014,
          bevelSegments: 3
        });
        const capMesh = new THREE.Mesh(capGeo, makeBodyPaintMat());
        capMesh.position.set(side * 0.175, 0.085, -0.04);
        capMesh.rotation.y = side * -0.14;
        registerPart('mirrors', capMesh, { highlightable: true, autoOutline: true, edgeThreshold: 34 });
        mGroup.add(capMesh);

        const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.145), mirrorGlassMat);
        glass.position.set(side * 0.175, 0.085, -0.058);
        glass.rotation.y = Math.PI + side * 0.14;
        glass.raycast = () => {};
        mGroup.add(glass);

        const led = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, 0.018), turnLedMat);
        led.position.set(side * 0.185, 0.088, 0.036);
        led.rotation.y = side * -0.14;
        led.raycast = () => {};
        mGroup.add(led);
      } else {
        // Монолитный аэродинамический корпус зеркала с плоским задним срезом под зеркальное полотно (0 зазоров!)
        const isCross = bp.id === 'crossover';
        const mw = isCross ? 0.195 : 0.185;
        const mh = isCross ? 0.122 : 0.098;
        const mr = mh * 0.46;

        const mShape = new THREE.Shape();
        mShape.moveTo(-mw / 2 + mr, -mh / 2);
        mShape.lineTo(mw / 2 - mr, -mh / 2);
        mShape.quadraticCurveTo(mw / 2, -mh / 2, mw / 2, 0);
        mShape.quadraticCurveTo(mw / 2, mh / 2, mw / 2 - mr * 0.85, mh / 2);
        mShape.lineTo(-mw / 2 + mr, mh / 2);
        mShape.quadraticCurveTo(-mw / 2, mh / 2, -mw / 2, 0);
        mShape.quadraticCurveTo(-mw / 2, -mh / 2, -mw / 2 + mr, -mh / 2);

        const capGeo = new THREE.ExtrudeGeometry(mShape, {
          depth: 0.072,
          bevelEnabled: true,
          bevelThickness: 0.022,
          bevelSize: 0.016,
          bevelSegments: 4
        });

        const capGroup = new THREE.Group();
        capGroup.position.set(side * 0.168, 0.058, -0.045);
        capGroup.rotation.y = side * -0.18;

        const capMesh = new THREE.Mesh(capGeo, makeBodyPaintMat());
        registerPart('mirrors', capMesh, { highlightable: true, autoOutline: true, edgeThreshold: 34 });
        capGroup.add(capMesh);

        // Зеркальный элемент вплотную на заднем срезе корпуса
        const glassGeo = new THREE.ShapeGeometry(mShape);
        const glass = new THREE.Mesh(glassGeo, mirrorGlassMat);
        glass.scale.set(0.94, 0.92, 1);
        glass.position.set(0, 0, -0.023);
        glass.rotation.y = Math.PI;
        glass.raycast = () => {};
        capGroup.add(glass);

        // Светодиодный повторитель поворота на передней части корпуса
        const led = new THREE.Mesh(new THREE.BoxGeometry(mw * 0.62, 0.010, 0.018), turnLedMat);
        led.position.set(side * 0.015, 0.004, 0.088);
        led.raycast = () => {};
        capGroup.add(led);

        mGroup.add(capGroup);
      }

      model.root.add(mGroup);
    }
  }

  /**
   * Колёса и тормозные механизмы (wheels):
   * - Точное касание плоскости подиума y = 0.000 (центр колеса строго на высоте rOuter = bp.wheelRadius)
   * - Шины и тормоза имеют highlightable: false (при выборе дисков подсвечивается только сам литой/кованый диск!)
   * - 3 разных дизайна дисков и профиля резины под Седан, Кроссовер и Внедорожник
   */
  buildWheelsForClass(model, registerPart) {
    const bp = model.bp;
    const rOuter = bp.wheelRadius;
    const rRim = bp.rimRadius;
    const halfW = bp.tireHalfWidth;

    // Профиль шины через LatheGeometry: нижняя точка строго на радиусе rOuter => y = rOuter - rOuter = 0.000!
    const shoulderR = bp.id === 'suv' ? rOuter - 0.016 : rOuter - 0.024;
    const tireProfile = [
      new THREE.Vector2(rRim - 0.008, -halfW * 0.84),
      new THREE.Vector2(rRim + 0.022, -halfW),
      new THREE.Vector2(shoulderR, -halfW * 0.96),
      new THREE.Vector2(rOuter, -halfW * 0.74),
      new THREE.Vector2(rOuter, 0),
      new THREE.Vector2(rOuter, halfW * 0.74),
      new THREE.Vector2(shoulderR, halfW * 0.96),
      new THREE.Vector2(rRim + 0.022, halfW),
      new THREE.Vector2(rRim - 0.008, halfW * 0.84)
    ];
    const tireGeo = new THREE.LatheGeometry(tireProfile, 48);
    tireGeo.rotateZ(Math.PI / 2);

    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x16191f,
      roughness: 0.78,
      metalness: 0.06
    });

    const alloyMat = new THREE.MeshPhysicalMaterial({
      color: bp.id === 'suv' ? 0x9aa6b5 : 0xd0dae6,
      metalness: 0.92,
      roughness: 0.16,
      clearcoat: 0.9,
      clearcoatRoughness: 0.06,
      envMapIntensity: 2.05
    });
    alloyMat.userData.baseColor = new THREE.Color(bp.id === 'suv' ? 0x9aa6b5 : 0xd0dae6);
    alloyMat.userData.baseEmissive = new THREE.Color(0x000000);

    const darkBarrelMat = new THREE.MeshStandardMaterial({
      color: 0x1c222b,
      metalness: 0.75,
      roughness: 0.34
    });

    const rotorMat = new THREE.MeshStandardMaterial({
      color: 0x8d97a5,
      metalness: 0.86,
      roughness: 0.28
    });

    const caliperColor = bp.id === 'sedan' ? 0xe53924 : (bp.id === 'crossover' ? 0x2563eb : 0xd97706);
    const caliperMat = new THREE.MeshPhysicalMaterial({
      color: caliperColor,
      metalness: 0.35,
      roughness: 0.22,
      clearcoat: 1.0
    });

    const calShape = new THREE.Shape();
    calShape.absarc(0, 0, rRim * 0.82, -0.56, 0.56, false);
    calShape.absarc(0, 0, rRim * 0.52, 0.50, -0.50, true);
    calShape.closePath();
    const caliperGeo = new THREE.ExtrudeGeometry(calShape, {
      depth: 0.068,
      bevelEnabled: true,
      bevelThickness: 0.009,
      bevelSize: 0.007,
      bevelSegments: 2
    });
    caliperGeo.rotateY(Math.PI / 2);

    const wheelPositions = [
      { side: -1, x: -bp.frontTrackX, z: bp.zFrontAxle, isFront: true },
      { side: 1, x: bp.frontTrackX, z: bp.zFrontAxle, isFront: true },
      { side: -1, x: -bp.rearTrackX, z: bp.zRearAxle, isFront: false },
      { side: 1, x: bp.rearTrackX, z: bp.zRearAxle, isFront: false }
    ];

    for (const spec of wheelPositions) {
      const wheelGroup = new THREE.Group();
      wheelGroup.position.set(spec.x, rOuter, spec.z);

      // 1. Чёрная резиновая шина (кликабельна для выбора дисков, но НЕ красится в жёлтый!)
      const tireMesh = new THREE.Mesh(tireGeo, tireMat);
      registerPart('wheels', tireMesh, { highlightable: false });
      wheelGroup.add(tireMesh);

      // Боковые грунтозацепы All-Terrain резины для Внедорожника
      if (bp.id === 'suv') {
        const lugGeo = new THREE.BoxGeometry(0.018, 0.028, 0.036);
        for (let l = 0; l < 24; l++) {
          const ang = (l / 24) * Math.PI * 2;
          const rLug = rOuter - 0.026;
          const lug = new THREE.Mesh(lugGeo, tireMat);
          lug.position.set(
            spec.side * (halfW * 0.94),
            Math.cos(ang) * rLug,
            Math.sin(ang) * rLug
          );
          lug.rotation.x = -ang;
          lug.raycast = () => {};
          wheelGroup.add(lug);
        }
      }

      // 2. Внутренняя полка обода
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(rRim - 0.005, rRim - 0.005, halfW * 1.66, 36, 1, true),
        darkBarrelMat
      );
      barrel.rotation.z = Math.PI / 2;
      barrel.raycast = () => {};
      wheelGroup.add(barrel);

      // 3. Лицевой обод диска (подсвечивается при выборе зоны 'wheels' + аккуратный контур)
      const rimFaceX = spec.side * (halfW * 0.84);
      const lipGeo = new THREE.TorusGeometry(rRim - 0.007, bp.id === 'suv' ? 0.019 : 0.014, 12, 44);
      lipGeo.rotateY(Math.PI / 2);
      const lipMesh = new THREE.Mesh(lipGeo, alloyMat.clone());
      lipMesh.material.userData.baseColor = alloyMat.userData.baseColor.clone();
      lipMesh.material.userData.baseEmissive = new THREE.Color(0x000000);
      lipMesh.position.x = rimFaceX;
      registerPart('wheels', lipMesh, { highlightable: true, autoOutline: true, edgeThreshold: 42 });
      wheelGroup.add(lipMesh);

      // Ступица диска
      const hubMat = alloyMat.clone();
      hubMat.userData.baseColor = alloyMat.userData.baseColor.clone();
      hubMat.userData.baseEmissive = new THREE.Color(0x000000);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.074, 0.052, 24), hubMat);
      hub.rotation.z = Math.PI / 2;
      hub.position.x = spec.side * (halfW * 0.66);
      registerPart('wheels', hub, { highlightable: true });
      wheelGroup.add(hub);

      const centerCap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.028, 0.058, 20),
        new THREE.MeshStandardMaterial({ color: 0xf5a524, metalness: 0.75, roughness: 0.25 })
      );
      centerCap.rotation.z = Math.PI / 2;
      centerCap.position.x = spec.side * (halfW * 0.67);
      centerCap.raycast = () => {};
      wheelGroup.add(centerCap);

      // 4. Спицы диска (индивидуальный рисунок для каждого класса авто!)
      const spokeLen = rRim - 0.060;
      if (bp.id === 'sedan') {
        // 5 сдвоенных кованых Y-спиц с конкейвом
        const spGeo = new THREE.BoxGeometry(0.017, spokeLen, 0.020);
        for (let s = 0; s < 5; s++) {
          const baseAng = (s / 5) * Math.PI * 2;
          for (const fork of [-0.15, 0.15]) {
            const sm = alloyMat.clone();
            sm.userData.baseColor = alloyMat.userData.baseColor.clone();
            sm.userData.baseEmissive = new THREE.Color(0x000000);
            const spoke = new THREE.Mesh(spGeo, sm);
            const midR = 0.058 + spokeLen * 0.48;
            const ang = baseAng + fork * 0.60;
            spoke.position.set(
              spec.side * (halfW * 0.74),
              Math.cos(ang) * midR,
              Math.sin(ang) * midR
            );
            spoke.rotation.x = -(ang + fork * 0.40);
            spoke.rotation.z = spec.side * -0.14;
            registerPart('wheels', spoke, { highlightable: true });
            wheelGroup.add(spoke);
          }
        }
      } else if (bp.id === 'crossover') {
        // 10 направленных турбинных спиц люксового кроссовера
        const spGeo = new THREE.BoxGeometry(0.018, spokeLen, 0.026);
        for (let s = 0; s < 10; s++) {
          const ang = (s / 10) * Math.PI * 2;
          const sm = alloyMat.clone();
          sm.userData.baseColor = alloyMat.userData.baseColor.clone();
          sm.userData.baseEmissive = new THREE.Color(0x000000);
          const spoke = new THREE.Mesh(spGeo, sm);
          const midR = 0.060 + spokeLen * 0.48;
          spoke.position.set(
            spec.side * (halfW * 0.75),
            Math.cos(ang) * midR,
            Math.sin(ang) * midR
          );
          spoke.rotation.x = -(ang + 0.14);
          spoke.rotation.z = spec.side * -0.11;
          registerPart('wheels', spoke, { highlightable: true });
          wheelGroup.add(spoke);
        }
      } else {
        // 6 мощных широких внедорожных спиц + имитация болтов beadlock по ободу!
        const spGeo = new THREE.BoxGeometry(0.024, spokeLen * 0.96, 0.044);
        for (let s = 0; s < 6; s++) {
          const ang = (s / 6) * Math.PI * 2;
          const sm = alloyMat.clone();
          sm.userData.baseColor = alloyMat.userData.baseColor.clone();
          sm.userData.baseEmissive = new THREE.Color(0x000000);
          const spoke = new THREE.Mesh(spGeo, sm);
          const midR = 0.060 + spokeLen * 0.46;
          spoke.position.set(
            spec.side * (halfW * 0.74),
            Math.cos(ang) * midR,
            Math.sin(ang) * midR
          );
          spoke.rotation.x = -ang;
          spoke.rotation.z = spec.side * -0.08;
          registerPart('wheels', spoke, { highlightable: true });
          wheelGroup.add(spoke);
        }
      }

      // 5. Тормозной диск и неподвижный суппорт
      const rotor = new THREE.Mesh(
        new THREE.CylinderGeometry(rRim * 0.74, rRim * 0.74, 0.024, 32),
        rotorMat
      );
      rotor.rotation.z = Math.PI / 2;
      rotor.position.x = spec.side * (halfW * 0.34);
      rotor.raycast = () => {};
      wheelGroup.add(rotor);

      const caliper = new THREE.Mesh(caliperGeo, caliperMat);
      caliper.position.x = spec.side * (halfW * 0.34) - 0.034;
      caliper.rotation.x = spec.isFront ? -0.35 : 2.75;
      caliper.raycast = () => {};
      wheelGroup.add(caliper);

      model.root.add(wheelGroup);
    }
  }

  /**
   * Детализированный салон (interior), точно масштабированный по высоте пола и поясной линии каждого кузова:
   * пол кабины, внутренние карты дверей с подлокотниками, торпедо с панорамным экраном, руль, тоннель,
   * передние кресла с боковой поддержкой и полноценный задний диван с 3 подголовниками.
   */
  buildInteriorForClass(model, mIdx, registerPart) {
    const bp = model.bp;
    const grp = new THREE.Group();

    const yFloor = bp.ySill + 0.11;
    const yBeltRef = bp.milestones[7].y[2]; // Высота подоконника на уровне B-pillar
    const dashTopY = yBeltRef - 0.035;
    const seatBaseY = yFloor + 0.15;
    const seatBackH = clamp((yBeltRef - seatBaseY) * 1.12, 0.56, 0.72);
    const cabinHalfW = bp.milestones[7].x[1] - 0.09;

    const leatherHex = bp.id === 'sedan' ? 0x8c5230 : (bp.id === 'crossover' ? 0x9c623e : 0x7c4728);
    const leatherMat = new THREE.MeshPhysicalMaterial({
      color: leatherHex,
      roughness: 0.44,
      metalness: 0.06,
      clearcoat: 0.2
    });
    leatherMat.userData.baseColor = new THREE.Color(leatherHex);
    leatherMat.userData.baseEmissive = new THREE.Color(0x000000);

    const darkDashMat = new THREE.MeshPhysicalMaterial({
      color: 0x1c222b,
      roughness: 0.42,
      metalness: 0.16,
      clearcoat: 0.28
    });
    darkDashMat.userData.baseColor = new THREE.Color(0x1c222b);
    darkDashMat.userData.baseEmissive = new THREE.Color(0x000000);

    const trimMetalMat = new THREE.MeshStandardMaterial({
      color: 0xbac6d4,
      metalness: 0.85,
      roughness: 0.22
    });

    const clonePaintable = (mat) => {
      const m = mat.clone();
      m.userData.baseColor = mat.userData.baseColor.clone();
      m.userData.baseEmissive = new THREE.Color(0x000000);
      return m;
    };

    const addInteriorPart = (mesh, highlightable = true, autoOutline = false) => {
      registerPart('interior', mesh, { highlightable, autoOutline, edgeThreshold: 34 });
      grp.add(mesh);
    };

    // 1. Тёмный ковролин пола салона и внутренние обшивки дверей (закрывают салон изнутри!)
    const zDashFront = bp.milestones[9].z[2] - 0.02;
    const zCabinBack = bp.id === 'sedan' ? -1.28 : -1.52;
    const cabinLen = zDashFront - zCabinBack;
    const cabinMidZ = (zDashFront + zCabinBack) * 0.5;

    const floorCarpet = new THREE.Mesh(
      new THREE.BoxGeometry(cabinHalfW * 1.94, 0.05, cabinLen),
      new THREE.MeshStandardMaterial({ color: 0x11151c, roughness: 0.85 })
    );
    floorCarpet.position.set(0, yFloor, cabinMidZ);
    addInteriorPart(floorCarpet, false);

    for (const side of [-1, 1]) {
      const doorCardH = Math.max(0.35, yBeltRef - yFloor - 0.03);
      const doorCard = new THREE.Mesh(
        new THREE.BoxGeometry(0.065, doorCardH, cabinLen * 0.88),
        clonePaintable(darkDashMat)
      );
      doorCard.position.set(side * (cabinHalfW - 0.01), yFloor + doorCardH * 0.5, cabinMidZ + 0.04);
      addInteriorPart(doorCard, false);

      // Кожаные подлокотники на дверных картах
      const doorArm = new THREE.Mesh(
        new THREE.BoxGeometry(0.085, 0.05, cabinLen * 0.62),
        clonePaintable(leatherMat)
      );
      doorArm.position.set(side * (cabinHalfW - 0.03), yFloor + doorCardH * 0.62, cabinMidZ + 0.08);
      addInteriorPart(doorArm, true);
    }

    // 2. Центральный тоннель с кожаным подлокотником и селектором КПП
    const tunnelH = Math.max(0.24, (dashTopY - yFloor) * 0.52);
    const tunnel = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, tunnelH, 1.32),
      clonePaintable(darkDashMat)
    );
    tunnel.position.set(0, yFloor + tunnelH * 0.5, 0.02);
    addInteriorPart(tunnel, true, true);

    const centerArmrest = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.065, 0.42),
      clonePaintable(leatherMat)
    );
    centerArmrest.position.set(0, yFloor + tunnelH + 0.03, -0.22);
    addInteriorPart(centerArmrest, true);

    const shifter = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.07, 0.085), trimMetalMat);
    shifter.position.set(0, yFloor + tunnelH + 0.035, 0.20);
    addInteriorPart(shifter, false);

    // 3. Торпедо и панорамный OLED-экран кокпита
    const dashH = Math.max(0.26, dashTopY - (yFloor + 0.18));
    const dashDepth = 0.38;
    const dashMesh = new THREE.Mesh(
      new THREE.BoxGeometry(cabinHalfW * 1.88, dashH, dashDepth),
      clonePaintable(darkDashMat)
    );
    dashMesh.position.set(0, dashTopY - dashH * 0.5, zDashFront - dashDepth * 0.5);
    addInteriorPart(dashMesh, true, true);

    // Контурная янтарная LED-подсветка салона вдоль торпедо и тоннеля
    const ambientLedMat = new THREE.MeshStandardMaterial({
      color: 0xffb838,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 2.0,
      roughness: 0.2
    });
    const dashLed = new THREE.Mesh(
      new THREE.BoxGeometry(cabinHalfW * 1.84, 0.008, 0.012),
      ambientLedMat
    );
    dashLed.position.set(0, dashTopY - 0.014, zDashFront - dashDepth - 0.002);
    dashLed.raycast = () => {};
    grp.add(dashLed);

    for (const side of [-1, 1]) {
      const consoleLed = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.007, 0.96), ambientLedMat);
      consoleLed.position.set(side * 0.118, yFloor + tunnelH + 0.002, 0.02);
      consoleLed.raycast = () => {};
      grp.add(consoleLed);
    }
    const dashPad = new THREE.Mesh(
      new THREE.BoxGeometry(cabinHalfW * 1.86, 0.042, dashDepth * 0.94),
      clonePaintable(leatherMat)
    );
    dashPad.position.set(0, dashTopY + 0.01, zDashFront - dashDepth * 0.5);
    addInteriorPart(dashPad, true);

    const screenZ = zDashFront - dashDepth - 0.008;
    const screenBacking = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.19, 0.026),
      new THREE.MeshStandardMaterial({ color: 0x0d131c, roughness: 0.25 })
    );
    screenBacking.position.set(0.16, dashTopY + 0.01, screenZ + 0.015);
    screenBacking.rotation.x = 0.12;
    addInteriorPart(screenBacking, false);

    const screenFace = new THREE.Mesh(
      new THREE.PlaneGeometry(0.80, 0.165),
      new THREE.MeshBasicMaterial({ map: this.dashboardTex })
    );
    screenFace.position.set(0.16, dashTopY + 0.012, screenZ - 0.001);
    screenFace.rotation.y = Math.PI;
    screenFace.rotation.x = 0.12;
    screenFace.raycast = () => {};
    grp.add(screenFace);

    // 4. Рулевое колесо (левый руль: водитель сидит слева по ходу движения +Z => координата X > 0!)
    const steerX = cabinHalfW * 0.48;
    const steerY = dashTopY - 0.03;
    const steerZ = screenZ - 0.13;

    const steerCol = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.22, 16), clonePaintable(darkDashMat));
    steerCol.rotation.x = Math.PI / 2 - 0.34;
    steerCol.position.set(steerX, steerY + 0.03, steerZ + 0.09);
    addInteriorPart(steerCol, false);

    const steerGroup = new THREE.Group();
    steerGroup.position.set(steerX, steerY, steerZ);
    steerGroup.rotation.x = -0.34;

    const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.022, 14, 36), clonePaintable(darkDashMat));
    registerPart('interior', wheelRim, { highlightable: true });
    steerGroup.add(wheelRim);

    const airbag = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.050, 0.042, 20), clonePaintable(leatherMat));
    airbag.rotation.x = Math.PI / 2;
    registerPart('interior', airbag, { highlightable: true });
    steerGroup.add(airbag);

    for (const ang of [0, Math.PI * 0.62, -Math.PI * 0.62]) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.135, 0.016), trimMetalMat);
      sp.rotation.z = ang + Math.PI;
      sp.position.set(Math.sin(ang) * 0.075, -Math.cos(ang) * 0.075, 0);
      sp.raycast = () => {};
      steerGroup.add(sp);
    }
    grp.add(steerGroup);

    // 5. Передние анатомические кресла с боковой поддержкой и подголовниками
    for (const side of [-1, 1]) {
      const sx = side * (cabinHalfW * 0.48);
      const sz = -0.06;

      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.105, 0.46), clonePaintable(leatherMat));
      cushion.position.set(sx, seatBaseY, sz + 0.05);
      cushion.rotation.x = -0.08;
      addInteriorPart(cushion, true, true);

      for (const bSide of [-1, 1]) {
        const bolster = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.44, 14), clonePaintable(leatherMat));
        bolster.rotation.x = Math.PI / 2 - 0.08;
        bolster.position.set(sx + bSide * 0.205, seatBaseY + 0.042, sz + 0.05);
        addInteriorPart(bolster, true);
      }

      const backShape = new THREE.Shape();
      backShape.moveTo(-0.20, 0);
      backShape.lineTo(0.20, 0);
      backShape.lineTo(0.22, seatBackH * 0.52);
      backShape.lineTo(0.14, seatBackH * 0.78);
      backShape.quadraticCurveTo(0.11, seatBackH, 0, seatBackH);
      backShape.quadraticCurveTo(-0.11, seatBackH, -0.14, seatBackH * 0.78);
      backShape.lineTo(-0.22, seatBackH * 0.52);
      backShape.closePath();

      const backGeo = new THREE.ExtrudeGeometry(backShape, {
        depth: 0.095,
        bevelEnabled: true,
        bevelThickness: 0.022,
        bevelSize: 0.018,
        bevelSegments: 3
      });
      backGeo.translate(0, 0, -0.047);

      const backrest = new THREE.Mesh(backGeo, clonePaintable(leatherMat));
      backrest.position.set(sx, seatBaseY + 0.03, sz - 0.16);
      backrest.rotation.x = bp.id === 'suv' ? -0.18 : -0.24;
      addInteriorPart(backrest, true, true);
    }

    // 6. Задний кожаный диван на 3 посадочных места с подголовниками
    const rearBenchZ = bp.id === 'sedan' ? -0.82 : -0.88;
    const rearBenchW = cabinHalfW * 1.76;

    const rearCushion = new THREE.Mesh(
      new THREE.BoxGeometry(rearBenchW, 0.115, 0.44),
      clonePaintable(leatherMat)
    );
    rearCushion.position.set(0, seatBaseY + 0.02, rearBenchZ);
    rearCushion.rotation.x = -0.06;
    addInteriorPart(rearCushion, true, true);

    const rearBackH = seatBackH * 0.76;
    const rearBack = new THREE.Mesh(
      new THREE.BoxGeometry(rearBenchW, rearBackH, 0.11),
      clonePaintable(leatherMat)
    );
    rearBack.position.set(0, seatBaseY + 0.06 + rearBackH * 0.5, rearBenchZ - 0.21);
    rearBack.rotation.x = -0.18;
    addInteriorPart(rearBack, true, true);

    for (const hx of [-rearBenchW * 0.32, 0, rearBenchW * 0.32]) {
      const headrest = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.12, 0.085),
        clonePaintable(leatherMat)
      );
      headrest.position.set(hx, seatBaseY + 0.09 + rearBackH + 0.04, rearBenchZ - 0.29);
      headrest.rotation.x = -0.14;
      addInteriorPart(headrest, true);
    }

    void mIdx;
    model.root.add(grp);
  }

  /* ==========================================================================
   * ПЕРЕКЛЮЧЕНИЕ КЛАССА КУЗОВА, ПОДСВЕТКА ЗОН, КАМЕРА И RAYCASTER
   * ========================================================================== */

  activateCarClass(classId, immediate = false) {
    const validId = CAR_BLUEPRINTS[classId] ? classId : 'sedan';
    this.currentClassId = validId;

    if (!this.modelsByClass.has(validId)) {
      const built = this.buildCarModelForClass(validId);
      this.modelsByClass.set(validId, built);
      this.carStageRoot.add(built.root);
    }

    for (const [id, mdl] of this.modelsByClass.entries()) {
      mdl.root.visible = id === validId;
    }

    this.activeModel = this.modelsByClass.get(validId);
    this.hoveredZone = null;

    // Синхронизируем цвет кузова, прозрачность крыши и выбранные зоны на активной модели
    this.syncPaintToModel(this.activeModel);
    this.syncOpacityToModel(this.activeModel);
    this.applyZoneHighlights();

    // Подгоняем мягкую контактную тень под габарит выбранного кузова
    if (this.contactShadowMesh) {
      const sScaleX = validId === 'suv' ? 1.06 : (validId === 'crossover' ? 1.03 : 1.0);
      const sScaleY = validId === 'suv' ? 1.03 : 1.0;
      this.contactShadowMesh.scale.set(sScaleX, sScaleY, 1);
    }

    if (!immediate) {
      this.classSwitchAnim = 0.0;
      // Если пользователь не уводил камеру вручную, мягко адаптируем высоту кадрирования под новый класс авто
      if (!this.userMovedCamera && this.activePreset) {
        this.setCameraPreset(this.activePreset);
      }
    }
  }

  /**
   * Публичный метод переключения на отдельную 3D-модель выбранного кузова:
   * 'sedan' | 'crossover' | 'suv'
   */
  setCarClass(classId) {
    if (!classId || classId === this.currentClassId) return;
    this.activateCarClass(classId, false);
  }

  /**
   * Оставлен для полной обратной совместимости: определяет класс по параметрам visualConfig
   */
  setCarClassVisual(visualConfig) {
    if (!visualConfig) return;
    if (typeof visualConfig === 'string') {
      this.setCarClass(visualConfig);
      return;
    }
    const lift = Number(visualConfig.lift || 0);
    if (lift >= 0.13) this.setCarClass('suv');
    else if (lift >= 0.04) this.setCarClass('crossover');
    else this.setCarClass('sedan');
  }

  setSelectedZones(zoneIds) {
    this.selectedZones = new Set(zoneIds);
    this.applyZoneHighlights();
  }

  syncPaintToModel(model) {
    if (!model) return;
    const baseCol = new THREE.Color(this.basePaintHex);
    for (const meshes of model.zoneMeshes.values()) {
      for (const mesh of meshes) {
        if (mesh.material && mesh.material.userData && mesh.material.userData.isBodyPaint) {
          mesh.material.userData.baseColor.copy(baseCol);
        }
      }
    }
  }

  setPaintColor(hex) {
    this.basePaintHex = hex;
    for (const mdl of this.modelsByClass.values()) {
      this.syncPaintToModel(mdl);
    }
    this.applyZoneHighlights();
  }

  syncOpacityToModel(model) {
    if (!model) return;
    for (const mat of model.fadingGlassMaterials) {
      mat.opacity = this.currentGlassOpacity;
      mat.depthWrite = mat.opacity > 0.45;
    }
    for (const mat of model.fadingRoofMaterials) {
      const wantTransparent = this.currentRoofOpacity < 0.985;
      if (mat.transparent !== wantTransparent) {
        mat.transparent = wantTransparent;
        mat.needsUpdate = true;
      }
      mat.opacity = this.currentRoofOpacity;
      mat.depthWrite = !wantTransparent;
    }
  }

  setupInteractions() {
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let pointerIsDown = false;

    const dom = this.renderer.domElement;

    const getHitZone = (clientX, clientY) => {
      if (!this.activeModel) return null;
      const rect = dom.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;

      this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);

      // В ракурсе «Салон» прозрачная крыша не перехватывает клики по сиденьям и торпедо
      const candidates = this.interiorViewActive
        ? this.activeModel.interactiveTargets.filter((m) => !m.userData.isRoofFade)
        : this.activeModel.interactiveTargets;

      const hits = this.raycaster.intersectObjects(candidates, false);
      if (!hits.length) return null;
      return hits[0].object.userData.zoneId || null;
    };

    this.onPointerDown = (e) => {
      downX = e.clientX;
      downY = e.clientY;
      pointerIsDown = true;
      this.cameraTween = null;
    };

    this.onPointerMove = (e) => {
      if (pointerIsDown || e.pointerType === 'touch') return;
      const zoneId = getHitZone(e.clientX, e.clientY);
      if (zoneId !== this.hoveredZone) {
        this.hoveredZone = zoneId;
        dom.style.cursor = zoneId ? 'pointer' : 'grab';
        this.applyZoneHighlights();
        this.onZoneHover(zoneId);
      }
    };

    this.onPointerLeave = () => {
      if (this.hoveredZone) {
        this.hoveredZone = null;
        dom.style.cursor = 'grab';
        this.applyZoneHighlights();
        this.onZoneHover(null);
      }
    };

    this.onPointerUp = (e) => {
      if (!pointerIsDown) return;
      pointerIsDown = false;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist >= 6) {
        this.userMovedCamera = true;
      }
      // Строго < 6px, чтобы вращение камеры никогда не вызывало ложных переключений зон
      if (dist < 6) {
        const zoneId = getHitZone(e.clientX, e.clientY);
        if (zoneId) {
          this.onZoneToggle(zoneId);
        }
      }
    };

    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerleave', this.onPointerLeave);
    dom.addEventListener('pointerup', this.onPointerUp);
  }

  getCameraPresets() {
    const bp = (this.activeModel && this.activeModel.bp) || CAR_BLUEPRINTS[this.currentClassId] || CAR_BLUEPRINTS.sedan;
    const isCompactMobile = Boolean(this.container && this.container.clientHeight > 0 && this.container.clientHeight < 380);
    const mobileLiftY = isCompactMobile ? 0.11 : 0.0;
    const mobileFit = isCompactMobile ? 1.11 : 1.0;

    const ty = (bp.cameraTargetY || 0.62) + mobileLiftY;
    const fs = (bp.cameraFitScale || 1.0) * mobileFit;

    return {
      hero: {
        pos: new THREE.Vector3(3.48, 1.48 + (ty - 0.60) * 0.85, 4.08),
        target: new THREE.Vector3(0, ty, 0.06),
        interior: false,
        fitScale: 1.0 * fs
      },
      front: {
        pos: new THREE.Vector3(1.42, 1.24 + (ty - 0.60) * 0.85, 4.78),
        target: new THREE.Vector3(0, ty - 0.02, 0.28),
        interior: false,
        fitScale: 0.96 * fs
      },
      side: {
        pos: new THREE.Vector3(5.55, 1.24 + (ty - 0.60) * 0.8, 0.05),
        target: new THREE.Vector3(0, ty + 0.02, -0.04),
        interior: false,
        fitScale: 1.24 * fs
      },
      rear: {
        pos: new THREE.Vector3(-1.98, 1.40 + (ty - 0.60) * 0.85, -4.72),
        target: new THREE.Vector3(0, ty + 0.03, -0.24),
        interior: false,
        fitScale: 0.99 * fs
      },
      interior: {
        pos: new THREE.Vector3(1.58, 1.88 + ((bp.cameraTargetY || 0.62) - 0.60) * 1.15, -0.46),
        target: new THREE.Vector3(0.05, (bp.cameraTargetY || 0.62) + 0.09, 0.18),
        interior: true,
        fitScale: isCompactMobile ? 0.90 : 0.86
      }
    };
  }

  computeFittedCameraPos(chosen) {
    const aspect = this.camera.aspect || 1.4;
    const aspectFactor = chosen.interior
      ? clamp(1.22 / aspect, 0.95, 1.24)
      : clamp(1.46 / aspect, 0.96, 1.44) * (chosen.fitScale || 1.0);
    const offset = chosen.pos.clone().sub(chosen.target).multiplyScalar(aspectFactor);
    return chosen.target.clone().add(offset);
  }

  applyImmediatePreset(presetName) {
    const presets = this.getCameraPresets();
    const chosen = presets[presetName] || presets.hero;
    this.activePreset = presetName;
    this.userMovedCamera = false;
    this.interiorViewActive = chosen.interior;
    this.glassTargetOpacity = chosen.interior ? 0.10 : 0.76;
    this.roofTargetOpacity = chosen.interior ? 0.12 : 1.0;

    this.controls.target.copy(chosen.target);
    this.camera.position.copy(this.computeFittedCameraPos(chosen));
    this.controls.update();
  }

  setCameraPreset(presetName) {
    const presets = this.getCameraPresets();
    const chosen = presets[presetName] || presets.hero;
    this.activePreset = presetName;
    this.userMovedCamera = false;
    this.interiorViewActive = chosen.interior;
    this.glassTargetOpacity = chosen.interior ? 0.10 : 0.76;
    this.roofTargetOpacity = chosen.interior ? 0.12 : 1.0;

    this.cameraTween = {
      startPos: this.camera.position.clone(),
      endPos: this.computeFittedCameraPos(chosen),
      startTarget: this.controls.target.clone(),
      endTarget: chosen.target.clone(),
      elapsed: 0,
      duration: 0.62
    };
  }

  /**
   * Чистая полупрозрачная янтарно-золотая подсветка выбранных зон PPF + чёткий контур лекала.
   * Некрашеные решётки, шины, диффузор и обвес имеют highlightable: false и сохраняют глубокий чёрный/металлический вид.
   */
  applyZoneHighlights() {
    if (!this.activeModel) return;

    const selectedTint = new THREE.Color(0xffbe3b);
    const selectedEmissive = new THREE.Color(0x8c4d04);
    const hoverEmissive = new THREE.Color(0x364a68);

    for (const [zoneId, meshes] of this.activeModel.zoneMeshes.entries()) {
      const isSelected = this.selectedZones.has(zoneId);
      const isHovered = this.hoveredZone === zoneId;

      for (const mesh of meshes) {
        if (mesh.userData.highlightable === false) continue;
        const mat = mesh.material;
        if (!mat || !mat.color) continue;

        const baseColor = (mat.userData && mat.userData.baseColor) ? mat.userData.baseColor : mat.color;
        const baseEmissive = (mat.userData && mat.userData.baseEmissive)
          ? mat.userData.baseEmissive
          : new THREE.Color(0x000000);

        if (isSelected) {
          mat.color.copy(baseColor).lerp(selectedTint, 0.56);
          if (mat.emissive) {
            mat.emissive.copy(selectedEmissive);
            mat.emissiveIntensity = isHovered ? 0.58 : 0.42;
          }
        } else if (isHovered) {
          mat.color.copy(baseColor).lerp(selectedTint, 0.22);
          if (mat.emissive) {
            mat.emissive.copy(hoverEmissive);
            mat.emissiveIntensity = 0.32;
          }
        } else {
          mat.color.copy(baseColor);
          if (mat.emissive) {
            mat.emissive.copy(baseEmissive);
            mat.emissiveIntensity = 1.0;
          }
        }
      }

      const outlines = this.activeModel.zoneOutlines.get(zoneId) || [];
      for (const line of outlines) {
        line.material.opacity = isSelected ? 0.92 : (isHovered ? 0.48 : 0.0);
        line.visible = line.material.opacity > 0.01;
      }
    }
  }

  handleResize() {
    if (this.disposed || !this.container) return;
    const width = Math.max(this.container.clientWidth, 240);
    const height = Math.max(this.container.clientHeight, 200);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (!this.userMovedCamera && !this.cameraTween && this.activePreset) {
      this.applyImmediatePreset(this.activePreset);
    }
  }

  animate() {
    if (this.disposed) return;
    requestAnimationFrame(this.animate);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const damp = 1 - Math.exp(-9.0 * dt);

    // 1. Плавный перелёт камеры по ракурсам
    if (this.cameraTween) {
      this.cameraTween.elapsed += dt;
      const t = clamp(this.cameraTween.elapsed / this.cameraTween.duration, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this.cameraTween.startPos, this.cameraTween.endPos, ease);
      this.controls.target.lerpVectors(this.cameraTween.startTarget, this.cameraTween.endTarget, ease);
      if (t >= 1) this.cameraTween = null;
    }

    // 2. Плавное раскрытие прозрачной крыши в режиме «Салон»
    this.currentGlassOpacity = lerp(this.currentGlassOpacity, this.glassTargetOpacity, damp);
    this.currentRoofOpacity = lerp(this.currentRoofOpacity, this.roofTargetOpacity, damp);
    if (this.activeModel) {
      this.syncOpacityToModel(this.activeModel);
    }

    // 3. Деликатная пружинная посадка на подиум при переключении класса автомобиля
    if (this.classSwitchAnim < 1.0) {
      this.classSwitchAnim = Math.min(1.0, this.classSwitchAnim + dt * 5.2);
      const ease = 1 - Math.pow(1 - this.classSwitchAnim, 3);
      const scale = lerp(0.965, 1.0, ease);
      this.carStageRoot.scale.set(scale, scale, scale);
    } else {
      this.carStageRoot.scale.set(1, 1, 1);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    if (this.resizeObserver) this.resizeObserver.disconnect();
    if (this.onWindowResize) window.removeEventListener('resize', this.onWindowResize);

    const dom = this.renderer && this.renderer.domElement;
    if (dom) {
      dom.removeEventListener('pointerdown', this.onPointerDown);
      dom.removeEventListener('pointermove', this.onPointerMove);
      dom.removeEventListener('pointerleave', this.onPointerLeave);
      dom.removeEventListener('pointerup', this.onPointerUp);
    }

    this.scene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });

    if (this.envMap) this.envMap.dispose();
    if (this.dashboardTex) this.dashboardTex.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
