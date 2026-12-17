import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { DRACOLoader } from './vendor/DRACOLoader.js';

/**
 * Фотореалистичная 3D-сцена детейлинг-бокса на готовых GLB-моделях автомобилей:
 * - 'sedan'     : Спортивное купе / седан (Porsche 911 Carrera 4S, models/sedan_porsche_911.glb)
 * - 'crossover' : Городской кроссовер (Audi Q3, models/crossover_audi_q3.glb)
 * - 'suv'       : Рамный внедорожник (Mercedes-AMG G 63, models/suv_amg_g63.glb)
 *
 * Гибридная система подсветки всех 10 зон кузова:
 * - Попиксельный GLSL PPF-шейдер (Fresnel + чёткий световой контур шва через fwidth)
 *   с точной калибровкой по реальным зазорам панелей каждой модели
 * - Точная привязка выделенных узлов (фары, диски, зеркала, салон, двери)
 * - 100% совпадение Raycaster <-> Shader (куда навели/кликнули — та зона подсветилась)
 */

const ZONE_INDEX = {
  hood: 0,
  front_bumper: 1,
  fenders: 2,
  headlights: 3,
  mirrors: 4,
  doors: 5,
  roof: 6,
  rear_bumper: 7,
  wheels: 8,
  interior: 9
};

const INDEX_TO_ZONE = [
  'hood',
  'front_bumper',
  'fenders',
  'headlights',
  'mirrors',
  'doors',
  'roof',
  'rear_bumper',
  'wheels',
  'interior'
];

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

/**
 * Точные калибровочные профили для каждой из 3 реальных 3D-моделей
 * (в нормализованной системе: длина Z = 4.60 м, перед = +Z, зад = -Z, шины на y = 0.000).
 */
const CAR_MODEL_PROFILES = {
  sedan: {
    id: 'sedan',
    label: 'Спортивное купе / седан',
    url: './models/sedan_porsche_911.glb',
    targetLength: 4.60,
    cameraTargetY: 0.54,
    cameraFitScale: 1.07,
    shadowScaleX: 0.98,
    shadowScaleY: 0.98,
    paintFinish: { metalness: 0.62, roughness: 0.17, clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.65 },
    addFallbackInterior: true,
    zones: {
      // Зеркала (выступают сбоку на x=0.77..0.95)
      mirrorXMin: 0.78,
      mirrorZMin: 0.22,
      mirrorZMax: 0.58,
      mirrorYMin: 0.74,
      mirrorYMax: 0.97,
      // Крыша
      roofYMin: 1.02,
      roofZMin: -0.92,
      roofZMax: 0.36,
      roofXMax: 0.64,
      // Передний бампер
      frontCenterZ: 1.93,
      frontSideZ: 1.56,
      frontLowY: 0.60,
      frontUpperY: 0.68,
      // Капот (трапеция между крыльями)
      hoodZMin: 0.90,
      hoodZMax: 1.94,
      hoodYMin: 0.50,
      hoodWBack: 0.61,
      hoodWFront: 0.43,
      hoodNyMin: 0.22,
      // Двери (передний шов вертикальный, задний с изгибом к порогу)
      doorXMin: 0.52,
      doorYMin: 0.18,
      doorYMax: 0.87,
      doorZFront: 0.78,
      doorZRearTop: -0.52,
      doorRearSlope: 0.44,
      doorRearSlopeRefY: 0.80,
      // Задний бампер
      rearCenterZ: -1.78,
      rearSideZ: -1.46,
      rearTopY: 0.62
    }
  },

  crossover: {
    id: 'crossover',
    label: 'Кроссовер',
    url: './models/crossover_audi_q3.glb',
    targetLength: 4.60,
    cameraTargetY: 0.72,
    cameraFitScale: 1.12,
    shadowScaleX: 1.03,
    shadowScaleY: 1.01,
    paintFinish: { metalness: 0.64, roughness: 0.18, clearcoat: 1.0, clearcoatRoughness: 0.045, envMapIntensity: 1.72 },
    addFallbackInterior: false,
    zones: {
      mirrorXMin: 0.90,
      mirrorZMin: 0.42,
      mirrorZMax: 0.73,
      mirrorYMin: 1.07,
      mirrorYMax: 1.25,

      roofYMin: 1.46,
      roofZMin: -1.66,
      roofZMax: 0.48,
      roofXMax: 0.72,

      frontCenterZ: 2.05,
      frontSideZ: 1.74,
      frontLowY: 0.81,
      frontUpperY: 0.89,

      hoodZMin: 0.94,
      hoodZMax: 2.06,
      hoodYMin: 0.88,
      hoodWBack: 0.75,
      hoodWFront: 0.62,
      hoodNyMin: 0.24,

      doorXMin: 0.58,
      doorYMin: 0.23,
      doorYMax: 1.47,
      doorZFront: 0.86,
      doorZRearTop: -1.21,
      doorRearSlope: 0.24,
      doorRearSlopeRefY: 1.16,

      rearCenterZ: -2.02,
      rearSideZ: -1.68,
      rearTopY: 0.86
    }
  },

  suv: {
    id: 'suv',
    label: 'Внедорожник',
    url: './models/suv_amg_g63.glb',
    targetLength: 4.60,
    cameraTargetY: 0.80,
    cameraFitScale: 1.16,
    shadowScaleX: 1.06,
    shadowScaleY: 1.04,
    paintFinish: { metalness: 0.66, roughness: 0.17, clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.72 },
    addFallbackInterior: false,
    zones: {
      mirrorXMin: 0.83,
      mirrorZMin: 0.44,
      mirrorZMax: 0.74,
      mirrorYMin: 1.12,
      mirrorYMax: 1.38,

      roofYMin: 1.67,
      roofZMin: -1.96,
      roofZMax: 0.52,
      roofXMax: 0.82,

      frontCenterZ: 2.06,
      frontSideZ: 1.74,
      frontLowY: 0.67,
      frontUpperY: 0.72,

      hoodZMin: 0.84,
      hoodZMax: 2.05,
      hoodYMin: 1.04,
      hoodWBack: 0.68,
      hoodWFront: 0.44,
      hoodNyMin: 0.28,

      doorXMin: 0.62,
      doorYMin: 0.36,
      doorYMax: 1.67,
      doorZFront: 0.76,
      doorZRearTop: -1.04,
      doorRearSlope: 0.22,
      doorRearSlopeRefY: 1.12,

      rearCenterZ: -2.04,
      rearSideZ: -1.80,
      rearTopY: 0.68
    }
  }
};

/**
 * Точная JS-классификация точки (в нормализованных координатах машины) в зону 0..9.
 * Логика на 100% совпадает с GLSL-функцией classifyCarZone() в фрагментном шейдере.
 */
