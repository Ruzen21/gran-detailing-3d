/**
 * КОНФИГУРАЦИЯ СТУДИИ ДЕТЕЙЛИНГА (настройка под клиента за 5 минут)
 * Поменяйте название, контакты, реквизиты 152-ФЗ и базовые цены зон/услуг.
 * Все расчёты в 3D-калькуляторе, смете и политике обновятся автоматически.
 */

export const DEFAULT_CONFIG = {
  studio: {
    name: 'ГРАНЬ Детейлинг',
    shortBadge: 'ГРАНЬ',
    tagline: 'Бронеплёнка, керамика и уход за кузовом',
    city: 'Екатеринбург',
    address: 'г. Екатеринбург, ул. Радищева, 61, бокс 4',
    phone: '+7 (343) 289-45-10',
    phoneHref: '+73432894510',
    workHours: 'Ежедневно с 09:00 до 21:00',
    ownerPin: '0000'
  },

  legal152FZ: {
    operatorName: 'ИП Соколов Артём Андреевич',
    inn: '667109482315',
    ogrnip: '324665800149210',
    legalAddress: '620014, Свердловская обл., г. Екатеринбург, ул. Радищева, 61',
    privacyEmail: 'privacy@gran-detail.ru',
    policyDate: '01.12.2026'
  },

  promo: {
    discountPercent: 10,
    promoCode: 'POLISH10',
    buttonTitle: 'Отполируй капот пальцем: скидка −10%',
    modalTitle: 'Располируйте матовый лак до зеркала',
    modalHint: 'Водите пальцем или мышкой по капоту, чтобы убрать паутинку царапин и открыть скидку 10% на смету.'
  },

  paintColors: [
    { id: 'sapphire', name: 'Сапфир', hex: '#214F94' },
    { id: 'graphite', name: 'Графит', hex: '#354050' },
    { id: 'silver', name: 'Титан', hex: '#8A98AA' },
    { id: 'ruby', name: 'Рубин', hex: '#881D2E' }
  ],

  carClasses: [
    {
      id: 'sedan',
      name: 'Седан',
      fullName: 'Седан / купе',
      priceMultiplier: 1.0,
      timeMultiplier: 1.0,
      visual: {
        lift: 0.0,
        bodyScaleY: 1.0,
        cabinScaleY: 1.0,
        trackScaleX: 1.0,
        wheelScale: 1.0,
        roofRails: false
      }
    },
    {
      id: 'crossover',
      name: 'Кроссовер',
      fullName: 'Кроссовер',
      priceMultiplier: 1.15,
      timeMultiplier: 1.12,
      visual: {
        lift: 0.085,
        bodyScaleY: 1.07,
        cabinScaleY: 1.08,
        trackScaleX: 1.03,
        wheelScale: 1.06,
        roofRails: true
      }
    },
    {
      id: 'suv',
      name: 'Внедорожник',
      fullName: 'Внедорожник',
      priceMultiplier: 1.30,
      timeMultiplier: 1.25,
      visual: {
        lift: 0.16,
        bodyScaleY: 1.14,
        cabinScaleY: 1.15,
        trackScaleX: 1.06,
        wheelScale: 1.12,
        roofRails: true
      }
    }
  ],

  services: [
    {
      id: 'ppf',
      name: 'Бронеплёнка PPF',
      shortName: 'Бронеплёнка PPF',
      description: 'Полиуретан 200 мкм, защита лака от камней, пескоструя и реагентов',
      popular: true,
      rateMultiplier: 1.0,
      timeMultiplier: 1.0,
      mode: 'zones',
      interiorNote: 'Оклейка глянцевых консолей и экранов салона',
      interiorFactor: 0.45
    },
    {
      id: 'ceramic',
      name: 'Полировка + керамика',
      shortName: 'Полировка + керамика',
      description: 'Восстановительная полировка кузова и 2 слоя керамического состава 9H',
      popular: true,
      rateMultiplier: 0.46,
      timeMultiplier: 0.65,
      mode: 'zones',
      interiorNote: 'Керамическая пропитка кожи и защита пластика',
      interiorFactor: 0.5
    },
    {
      id: 'interior_clean',
      name: 'Химчистка салона',
      shortName: 'Химчистка салона',
      description: 'Деликатная чистка сидений, пола, потолка, ремней и озонация воздуха',
      popular: true,
      rateMultiplier: 1.0,
      timeMultiplier: 1.0,
      mode: 'interior_package',
      packageBasePrice: 14500,
      packageHours: 6.0
    },
    {
      id: 'antichrome',
      name: 'Антихром / тонировка',
      shortName: 'Антихром / тонировка',
      description: 'Оклейка хрома в чёрный глянец и атермальная тонировка стёкол',
      popular: true,
      rateMultiplier: 0.36,
      timeMultiplier: 0.45,
      mode: 'zones',
      minBaseFee: 4000,
      interiorNote: 'Атермальная плёнка по остеклению изнутри',
      interiorFactor: 0.6
    },
    {
      id: 'anti_rain',
      name: 'Антидождь на стёкла',
      shortName: 'Антидождь',
      description: 'Гидрофобное покрытие лобового и боковых стёкол на 6–9 месяцев',
      popular: false,
      rateMultiplier: 1.0,
      timeMultiplier: 1.0,
      mode: 'fixed_package',
      packageBasePrice: 3500,
      packageHours: 1.0
    },
    {
      id: 'pdr',
      name: 'Удаление вмятин (PDR)',
      shortName: 'Удаление вмятин PDR',
      description: 'Беспокрасочное выправление вмятин с сохранением родного лака',
      popular: false,
      rateMultiplier: 1.0,
      timeMultiplier: 1.0,
      mode: 'fixed_package',
      packageBasePrice: 6000,
      packageHours: 2.0
    },
    {
      id: 'soundproof',
      name: 'Шумоизоляция салона',
      shortName: 'Шумоизоляция',
      description: 'Многослойная вибро- и шумоизоляция дверей, пола, арок и багажника',
      popular: false,
      rateMultiplier: 1.0,
      timeMultiplier: 1.0,
      mode: 'fixed_package',
      packageBasePrice: 42000,
      packageHours: 14.0
    },
    {
      id: 'leather_repair',
      name: 'Реставрация кожи',
      shortName: 'Реставрация кожи',
      description: 'Устранение потёртостей, заломов и локальная покраска сидений или руля',
      popular: false,
      rateMultiplier: 1.0,
      timeMultiplier: 1.0,
      mode: 'fixed_package',
      packageBasePrice: 8500,
      packageHours: 3.5
    },
    {
      id: 'ozone',
      name: 'Озонация салона',
      shortName: 'Озонация',
      description: 'Удаление запахов и антибактериальная обработка кондиционера',
      popular: false,
      rateMultiplier: 1.0,
      timeMultiplier: 1.0,
      mode: 'fixed_package',
      packageBasePrice: 3000,
      packageHours: 1.0
    }
  ],

  zones: [
    { id: 'hood', name: 'Капот', basePrice: 18000, hours: 3.0, riskZone: true, exterior: true },
    { id: 'front_bumper', name: 'Передний бампер', basePrice: 19500, hours: 3.5, riskZone: true, exterior: true },
    { id: 'fenders', name: 'Крылья', basePrice: 17000, hours: 3.0, riskZone: true, exterior: true },
    { id: 'headlights', name: 'Фары', basePrice: 5500, hours: 1.0, riskZone: true, exterior: true },
    { id: 'mirrors', name: 'Зеркала', basePrice: 4500, hours: 1.0, riskZone: true, exterior: true },
    { id: 'doors', name: 'Двери', basePrice: 28000, hours: 4.5, riskZone: false, exterior: true },
    { id: 'roof', name: 'Крыша', basePrice: 15000, hours: 2.5, riskZone: false, exterior: true },
    { id: 'rear_bumper', name: 'Задний бампер', basePrice: 17500, hours: 3.0, riskZone: false, exterior: true },
    { id: 'wheels', name: 'Диски', basePrice: 12000, hours: 2.5, riskZone: false, exterior: true },
    { id: 'interior', name: 'Салон', basePrice: 14500, hours: 6.0, riskZone: false, exterior: false }
  ],

  extraZonePresets: [
    { id: 'windshield', name: 'Лобовое стекло', basePrice: 11500, hours: 2.0, exterior: true },
    { id: 'pillars', name: 'Передние стойки', basePrice: 5500, hours: 1.0, exterior: true },
    { id: 'sills', name: 'Пороги', basePrice: 8500, hours: 1.5, exterior: true },
    { id: 'door_cups', name: 'Зоны под ручками', basePrice: 3000, hours: 0.5, exterior: true },
    { id: 'taillights', name: 'Задние фонари', basePrice: 4500, hours: 1.0, exterior: true },
    { id: 'trunk_lip', name: 'Погрузка багажника', basePrice: 4000, hours: 0.8, exterior: true },
    { id: 'gloss_pillars', name: 'Глянцевые стойки дверей', basePrice: 5000, hours: 1.0, exterior: true }
  ],

  presets: [
    {
      id: 'risk',
      name: 'Зоны риска',
      zones: ['hood', 'front_bumper', 'fenders', 'headlights', 'mirrors']
    },
    {
      id: 'full_body',
      name: 'Весь кузов',
      zones: ['hood', 'front_bumper', 'fenders', 'headlights', 'mirrors', 'doors', 'roof', 'rear_bumper', 'wheels']
    },
    {
      id: 'clear',
      name: 'Очистить',
      zones: []
    }
  ],

  bookingStatuses: [
    { id: 'new', label: 'Новая заявка', hint: 'Мастер проверяет выбранные зоны и готовит окно в графике' },
    { id: 'confirmed', label: 'Подтверждена', hint: 'Бокс забронирован за вашим автомобилем, ждём вас ко времени' },
    { id: 'in_box', label: 'Авто в боксе', hint: 'Машина принята по чек-листу, выполняем подготовку и основные работы' },
    { id: 'ready', label: 'Готово к выдаче', hint: 'Контроль света пройден, автомобиль ждёт вас в зоне выдачи' }
  ],

  demoBookings: [
    {
      id: 'GR-1042',
      createdAt: 'Сегодня, 10:15',
      clientPhone: '+7 (912) 640-18-52',
      carModel: 'BMW X5 G05',
      carClassId: 'crossover',
      carClassName: 'Кроссовер',
      serviceNames: ['Бронеплёнка PPF'],
      zoneNames: ['Капот', 'Передний бампер', 'Крылья', 'Фары', 'Зеркала'],
      discountApplied: true,
      discountPercent: 10,
      totalPrice: 66800,
      durationText: '13 ч (1–2 дня)',
      preferredDate: '2026-12-18',
      comment: 'Два мелких скола на кромке капота, подкрасить перед плёнкой',
      status: 'in_box',
      photoDataUrl: 'data:image/svg+xml;utf8,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="110" viewBox="0 0 160 110">' +
        '<defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1d3557"/><stop offset="100%" stop-color="#0f1722"/></linearGradient></defs>' +
        '<rect width="160" height="110" rx="10" fill="url(#g1)"/>' +
        '<path d="M14 78 Q80 34 146 68" stroke="#8fb6e8" stroke-width="3" fill="none" opacity="0.65"/>' +
        '<circle cx="78" cy="56" r="14" stroke="#f5a524" stroke-width="2" fill="none"/>' +
        '<circle cx="78" cy="56" r="2.8" fill="#ffffff"/>' +
        '<text x="12" y="98" fill="#d8e2ef" font-family="sans-serif" font-size="11">Кромка капота · скол</text>' +
        '</svg>'
      )
    },
    {
      id: 'GR-1041',
      createdAt: 'Вчера, 18:40',
      clientPhone: '+7 (922) 118-73-04',
      carModel: 'Porsche Taycan 4S',
      carClassId: 'sedan',
      carClassName: 'Седан',
      serviceNames: ['Полировка + керамика', 'Химчистка салона'],
      zoneNames: ['Капот', 'Передний бампер', 'Крылья', 'Двери', 'Крыша', 'Задний бампер', 'Диски', 'Салон'],
      discountApplied: false,
      discountPercent: 0,
      totalPrice: 73400,
      durationText: '20 ч (2 дня)',
      preferredDate: '2026-12-19',
      comment: 'Светлая кожа салона, убрать следы джинсов на водительском кресле',
      status: 'confirmed',
      photoDataUrl: 'data:image/svg+xml;utf8,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="110" viewBox="0 0 160 110">' +
        '<defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2c3440"/><stop offset="100%" stop-color="#14181f"/></linearGradient></defs>' +
        '<rect width="160" height="110" rx="10" fill="url(#g2)"/>' +
        '<circle cx="82" cy="48" r="22" stroke="#ffffff" stroke-opacity="0.28" stroke-width="1.5" fill="none"/>' +
        '<circle cx="82" cy="48" r="13" stroke="#f5a524" stroke-opacity="0.7" stroke-width="1.5" fill="none"/>' +
        '<line x1="60" y1="48" x2="104" y2="48" stroke="#ffffff" stroke-opacity="0.5" stroke-width="2"/>' +
        '<text x="12" y="98" fill="#d8e2ef" font-family="sans-serif" font-size="11">Лак под лампой · риски</text>' +
        '</svg>'
      )
    }
  ]
};