function classifyBodyPoint(profile, p, n, forcedZoneIdx = -1) {
  const zc = profile.zones;
  const ax = Math.abs(p.x);
  const y = p.y;
  const z = p.z;
  const ny = n ? n.y : 0.0;

  // 1. Зеркала всегда приоритетны (даже если зеркало входит в группу двери)
  if (
    ax > zc.mirrorXMin &&
    z >= zc.mirrorZMin && z <= zc.mirrorZMax &&
    y >= zc.mirrorYMin && y <= zc.mirrorYMax
  ) {
    return ZONE_INDEX.mirrors;
  }

  // 2. Если меш уже жёстко привязан к конкретной зоне (например, отдельный меш двери)
  if (forcedZoneIdx >= 0) {
    return forcedZoneIdx;
  }

  // 3. Крыша
  if (y > zc.roofYMin && z >= zc.roofZMin && z <= zc.roofZMax && ax < zc.roofXMax) {
    return ZONE_INDEX.roof;
  }

  // 4. Передний бампер (с кривой линией стыка к передней арке)
  const frontSeamZ = lerp(zc.frontCenterZ, zc.frontSideZ, smoothstep(0.42, 0.84, ax));
  if (z > zc.frontCenterZ || (z > zc.frontSideZ && y < zc.frontLowY) || (z > frontSeamZ && y < zc.frontUpperY)) {
    return ZONE_INDEX.front_bumper;
  }

  // 5. Капот (трапециевидная верхняя панель между крыльями)
  if (z >= zc.hoodZMin && z <= zc.hoodZMax && y > zc.hoodYMin && ny > zc.hoodNyMin) {
    const tHood = clamp((z - zc.hoodZMin) / (zc.hoodZMax - zc.hoodZMin || 1), 0, 1);
    const hoodHalfW = lerp(zc.hoodWBack, zc.hoodWFront, tHood);
    if (ax < hoodHalfW) {
      return ZONE_INDEX.hood;
    }
  }

  // 6. Задний бампер
  if (z < zc.rearCenterZ || (z < zc.rearSideZ && y < zc.rearTopY)) {
    return ZONE_INDEX.rear_bumper;
  }

  // 7. Двери (боковина между передней и задней арками)
  const rearDoorLimit = zc.doorZRearTop + clamp(zc.doorRearSlopeRefY - y, 0, 0.65) * zc.doorRearSlope;
  if (ax > zc.doorXMin && y >= zc.doorYMin && y <= zc.doorYMax && z <= zc.doorZFront && z >= rearDoorLimit) {
    return ZONE_INDEX.doors;
  }

  // 8. Всё остальное окрашенное железо: передние и задние крылья
  return ZONE_INDEX.fenders;
}

/**
 * Генерирует студийное HDRI-окружение детейлинг-бокса:
 * чёткие потолочные LED-соты/полосы + два боковых софтбокса для идеальных бликов на лаке.
 */
function createDetailingStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0b0f16);

  // Тёмные матовые стены бокса
  const roomGeo = new THREE.BoxGeometry(22, 12, 22);
  const roomMat = new THREE.MeshBasicMaterial({ color: 0x101622, side: THREE.BackSide });
  const room = new THREE.Mesh(roomGeo, roomMat);
  room.position.y = 4.5;
  envScene.add(room);

  // Потолочные продольные и поперечные LED-лампы детейлинг-бокса (дают чёткие ровные линии бликов на кузове)
  const ledWhite = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 4.4, 4.8) });
  const ledWarm = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 3.2, 2.6) });
  const ledCool = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 3.0, 4.1) });

  // 3 длинные потолочные полосы над авто
  for (const x of [-2.4, 0, 2.4]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 11.5), ledWhite);
    strip.position.set(x, 6.2, 0);
    strip.rotation.x = Math.PI / 2;
    envScene.add(strip);
  }
  // 4 поперечные перемычки (сетка детейлинг-бокса)
  for (const z of [-4.5, -1.5, 1.5, 4.5]) {
    const cross = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.34), ledWhite);
    cross.position.set(0, 6.18, z);
    cross.rotation.x = Math.PI / 2;
    envScene.add(cross);
  }

  // Правый и левый боковые софтбоксы (подчёркивают рёбра дверей и колёсные арки)
  const sideRight = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 1.5), ledWarm);
  sideRight.position.set(7.8, 2.3, 0);
  sideRight.rotation.y = -Math.PI / 2;
  envScene.add(sideRight);

  const sideLeft = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 1.5), ledCool);
  sideLeft.position.set(-7.8, 2.3, 0);
  sideLeft.rotation.y = Math.PI / 2;
  envScene.add(sideLeft);

  // Передний и задний контровые софтбоксы
  const frontSoft = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 1.4), ledWhite);
  frontSoft.position.set(0, 2.4, 8.2);
  frontSoft.rotation.y = Math.PI;
  envScene.add(frontSoft);

  const rearSoft = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 1.2), ledCool);
  rearSoft.position.set(0, 2.2, -8.2);
  envScene.add(rearSoft);

  const envRT = pmrem.fromScene(envScene, 0.025);
  pmrem.dispose();
  envScene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
  return envRT;
}

/**
 * Создаёт мягкую текстуру контактной тени под колёсами и днищем автомобиля.
 */
function createContactShadowTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Основная мягкая овальная тень под днищем
  const grad = ctx.createRadialGradient(256, 256, 35, 256, 256, 240);
  grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.88)');
  grad.addColorStop(0.48, 'rgba(0, 0, 0, 0.66)');
  grad.addColorStop(0.78, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Усиленные пятна контакта под 4 колёсами
  const wheelSpots = [
    [138, 128],
    [374, 128],
    [138, 384],
    [374, 384]
  ];
  for (const [wx, wy] of wheelSpots) {
    const wg = ctx.createRadialGradient(wx, wy, 6, wx, wy, 56);
    wg.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    wg.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.arc(wx, wy, 56, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Создаёт текстуру тёмного наливного пола детейлинг-бокса с деликатным радиальным блеском.
 */
function createPodiumTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(256, 256, 18, 256, 256, 256);
  g.addColorStop(0, '#222936');
  g.addColorStop(0.55, '#171c26');
  g.addColorStop(0.88, '#10141c');
  g.addColorStop(1, '#0b0e14');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  // Тонкие технологические кольца разметки подиума
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1.5;
  for (const r of [140, 200, 240]) {
    ctx.beginPath();
    ctx.arc(256, 256, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Инжектирует попиксельную подсветку PPF-зон в любой MeshPhysicalMaterial / MeshStandardMaterial
 * для окрашенных деталей кузова. Сохраняет 100% четкость clearcoat-бликов, AO и теней.
 */
function attachCarZoneShader(material, profile, sharedUniforms) {
  const zc = profile.zones;
  material.customProgramCacheKey = () => `gran-ppf-zone-v2-${profile.id}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uZoneState = sharedUniforms.uZoneState;
    shader.uniforms.uInteriorCut = sharedUniforms.uInteriorCut;
    shader.uniforms.uTime = sharedUniforms.uTime;

    shader.uniforms.uMirrorBounds = {
      value: new THREE.Vector4(zc.mirrorXMin, zc.mirrorZMin, zc.mirrorZMax, zc.mirrorYMin)
    };
    shader.uniforms.uMirrorYMax = { value: zc.mirrorYMax };
    shader.uniforms.uRoofBounds = {
      value: new THREE.Vector4(zc.roofYMin, zc.roofZMin, zc.roofZMax, zc.roofXMax)
    };
    shader.uniforms.uFrontBounds = {
      value: new THREE.Vector4(zc.frontCenterZ, zc.frontSideZ, zc.frontLowY, zc.frontUpperY)
    };
    shader.uniforms.uHoodBoundsA = {
      value: new THREE.Vector4(zc.hoodZMin, zc.hoodZMax, zc.hoodYMin, zc.hoodNyMin)
    };
    shader.uniforms.uHoodBoundsB = {
      value: new THREE.Vector2(zc.hoodWBack, zc.hoodWFront)
    };
    shader.uniforms.uDoorBoundsA = {
      value: new THREE.Vector4(zc.doorXMin, zc.doorYMin, zc.doorYMax, zc.doorZFront)
    };
    shader.uniforms.uDoorBoundsB = {
      value: new THREE.Vector3(zc.doorZRearTop, zc.doorRearSlope, zc.doorRearSlopeRefY)
    };
    shader.uniforms.uRearBounds = {
      value: new THREE.Vector3(zc.rearCenterZ, zc.rearSideZ, zc.rearTopY)
    };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aCarPos;
        attribute vec3 aCarNorm;
        attribute float aZoneOverride;
        varying vec3 vCarPos;
        varying vec3 vCarNorm;
        varying float vZoneOverride;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCarPos = aCarPos;
        vCarNorm = aCarNorm;
        vZoneOverride = aZoneOverride;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uZoneState[10];
        uniform float uInteriorCut;
        uniform float uTime;
        uniform vec4 uMirrorBounds;
        uniform float uMirrorYMax;
        uniform vec4 uRoofBounds;
        uniform vec4 uFrontBounds;
        uniform vec4 uHoodBoundsA;
        uniform vec2 uHoodBoundsB;
        uniform vec4 uDoorBoundsA;
        uniform vec3 uDoorBoundsB;
        uniform vec3 uRearBounds;
        varying vec3 vCarPos;
        varying vec3 vCarNorm;
        varying float vZoneOverride;

        int granClassifyZone(vec3 p, vec3 n, float ov) {
          float ax = abs(p.x);
          float y = p.y;
          float z = p.z;
          float ny = n.y;

          // 1. Mirrors
          if (ax > uMirrorBounds.x && z >= uMirrorBounds.y && z <= uMirrorBounds.z && y >= uMirrorBounds.w && y <= uMirrorYMax) {
            return 4;
          }
          // 2. Explicit mesh override
          if (ov >= -0.2) {
            return int(ov + 0.5);
          }
          // 3. Roof
          if (y > uRoofBounds.x && z >= uRoofBounds.y && z <= uRoofBounds.z && ax < uRoofBounds.w) {
            return 6;
          }
          // 4. Front bumper
          float frontSeamZ = mix(uFrontBounds.x, uFrontBounds.y, smoothstep(0.42, 0.84, ax));
          if (z > uFrontBounds.x || (z > uFrontBounds.y && y < uFrontBounds.z) || (z > frontSeamZ && y < uFrontBounds.w)) {
            return 1;
          }
          // 5. Hood
          if (z >= uHoodBoundsA.x && z <= uHoodBoundsA.y && y > uHoodBoundsA.z && ny > uHoodBoundsA.w) {
            float tHood = clamp((z - uHoodBoundsA.x) / max(0.001, uHoodBoundsA.y - uHoodBoundsA.x), 0.0, 1.0);
            float hoodHalfW = mix(uHoodBoundsB.x, uHoodBoundsB.y, tHood);
            if (ax < hoodHalfW) {
              return 0;
            }
          }
          // 6. Rear bumper
          if (z < uRearBounds.x || (z < uRearBounds.y && y < uRearBounds.z)) {
            return 7;
          }
          // 7. Doors
          float rearDoorLimit = uDoorBoundsB.x + clamp(uDoorBoundsB.z - y, 0.0, 0.65) * uDoorBoundsB.y;
          if (ax > uDoorBoundsA.x && y >= uDoorBoundsA.y && y <= uDoorBoundsA.z && z <= uDoorBoundsA.w && z >= rearDoorLimit) {
            return 5;
          }
          // 8. Fenders
          return 2;
        }

        float granReadZoneState(int zi) {
          if (zi == 0) return uZoneState[0];
          if (zi == 1) return uZoneState[1];
          if (zi == 2) return uZoneState[2];
          if (zi == 3) return uZoneState[3];
          if (zi == 4) return uZoneState[4];
          if (zi == 5) return uZoneState[5];
          if (zi == 6) return uZoneState[6];
          if (zi == 7) return uZoneState[7];
          if (zi == 8) return uZoneState[8];
          return uZoneState[9];
        }`
      )
      .replace(
        '#include <dithering_fragment>',
        `{
          int gZone = granClassifyZone(vCarPos, normalize(vCarNorm), vZoneOverride);

          // В ракурсе «Салон» открываем крышу без артефактов прозрачности
          if (uInteriorCut > 0.35 && gZone == 6) {
            discard;
          }

          float zState = granReadZoneState(gZone);
          float selMask = step(0.85, zState);
          float hovMask = step(0.25, zState) * (1.0 - selMask);
          float selHov = step(1.2, zState);

          // Аккуратный световой контур ровно на стыке выбранной и невыбранной зоны
          float seamEdge = clamp(fwidth(selMask) * 1.45, 0.0, 1.0);
          float hovEdge = clamp(fwidth(hovMask) * 1.25, 0.0, 1.0);

          // Fresnel-блик по кривизне панели для эффекта защитной PPF-плёнки
          vec3 gViewDir = normalize(vViewPosition);
          vec3 gNorm = normalize(vNormal);
          float fresnel = pow(1.0 - clamp(abs(dot(gNorm, gViewDir)), 0.0, 1.0), 2.1);

          if (selMask > 0.5) {
            // Сохраняем яркость студийных бликов и теней, переводя тон панели в чистый золотой PPF-щит
            float luma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
            vec3 ppfGold = vec3(1.00, 0.69, 0.16);
            vec3 ppfDeep = vec3(0.55, 0.31, 0.04);
            // Перекрашиваем основу с сохранением контраста бликов и глубоких теней
            vec3 tinted = mix(ppfDeep, ppfGold, clamp(luma * 1.65 + 0.14, 0.0, 1.0));
            // Оставляем верхние зеркальные блики лака кристально белыми
            float specBoost = smoothstep(0.58, 1.05, luma);
            tinted = mix(tinted, gl_FragColor.rgb * 1.12, specBoost * 0.65);

            float mixStrength = selHov > 0.5 ? 0.84 : 0.76;
            gl_FragColor.rgb = mix(gl_FragColor.rgb, tinted, mixStrength);
            gl_FragColor.rgb += vec3(1.0, 0.78, 0.24) * fresnel * (selHov > 0.5 ? 0.36 : 0.24);
            gl_FragColor.rgb += vec3(1.0, 0.88, 0.48) * seamEdge * 0.72;
          } else if (hovMask > 0.5) {
            gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb + vec3(0.22, 0.18, 0.10), 0.55);
            gl_FragColor.rgb += vec3(1.0, 0.85, 0.45) * fresnel * 0.32;
            gl_FragColor.rgb += vec3(1.0, 0.88, 0.55) * hovEdge * 0.50;
          }
        }
        #include <dithering_fragment>`
      );
  };
  material.needsUpdate = true;
}

/**
 * Записывает нормализованные координаты машины (aCarPos, aCarNorm, aZoneOverride) в BufferGeometry.
 */
function bakeCarSpaceAttributes(mesh, carWrapperInvMatrix, forcedZoneIdx = -1) {
  const geom = mesh.geometry;
  if (!geom || !geom.attributes || !geom.attributes.position) return;

  const posAttr = geom.attributes.position;
  const normAttr = geom.attributes.normal;
  const count = posAttr.count;

  const toCar = new THREE.Matrix4().multiplyMatrices(carWrapperInvMatrix, mesh.matrixWorld);
  const normalMat = new THREE.Matrix3().getNormalMatrix(toCar);

  const carPos = new Float32Array(count * 3);
  const carNorm = new Float32Array(count * 3);
  const zoneOv = new Float32Array(count);

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(toCar);
    carPos[i * 3] = v.x;
    carPos[i * 3 + 1] = v.y;
    carPos[i * 3 + 2] = v.z;

    if (normAttr) {
      n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
    } else {
      n.set(0, 1, 0);
    }
    carNorm[i * 3] = n.x;
    carNorm[i * 3 + 1] = n.y;
    carNorm[i * 3 + 2] = n.z;
    zoneOv[i] = forcedZoneIdx;
  }

  geom.setAttribute('aCarPos', new THREE.BufferAttribute(carPos, 3));
  geom.setAttribute('aCarNorm', new THREE.BufferAttribute(carNorm, 3));
  geom.setAttribute('aZoneOverride', new THREE.BufferAttribute(zoneOv, 1));
}

export class DetailingCarScene {
  constructor(container, options = {}) {
    this.container = container;
    this.onZoneToggle = options.onZoneToggle || (() => {});
    this.onZoneHover = options.onZoneHover || (() => {});

    this.selectedZones = new Set(options.initialZones || []);
    this.hoveredZone = null;
    this.basePaintHex = options.initialPaintHex || '#214F94';
    this.currentClassId = CAR_MODEL_PROFILES[options.initialClassId] ? options.initialClassId : 'sedan';

    this.modelsByClass = new Map();
    this.loadingPromises = new Map();
    this.activeModel = null;

    this.activePreset = 'hero';
    this.userMovedCamera = false;
    this.interiorViewActive = false;
    this.cameraTween = null;
    this.classSwitchAnim = 1.0;

    this.currentGlassOpacity = 0.52;
    this.glassTargetOpacity = 0.52;
    this.currentInteriorCut = 0.0;
    this.interiorCutTarget = 0.0;

    this.clock = new THREE.Clock();
    this.disposed = false;
    this.needsRender = true;
    this._lastCamPos = new THREE.Vector3();
    this._lastCamTarget = new THREE.Vector3();

    this.initRendererAndScene();
    this.initStudioStage();
    this.initLoaders();
    this.initLoadingBadge();
    this.setupInteractions();

    this.applyImmediatePreset('hero');
    this.activateCarClass(this.currentClassId, true);

    this.animate = this.animate.bind(this);
    this.animate();
  }

  initRendererAndScene() {
    const width = Math.max(this.container.clientWidth, 280);
    const height = Math.max(this.container.clientHeight, 240);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f131a);
    this.scene.fog = new THREE.FogExp2(0x0f131a, 0.042);

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.08, 60);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // Высококонтрастное студийное HDRI детейлинг-бокса
    this.envRT = createDetailingStudioEnvironment(this.renderer);
    this.scene.environment = this.envRT.texture;

    // Трёхточечный студийный свет в дополнение к HDRI
    const hemi = new THREE.HemisphereLight(0xdce8ff, 0x161b24, 0.55);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(4.5, 7.5, 5.2);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x9ec5ff, 0.85);
    rimLight.position.set(-5.5, 4.2, -4.8);
    this.scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xffe7c2, 0.45);
    fillLight.position.set(-4.0, 2.2, 4.5);
    this.scene.add(fillLight);

    // OrbitControls с плавным демпфированием
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = false;
    const isCoarsePointer = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    this.controls.enableZoom = !isCoarsePointer;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 8.4;
    this.controls.minPolarAngle = 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.488;
    this.controls.rotateSpeed = isCoarsePointer ? 0.85 : 0.72;
    this.renderer.domElement.style.touchAction = 'none';
    this.controls.addEventListener('change', () => {
      this.needsRender = true;
    });

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.onWindowResize = () => this.handleResize();
    window.addEventListener('resize', this.onWindowResize);
  }

  initStudioStage() {
    this.carStageRoot = new THREE.Group();
    this.scene.add(this.carStageRoot);

    // Подиум детейлинг-бокса
    this.podiumTex = createPodiumTexture();
    const podiumMat = new THREE.MeshStandardMaterial({
      map: this.podiumTex,
      roughness: 0.34,
      metalness: 0.28,
      envMapIntensity: 0.75
    });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(3.38, 3.50, 0.08, 72), podiumMat);
    podium.position.y = -0.041;
    this.scene.add(podium);

    // Золотой светодиодный кант подиума (фирменный стиль ГРАНЬ)
    const rimGeo = new THREE.RingGeometry(3.32, 3.37, 96);
    rimGeo.rotateX(-Math.PI / 2);
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0xf0aa24,
      transparent: true,
      opacity: 0.65
    });
    const podiumRim = new THREE.Mesh(rimGeo, rimMat);
    podiumRim.position.y = 0.002;
    this.scene.add(podiumRim);

    // Бесконечный тёмный пол студии вокруг подиума
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0c1017,
      roughness: 0.78,
      metalness: 0.12
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(22, 48), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.082;
    this.scene.add(floor);

    // Контактная тень под колёсами автомобиля
    this.shadowTex = createContactShadowTexture();
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    });
    const shadowGeo = new THREE.PlaneGeometry(2.65, 5.25);
    shadowGeo.rotateX(-Math.PI / 2);
    this.contactShadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.contactShadowMesh.position.y = 0.003;
    this.scene.add(this.contactShadowMesh);

    // Потолочная LED-решётка детейлинг-бокса (видна в верхней части кадра)
    const gridGroup = new THREE.Group();
    gridGroup.position.y = 3.55;
    const ledBarMat = new THREE.MeshBasicMaterial({
      color: 0xe6eefc,
      transparent: true,
      opacity: 0.55
    });
    for (const x of [-2.2, -0.75, 0.75, 2.2]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.025, 6.2), ledBarMat);
      bar.position.set(x, 0, 0);
      gridGroup.add(bar);
    }
    for (const z of [-3.1, -1.55, 0, 1.55, 3.1]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(4.46, 0.025, 0.055), ledBarMat);
      bar.position.set(0, 0, z);
      gridGroup.add(bar);
    }
    this.scene.add(gridGroup);
  }

  initLoaders() {
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('./vendor/draco/');
    this.dracoLoader.preload();

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
  }

  initLoadingBadge() {
    const parent = this.container.parentElement;
    if (!parent) return;
    let badge = parent.querySelector('.stage-loading-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'stage-loading-badge';
      badge.setAttribute('aria-live', 'polite');
      badge.innerHTML = '<span class="stage-loading-dot"></span><span>Загрузка 3D-модели…</span>';
      badge.style.cssText = [
        'position:absolute',
        'left:50%',
        'top:50%',
        'transform:translate(-50%,-50%)',
        'display:none',
        'align-items:center',
        'gap:10px',
        'padding:10px 16px',
        'border-radius:999px',
        'background:rgba(15,19,26,0.88)',
        'border:1px solid rgba(240,170,36,0.38)',
        'color:#f3f6fb',
        'font-size:13px',
        'font-weight:500',
        'pointer-events:none',
        'z-index:12',
        'backdrop-filter:blur(8px)'
      ].join(';');
      const dot = badge.querySelector('.stage-loading-dot');
      if (dot) {
        dot.style.cssText = 'width:8px;height:8px;border-radius:50%;background:#f5a524;box-shadow:0 0 10px #f5a524;';
      }
      parent.appendChild(badge);
    }
    this.loadingBadge = badge;
  }

  setLoadingVisible(visible, text = 'Загрузка 3D-модели…') {
    if (!this.loadingBadge) return;
    const span = this.loadingBadge.querySelector('span:last-child');
    if (span) span.textContent = text;
    this.loadingBadge.style.display = visible ? 'inline-flex' : 'none';
  }

  /**
   * Загружает, нормализует и оснащает 3D-модель системой подсветки всех 10 зон.
   */
  async loadCarModelForClass(classId) {
    if (this.modelsByClass.has(classId)) {
      return this.modelsByClass.get(classId);
    }
    if (this.loadingPromises.has(classId)) {
      return this.loadingPromises.get(classId);
    }

    const profile = CAR_MODEL_PROFILES[classId] || CAR_MODEL_PROFILES.sedan;
    const promise = (async () => {
      const gltf = await new Promise((resolve, reject) => {
        this.gltfLoader.load(
          profile.url,
          resolve,
          (xhr) => {
            if (classId === this.currentClassId && xhr && xhr.total > 0) {
              const pct = Math.min(99, Math.round((xhr.loaded / xhr.total) * 100));
              this.setLoadingVisible(true, `Загрузка 3D · ${pct}%`);
            }
          },
          reject
        );
      });
      const model = this.prepareNormalizedCar(gltf.scene, profile);
      this.modelsByClass.set(classId, model);
      this.carStageRoot.add(model.root);
      model.root.visible = (classId === this.currentClassId);
      return model;
    })();

    this.loadingPromises.set(classId, promise);
    try {
      return await promise;
    } finally {
      this.loadingPromises.delete(classId);
    }
  }

  /**
   * Нормализует габариты GLB (длина 4.60 м, перед +Z, колёса ровно на y = 0.000),
   * привязывает шейдер подсветки кузова и распределяет меши по всем 10 зонам.
   */
  prepareNormalizedCar(sceneRoot, profile) {
    // 1. Скрываем встроенные плоскости пола/тени в исходных GLB
    sceneRoot.traverse((obj) => {
      if (!obj.isMesh) return;
      const mName = (obj.material && obj.material.name) ? obj.material.name : '';
      if (profile.id === 'sedan' && (obj.name === 'Plane_0' || mName === 'Material')) {
        obj.visible = false;
      }
    });

    sceneRoot.updateMatrixWorld(true);
    const rawBox = new THREE.Box3();
    sceneRoot.traverse((o) => {
      if (o.isMesh && o.visible) rawBox.expandByObject(o);
    });
    const rawSize = rawBox.getSize(new THREE.Vector3());

    const wrapper = new THREE.Group();
    wrapper.name = `car_root_${profile.id}`;

    const scale = profile.targetLength / (Math.max(rawSize.x, rawSize.z) || 1);
    sceneRoot.scale.setScalar(scale);
    if (rawSize.x > rawSize.z) {
      sceneRoot.rotation.y = Math.PI / 2;
    }
    wrapper.add(sceneRoot);
    wrapper.updateMatrixWorld(true);

    const normBox = new THREE.Box3();
    wrapper.traverse((o) => {
      if (o.isMesh && o.visible) normBox.expandByObject(o);
    });
    const normCenter = normBox.getCenter(new THREE.Vector3());
    sceneRoot.position.x -= normCenter.x;
    sceneRoot.position.z -= normCenter.z;
    sceneRoot.position.y -= normBox.min.y; // Строго y = 0.000
    wrapper.updateMatrixWorld(true);

    const wrapperInv = wrapper.matrixWorld.clone().invert();

    // Общие uniform-переменные для попиксельного PPF-шейдера данной модели
    const shaderUniforms = {
      uZoneState: { value: new Float32Array(10) },
      uInteriorCut: { value: 0.0 },
      uTime: { value: 0.0 }
    };

    const paintMaterials = [];
    const glassMaterials = [];
    const glassMeshes = [];
    const directZoneMeshes = new Map();
    for (const zId of INDEX_TO_ZONE) directZoneMeshes.set(zId, []);
    const interactiveTargets = [];
    const clonedMatCache = new Map();

    const getUniqueMaterial = (origMat, tagKey) => {
      const key = `${origMat.uuid}::${tagKey}`;
      if (clonedMatCache.has(key)) return clonedMatCache.get(key);
      const mat = origMat.clone();
      mat.userData = {
        ...(origMat.userData || {}),
        baseColor: mat.color ? mat.color.clone() : new THREE.Color(0xffffff),
        baseEmissive: mat.emissive ? mat.emissive.clone() : new THREE.Color(0x000000),
        baseEmissiveIntensity: typeof mat.emissiveIntensity === 'number' ? mat.emissiveIntensity : 1.0,
        baseOpacity: typeof mat.opacity === 'number' ? mat.opacity : 1.0
      };
      clonedMatCache.set(key, mat);
      return mat;
    };

    const registerDirectMesh = (zoneId, mesh, highlightable = true) => {
      mesh.userData.zoneId = zoneId;
      mesh.userData.zoneMode = 'direct';
      mesh.userData.highlightable = highlightable;
      directZoneMeshes.get(zoneId).push(mesh);
      interactiveTargets.push(mesh);
    };

    const classifyAndSetupMesh = (mesh) => {
      if (!mesh.isMesh || !mesh.visible) return;
      const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!origMat) return;

      const meshName = mesh.name || '';
      const parentName = mesh.parent ? (mesh.parent.name || '') : '';
      const matName = origMat.name || '';
      const fullTag = `${meshName} ${parentName} ${matName}`;

      const mb = new THREE.Box3().setFromObject(mesh);
      const center = mb.getCenter(new THREE.Vector3());
      const size = mb.getSize(new THREE.Vector3());

      // --- 1. Колёса и тормоза (wheels) ---
      const isWheel =
        (profile.id === 'sedan' && /^Cylinder\.?00[01]/i.test(meshName)) ||
        /wheel|tyre|tire|alloy|rim|brake|calliper|caliper|sm_disk|sm_hub/i.test(fullTag);

      if (isWheel) {
        const isRubberTire =
          /rubber|tyre_nor|tire$/i.test(matName) ||
          (profile.id === 'crossover' && /tyre_nor/i.test(fullTag));
        const mat = getUniqueMaterial(origMat, isRubberTire ? 'wheel_tire' : 'wheel_rim');
        if (!isRubberTire && mat.isMeshStandardMaterial) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity || 1.0, 1.45);
        }
        mesh.material = mat;
        registerDirectMesh('wheels', mesh, !isRubberTire);
        return;
      }

      // --- 2. Салон (interior) ---
      const isInterior =
        (profile.id === 'crossover' &&
          (/interior|q3_seat|q3_dash|door_int|boot_int|seatbelt|q3_technology|stich|sitich|ao_leather|ao_carpet|soft_leather|ao_plastic_int|ao_plastic_seats|ao_plastic_dashboard|ao_chrome_seats|ao_silver_dashboard|ao_black_s_dashboard|ao_black_sh_seats|ao_chassis_dashboard/i.test(fullTag) &&
            !/boot_ext|exteroir/i.test(fullTag))) ||
        (profile.id === 'suv' &&
          (/sm_interior|mmat_details_int/i.test(fullTag)));

      if (isInterior) {
        const mat = getUniqueMaterial(origMat, 'interior');
        mesh.material = mat;
        registerDirectMesh('interior', mesh, true);
        return;
      }

      // --- 3. Стёкла (windows / glass) ---
      const isFrontHeadlightLens =
        (profile.id === 'sedan' && (matName === 'glass' || matName === 'lights') && center.z > 1.1) ||
        (profile.id === 'crossover' && (/hl\d|hl_inner_glass|hl_projection|hl_chrome/i.test(fullTag)) && center.z > 1.3) ||
        (profile.id === 'suv' && /mmat_lights1/i.test(matName) && center.z > 1.3);

      if (isFrontHeadlightLens) {
        const mat = getUniqueMaterial(origMat, 'headlight');
        if (mat.isMeshStandardMaterial) {
          mat.envMapIntensity = 1.8;
        }
        mesh.material = mat;
        registerDirectMesh('headlights', mesh, true);
        return;
      }

      const isWindowGlass =
        /window|windshield|d_glass|mmat_glass1/i.test(fullTag) &&
        !/tail_cover|hl_cover|hl_inner/i.test(fullTag);

      if (isWindowGlass) {
        const mat = getUniqueMaterial(origMat, 'window_glass');
        mat.transparent = true;
        mat.depthWrite = false;
        if (mat.isMeshStandardMaterial) {
          mat.color.setHex(0x0b111a);
          mat.roughness = 0.05;
          mat.metalness = 0.15;
          mat.envMapIntensity = 1.9;
        }
        mat.userData.baseOpacity = profile.id === 'sedan' ? 0.62 : 0.42;
        mat.opacity = mat.userData.baseOpacity;
        mesh.material = mat;
        mesh.userData.isWindowGlass = true;
        if (!glassMaterials.includes(mat)) glassMaterials.push(mat);
        glassMeshes.push(mesh);
        return;
      }

      // --- 4. Окрашенный кузов (CarPaint -> попиксельный PPF-шейдер) ---
      const isCarPaint =
        (profile.id === 'sedan' && (matName === 'paint' || matName === 'coat')) ||
        (profile.id === 'crossover' && /^ao_carpaint$/i.test(matName)) ||
        (profile.id === 'suv' && /mmat_carpaint/i.test(matName));

      if (isCarPaint) {
        // Определяем, является ли меш уже готовой отдельной дверью в Audi Q3 / AMG G63
        let forcedZoneIdx = -1;
        if (profile.id === 'crossover' && /polySurface2889|polySurface2908|polySurface2899|polySurface2912/i.test(meshName)) {
          forcedZoneIdx = ZONE_INDEX.doors;
        } else if (profile.id === 'suv' && /ANC_Door_/i.test(meshName)) {
          forcedZoneIdx = ZONE_INDEX.doors;
        } else if (profile.id === 'suv' && /SM_Hood_/i.test(meshName)) {
          forcedZoneIdx = ZONE_INDEX.hood;
        }

        // Если это вторичный прозрачный слой coat на Porsche — делаем его чистым невидимым дублем, чтобы не двоить блик
        if (profile.id === 'sedan' && matName === 'coat') {
          mesh.visible = false;
          return;
        }

        const paintMatKey = `paint_body_${profile.id}_${origMat.aoMap ? origMat.aoMap.uuid : 'noao'}`;
        let paintMat = clonedMatCache.get(paintMatKey);
        if (!paintMat) {
          const pf = profile.paintFinish;
          paintMat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(this.basePaintHex),
            metalness: pf.metalness,
            roughness: pf.roughness,
            clearcoat: pf.clearcoat,
            clearcoatRoughness: pf.clearcoatRoughness,
            envMapIntensity: pf.envMapIntensity,
            aoMap: origMat.aoMap || null,
            aoMapIntensity: origMat.aoMap ? 0.85 : 1.0,
            roughnessMap: (profile.id === 'sedan') ? null : (origMat.roughnessMap || null),
            normalMap: origMat.normalMap || null,
            side: origMat.side
          });
          paintMat.userData = { isBodyPaint: true };
          attachCarZoneShader(paintMat, profile, shaderUniforms);
          clonedMatCache.set(paintMatKey, paintMat);
          paintMaterials.push(paintMat);
        }

        // Важно: клонируем geometry если она шарится между мешами, чтобы aCarPos был уникален
        mesh.geometry = mesh.geometry.clone();
        bakeCarSpaceAttributes(mesh, wrapperInv, forcedZoneIdx);

        mesh.material = paintMat;
        mesh.userData.zoneMode = 'shader';
        mesh.userData.forcedZoneIdx = forcedZoneIdx;
        interactiveTargets.push(mesh);
        return;
      }

      // --- 5. Зеркала из чёрного/карбонового пластика (например, на AMG G 63) ---
      const zc = profile.zones;
      const inMirrorPocket =
        Math.abs(center.x) > zc.mirrorXMin * 0.96 &&
        center.z >= zc.mirrorZMin - 0.06 && center.z <= zc.mirrorZMax + 0.06 &&
        center.y >= zc.mirrorYMin - 0.05 && center.y <= zc.mirrorYMax + 0.05 &&
        size.x < 0.36 && size.z < 0.42;

      if (inMirrorPocket) {
        const mat = getUniqueMaterial(origMat, 'mirror_trim');
        mesh.material = mat;
        registerDirectMesh('mirrors', mesh, true);
        return;
      }

      // --- 6. Прочий внешний обвес/хром/решётки/номерные знаки ---
      // Не окрашиваем при выборе зон, чтобы решётки и чёрный пластик оставались чистыми,
      // но оставляем их кликабельными для интуитивного выбора ближайшей зоны бампера/крыла!
      const trimMat = getUniqueMaterial(origMat, 'ext_trim');
      if (trimMat.isMeshStandardMaterial) {
        trimMat.envMapIntensity = Math.max(trimMat.envMapIntensity || 1.0, 1.15);
      }
      mesh.material = trimMat;
      mesh.userData.zoneMode = 'trim_proxy';
      mesh.userData.highlightable = false;
      interactiveTargets.push(mesh);
    };

    // Сначала собираем список всех мешей (чтобы обход не мутировал сцену на лету)
    const allMeshes = [];
    wrapper.traverse((o) => {
      if (o.isMesh) allMeshes.push(o);
    });
    for (const m of allMeshes) {
      classifyAndSetupMesh(m);
    }

    // Если модель — внешнее купе без прорисованного салона (Porsche 911), добавляем аккуратный спорт-салон
    if (profile.addFallbackInterior) {
      this.addCompactSportInterior(wrapper, registerDirectMesh);
    }

    return {
      profile,
      root: wrapper,
      wrapperInv,
      shaderUniforms,
      paintMaterials,
      glassMaterials,
      glassMeshes,
      directZoneMeshes,
      interactiveTargets
    };
  }

  /**
   * Добавляет аккуратный спортивный кожаный салон (ковши, торпедо, руль, консоль)
   * внутрь купе, чтобы ракурс «Салон» и клик по салону работали одинаково на всех 3 моделях.
   */
  addCompactSportInterior(wrapper, registerDirectMesh) {
    const grp = new THREE.Group();
    grp.name = 'porsche_sport_interior';

    const makeLeatherMat = (hex) => {
      const m = new THREE.MeshStandardMaterial({
        color: hex,
        roughness: 0.56,
        metalness: 0.08
      });
      m.userData = {
        baseColor: m.color.clone(),
        baseEmissive: new THREE.Color(0x000000),
        baseEmissiveIntensity: 1.0
      };
      return m;
    };

    const addPart = (geo, mat, pos, rot = [0, 0, 0]) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      grp.add(mesh);
      registerDirectMesh('interior', mesh, true);
    };

    const dashMat = makeLeatherMat(0x232934);
    const seatMat = makeLeatherMat(0x2c3340);
    const trimMat = makeLeatherMat(0x3a4354);

    // Торпедо и центральный тоннель
    addPart(new THREE.BoxGeometry(1.18, 0.24, 0.34), dashMat, [0, 0.64, 0.42]);
    addPart(new THREE.BoxGeometry(0.24, 0.22, 1.12), trimMat, [0, 0.38, -0.04]);

    // Спортивный руль (левый)
    addPart(new THREE.TorusGeometry(0.145, 0.022, 12, 28), trimMat, [0.33, 0.67, 0.22], [0.22, 0, 0]);
    addPart(new THREE.CylinderGeometry(0.045, 0.045, 0.035, 16), dashMat, [0.33, 0.67, 0.22], [Math.PI / 2 + 0.22, 0, 0]);

    // Два анатомических спортивных кресла
    for (const sx of [-0.33, 0.33]) {
      addPart(new THREE.BoxGeometry(0.42, 0.11, 0.44), seatMat, [sx, 0.34, -0.10], [-0.08, 0, 0]);
      addPart(new THREE.BoxGeometry(0.40, 0.56, 0.11), seatMat, [sx, 0.62, -0.34], [-0.24, 0, 0]);
      addPart(new THREE.BoxGeometry(0.20, 0.14, 0.09), trimMat, [sx, 0.92, -0.42], [-0.15, 0, 0]);
    }

    wrapper.add(grp);
  }

  /* ==========================================================================
   * ПЕРЕКЛЮЧЕНИЕ КЛАССА, ЦВЕТА, ПОДСВЕТКИ ЗОН И КАМЕРЫ
   * ========================================================================== */

  async activateCarClass(classId, immediate = false) {
    const validId = CAR_MODEL_PROFILES[classId] ? classId : 'sedan';
    this.currentClassId = validId;
    const reqToken = Symbol('car-load');
    this._latestLoadToken = reqToken;

    const alreadyLoaded = this.modelsByClass.has(validId);
    if (!alreadyLoaded) {
      this.setLoadingVisible(true, `Загрузка 3D: ${CAR_MODEL_PROFILES[validId].label}…`);
    }

    try {
      const model = await this.loadCarModelForClass(validId);
      if (this.disposed || this._latestLoadToken !== reqToken) return;

      for (const [id, mdl] of this.modelsByClass.entries()) {
        mdl.root.visible = (id === validId);
      }

      this.activeModel = model;
      this.hoveredZone = null;

      this.syncPaintToModel(model);
      this.syncOpacityToModel(model);
      this.applyZoneHighlights();

      if (this.contactShadowMesh) {
        this.contactShadowMesh.scale.set(model.profile.shadowScaleX, model.profile.shadowScaleY, 1);
      }

      if (!immediate) {
        this.classSwitchAnim = 0.0;
        if (!this.userMovedCamera && this.activePreset) {
          this.setCameraPreset(this.activePreset);
        }
      } else {
        this.applyImmediatePreset(this.activePreset || 'hero');
      }
      this.needsRender = true;
    } catch (err) {
      console.error('[DetailingCarScene] Ошибка загрузки GLB:', err);
      this.setLoadingVisible(true, 'Не удалось загрузить 3D-модель');
      return;
    }

    this.setLoadingVisible(false);
    this.scheduleBackgroundPrefetch(validId);
  }

  scheduleBackgroundPrefetch(loadedClassId) {
    if (this._prefetched || this.disposed) return;
    this._prefetched = true;
    const rest = Object.keys(CAR_MODEL_PROFILES).filter((id) => id !== loadedClassId);
    const runPrefetch = () => {
      if (this.disposed) return;
      for (const id of rest) {
        const url = CAR_MODEL_PROFILES[id].url;
        fetch(url, { priority: 'low' }).catch(() => {});
      }
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => setTimeout(runPrefetch, 1200), { timeout: 3000 });
    } else {
      setTimeout(runPrefetch, 1800);
    }
  }

  setCarClass(classId) {
    if (!classId || classId === this.currentClassId) return;
    this.activateCarClass(classId, false);
  }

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
    for (const mat of model.paintMaterials) {
      mat.color.copy(baseCol);
    }
  }

  setPaintColor(hex) {
    this.basePaintHex = hex;
    for (const mdl of this.modelsByClass.values()) {
      this.syncPaintToModel(mdl);
    }
    this.needsRender = true;
  }

  syncOpacityToModel(model) {
    if (!model) return;
    const glassFactor = this.interiorViewActive
      ? lerp(1.0, 0.14, this.currentInteriorCut)
      : lerp(1.0, 0.14, this.currentInteriorCut);

    for (const mat of model.glassMaterials) {
      const baseOp = (mat.userData && mat.userData.baseOpacity) ? mat.userData.baseOpacity : 0.45;
      mat.opacity = clamp(baseOp * glassFactor, 0.06, 0.72);
    }
    if (model.shaderUniforms && model.shaderUniforms.uInteriorCut) {
      model.shaderUniforms.uInteriorCut.value = this.currentInteriorCut;
    }
  }

  applyZoneHighlights() {
    if (!this.activeModel) return;

    // 1. Обновляем uniform-массив состояния зон для попиксельного PPF-шейдера кузова
    const arr = this.activeModel.shaderUniforms.uZoneState.value;
    for (let i = 0; i < 10; i++) {
      const zId = INDEX_TO_ZONE[i];
      const isSel = this.selectedZones.has(zId);
      const isHov = this.hoveredZone === zId;
      arr[i] = isSel ? (isHov ? 1.35 : 1.0) : (isHov ? 0.5 : 0.0);
    }

    // 2. Обновляем прямые меши (фары, диски, салон, чёрные зеркала)
    const selectedTint = new THREE.Color(0xffb82e);
    const selectedEmissive = new THREE.Color(0xb86606);
    const hoverEmissive = new THREE.Color(0x4c5d78);

    for (const [zoneId, meshes] of this.activeModel.directZoneMeshes.entries()) {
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
        const baseEmissiveInt = (mat.userData && typeof mat.userData.baseEmissiveIntensity === 'number')
          ? mat.userData.baseEmissiveIntensity
          : 1.0;

        if (isSelected) {
          const tintAmt = zoneId === 'headlights' ? 0.65 : (zoneId === 'wheels' ? 0.58 : 0.52);
          mat.color.copy(baseColor).lerp(selectedTint, tintAmt);
          if (mat.emissive) {
            mat.emissive.copy(selectedEmissive);
            mat.emissiveIntensity = isHovered ? 0.85 : (zoneId === 'headlights' ? 0.78 : 0.55);
          }
        } else if (isHovered) {
          mat.color.copy(baseColor).lerp(selectedTint, 0.25);
          if (mat.emissive) {
            mat.emissive.copy(hoverEmissive);
            mat.emissiveIntensity = 0.45;
          }
        } else {
          mat.color.copy(baseColor);
          if (mat.emissive) {
            mat.emissive.copy(baseEmissive);
            mat.emissiveIntensity = baseEmissiveInt;
          }
        }
      }
    }
    this.needsRender = true;
  }

  /* ==========================================================================
   * RAYCASTER (100% СОВПАДЕНИЕ С ШЕЙДЕРОМ ПОДСВЕТКИ)
   * ========================================================================== */

  resolveHitZone(hit) {
    if (!hit || !hit.object || !this.activeModel) return null;
    const obj = hit.object;

    // Прямые узлы (фары, диски, салон, зеркала)
    if (obj.userData.zoneMode === 'direct') {
      return obj.userData.zoneId || null;
    }

    // Кузовные панели и прокси-обвес классифицируем в нормализованной СК машины
    const localPt = hit.point.clone().applyMatrix4(this.activeModel.wrapperInv);
    let worldNormal = new THREE.Vector3(0, 1, 0);
    if (hit.face && hit.face.normal) {
      const nMat = new THREE.Matrix3().getNormalMatrix(obj.matrixWorld);
      worldNormal.copy(hit.face.normal).applyMatrix3(nMat).normalize();
    }
    const carNormalMat = new THREE.Matrix3().getNormalMatrix(this.activeModel.wrapperInv);
    const localNorm = worldNormal.applyMatrix3(carNormalMat).normalize();

    const forced = typeof obj.userData.forcedZoneIdx === 'number' ? obj.userData.forcedZoneIdx : -1;
    const zIdx = classifyBodyPoint(this.activeModel.profile, localPt, localNorm, forced);
    return INDEX_TO_ZONE[zIdx] || null;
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

      // Обновляем обратную матрицу контейнера на случай анимации масштаба
      this.activeModel.root.updateMatrixWorld(true);
      this.activeModel.wrapperInv.copy(this.activeModel.root.matrixWorld).invert();

      const hits = this.raycaster.intersectObjects(this.activeModel.interactiveTargets, false);
      if (!hits.length) return null;

      // В режиме «Салон» пропускаем верхнюю часть крыши, чтобы клик сразу попадал на сиденья/торпедо
      for (const hit of hits) {
        const zId = this.resolveHitZone(hit);
        if (!zId) continue;
        if (this.interiorViewActive && zId === 'roof') continue;
        return zId;
      }
      return null;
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
      // Строго < 6px, чтобы вращение камеры никогда не вызывало ложных кликов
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
    const profile = CAR_MODEL_PROFILES[this.currentClassId] || CAR_MODEL_PROFILES.sedan;
    const isCompactMobile = Boolean(
      this.container && this.container.clientHeight > 0 && this.container.clientHeight < 380
    );
    const mobileLiftY = isCompactMobile ? 0.16 : 0.0;
    const mobileFit = isCompactMobile ? 1.15 : 1.0;

    const ty = profile.cameraTargetY + mobileLiftY;
    const fs = profile.cameraFitScale * mobileFit;

    return {
      hero: {
        pos: new THREE.Vector3(3.65, 1.48 + (ty - 0.56) * 0.85, 4.10),
        target: new THREE.Vector3(-0.08, ty, -0.02),
        interior: false,
        fitScale: 1.0 * fs
      },
      front: {
        pos: new THREE.Vector3(1.36, 1.18 + (ty - 0.56) * 0.85, 4.84),
        target: new THREE.Vector3(0, ty - 0.02, 0.25),
        interior: false,
        fitScale: 0.96 * fs
      },
      side: {
        pos: new THREE.Vector3(5.62, 1.22 + (ty - 0.56) * 0.8, 0.04),
        target: new THREE.Vector3(0, ty + 0.02, -0.02),
        interior: false,
        fitScale: 1.22 * fs
      },
      rear: {
        pos: new THREE.Vector3(-2.15, 1.42 + (ty - 0.56) * 0.85, -4.68),
        target: new THREE.Vector3(0, ty + 0.02, -0.22),
        interior: false,
        fitScale: 0.99 * fs
      },
      interior: {
        pos: new THREE.Vector3(1.42, 2.08 + (ty - 0.56) * 1.15, -0.45),
        target: new THREE.Vector3(0.02, ty + 0.08, 0.16),
        interior: true,
        fitScale: isCompactMobile ? 0.92 : 0.88
      }
    };
  }

  computeFittedCameraPos(chosen) {
    const aspect = this.camera.aspect || 1.4;
    const aspectFactor = chosen.interior
      ? clamp(1.20 / aspect, 0.94, 1.22)
      : clamp(1.44 / aspect, 0.96, 1.42) * (chosen.fitScale || 1.0);
    const offset = chosen.pos.clone().sub(chosen.target).multiplyScalar(aspectFactor);
    return chosen.target.clone().add(offset);
  }

  applyImmediatePreset(presetName) {
    const presets = this.getCameraPresets();
    const chosen = presets[presetName] || presets.hero;
    this.activePreset = presetName;
    this.userMovedCamera = false;
    this.interiorViewActive = chosen.interior;
    this.interiorCutTarget = chosen.interior ? 1.0 : 0.0;
    this.currentInteriorCut = this.interiorCutTarget;

    this.controls.target.copy(chosen.target);
    this.camera.position.copy(this.computeFittedCameraPos(chosen));
    this.controls.update();
    this.needsRender = true;
  }

  setCameraPreset(presetName) {
    const presets = this.getCameraPresets();
    const chosen = presets[presetName] || presets.hero;
    this.activePreset = presetName;
    this.userMovedCamera = false;
    this.interiorViewActive = chosen.interior;
    this.interiorCutTarget = chosen.interior ? 1.0 : 0.0;

    this.cameraTween = {
      startPos: this.camera.position.clone(),
      endPos: this.computeFittedCameraPos(chosen),
      startTarget: this.controls.target.clone(),
      endTarget: chosen.target.clone(),
      elapsed: 0,
      duration: 0.62
    };
    this.needsRender = true;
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
    this.needsRender = true;
  }

  animate() {
    if (this.disposed) return;
    requestAnimationFrame(this.animate);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const damp = 1 - Math.exp(-9.0 * dt);
    let activeAnim = false;

    if (this.cameraTween) {
      activeAnim = true;
      this.cameraTween.elapsed += dt;
      const t = clamp(this.cameraTween.elapsed / this.cameraTween.duration, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this.cameraTween.startPos, this.cameraTween.endPos, ease);
      this.controls.target.lerpVectors(this.cameraTween.startTarget, this.cameraTween.endTarget, ease);
      if (t >= 1) this.cameraTween = null;
    }

    if (Math.abs(this.currentInteriorCut - this.interiorCutTarget) > 0.002) {
      activeAnim = true;
      this.currentInteriorCut = lerp(this.currentInteriorCut, this.interiorCutTarget, damp);
      if (Math.abs(this.currentInteriorCut - this.interiorCutTarget) <= 0.002) {
        this.currentInteriorCut = this.interiorCutTarget;
      }
      if (this.activeModel) {
        this.syncOpacityToModel(this.activeModel);
      }
    }

    if (this.classSwitchAnim < 1.0) {
      activeAnim = true;
      this.classSwitchAnim = Math.min(1.0, this.classSwitchAnim + dt * 5.2);
      const ease = 1 - Math.pow(1 - this.classSwitchAnim, 3);
      const scale = lerp(0.965, 1.0, ease);
      this.carStageRoot.scale.set(scale, scale, scale);
    } else if (this.carStageRoot.scale.x !== 1) {
      this.carStageRoot.scale.set(1, 1, 1);
      activeAnim = true;
    }

    this.controls.update();
    const camMoved =
      this.camera.position.distanceToSquared(this._lastCamPos) > 1e-8 ||
      this.controls.target.distanceToSquared(this._lastCamTarget) > 1e-8;

    if (activeAnim || camMoved || this.needsRender) {
      if (this.activeModel) {
        this.activeModel.shaderUniforms.uTime.value += dt;
      }
      this._lastCamPos.copy(this.camera.position);
      this._lastCamTarget.copy(this.controls.target);
      this.needsRender = false;
      this.renderer.render(this.scene, this.camera);
    }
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

    if (this.envRT) this.envRT.dispose();
    if (this.podiumTex) this.podiumTex.dispose();
    if (this.shadowTex) this.shadowTex.dispose();
    if (this.dracoLoader) this.dracoLoader.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
