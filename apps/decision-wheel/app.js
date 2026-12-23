(() => {
  'use strict';

  const TWO_PI = Math.PI * 2;
  const POINTER_ANGLE = -Math.PI / 2;
  const STORAGE_KEY = 'dw_state_v1';
  const THEME_KEY = 'dw_theme';
  const MUTED_KEY = 'dw_muted';
  const MAX_HISTORY = 100;
  const MIN_WEIGHT = 0.1;
  const MAX_WEIGHT = 10;
  const WEIGHT_STEP = 0.1;
  const MAX_COOLDOWN_DAYS = 365;
  const WEEKDAYS_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  // 高辨识度配色表（兼具温暖亮色与暗夜霓虹观感）
  const PALETTE = [
    '#FF6B4A', // 珊瑚橙
    '#FBBF24', // 阳光琥珀
    '#10B981', // 翡翠薄荷
    '#3B82F6', // 明朗晴蓝
    '#8B5CF6', // 薰衣草紫
    '#EC4899', // 莓果粉
    '#06B6D4', // 清爽青蓝
    '#F97316', // 活力橘
    '#84CC16', // 开心果绿
    '#6366F1'  // 靛青蓝
  ];

  // 内置 4 套场景模板
  const BUILTIN_TEMPLATES = [
    {
      id: 'food',
      emoji: '🍜',
      name: '今天吃什么',
      builtin: true,
      items: ['火锅', '烧烤', '麻辣烫', '日料', '汉堡披萨', '轻食', '粉面', '家常炒菜']
    },
    {
      id: 'drink',
      emoji: '🧋',
      name: '喝点什么',
      builtin: true,
      items: ['奶茶', '拿铁/美式', '鲜果茶', '柠檬水', '气泡水', '老实喝白水']
    },
    {
      id: 'leisure',
      emoji: '🎮',
      name: '闲着干嘛',
      builtin: true,
      items: ['看电影', '打游戏', '出门散步', '补觉', '运动', '刷剧']
    },
    {
      id: 'custom',
      emoji: '🎲',
      name: '自定义空白盘',
      builtin: true,
      items: ['选项 1', '选项 2']
    }
  ];

  const CUSTOM_EMOJIS = ['✨', '🎯', '🎪', '🌟', '🧩', '🎁', '🍀', '🔥'];

  // 工具函数
  function makeId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function normalizeWeight(raw, fallback = 1) {
    if (raw === null || raw === undefined || raw === '') return fallback;
    const num = Number(raw);
    if (!Number.isFinite(num)) return fallback;
    if (num <= 0) return MIN_WEIGHT;
    return clamp(Math.round(num * 10) / 10, MIN_WEIGHT, MAX_WEIGHT);
  }

  function formatWeight(weight) {
    const w = normalizeWeight(weight);
    return Number.isInteger(w) ? String(w) : w.toFixed(1);
  }

  function formatSharePercent(share) {
    const pct = share * 100;
    if (pct > 0 && pct < 0.1) return '<0.1%';
    return `${pct.toFixed(1).replace(/\.0$/, '')}%`;
  }

  function parseWeightDraft(rawStr) {
    const cleaned = String(rawStr || '')
      .trim()
      .replace(/[。，,]/g, '.')
      .replace(/^[×xX*]\s*/, '');
    if (!cleaned || cleaned === '.' || !/^\d*(?:\.\d*)?$/.test(cleaned)) {
      return null;
    }
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  function normalizeAngleDelta(delta) {
    let d = delta;
    while (d > Math.PI) d -= TWO_PI;
    while (d < -Math.PI) d += TWO_PI;
    return d;
  }

  function cloneBuiltinWheel(tpl) {
    return {
      id: tpl.id,
      emoji: tpl.emoji,
      name: tpl.name,
      builtin: true,
      mealMode: tpl.id === 'food',
      lastCooldownDays: tpl.id === 'food' ? 3 : 0,
      items: tpl.items.map((label) => ({
        id: makeId('opt'),
        label,
        weight: 1,
        excluded: false,
        cooldownUntil: null
      }))
    };
  }

  function isMealWheel(wheel) {
    return Boolean(wheel && wheel.mealMode);
  }

  function canToggleMealMode(wheel) {
    return Boolean(wheel && (!wheel.builtin || wheel.id === 'custom'));
  }

  function getBuiltinTemplate(id) {
    return BUILTIN_TEMPLATES.find((t) => t.id === id) || null;
  }

  // 本地日历日期工具（避免 UTC 时区偏差）
  function getTodayKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseDateKey(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const [y, m, d] = key.split('-').map(Number);
    const probe = new Date(y, m - 1, d);
    if (
      probe.getFullYear() !== y ||
      probe.getMonth() !== m - 1 ||
      probe.getDate() !== d
    ) {
      return null;
    }
    return { y, m, d };
  }

  function addDaysToDateKey(dateKey, days) {
    const parsed = parseDateKey(dateKey);
    if (!parsed) return dateKey;
    const dt = new Date(parsed.y, parsed.m - 1, parsed.d + Math.round(days));
    return getTodayKey(dt);
  }

  function diffDays(fromKey, toKey) {
    const a = parseDateKey(fromKey);
    const b = parseDateKey(toKey);
    if (!a || !b) return 0;
    const utcA = Date.UTC(a.y, a.m - 1, a.d);
    const utcB = Date.UTC(b.y, b.m - 1, b.d);
    return Math.round((utcB - utcA) / 86400000);
  }

  function formatTodayCN(date = new Date()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS_CN[date.getDay()]}`;
  }

  function formatDateKeyCN(dateKey, refTodayKey = getTodayKey()) {
    const target = parseDateKey(dateKey);
    if (!target) return dateKey;
    const ref = parseDateKey(refTodayKey);
    if (ref && target.y !== ref.y) {
      return `${target.y}年${target.m}月${target.d}日`;
    }
    return `${target.m}月${target.d}日`;
  }

  function isItemOnCooldown(item, todayKey) {
    return Boolean(item && item.cooldownUntil && parseDateKey(item.cooldownUntil) && todayKey < item.cooldownUntil);
  }

  function getCooldownRemainingDays(item, todayKey) {
    if (!isItemOnCooldown(item, todayKey)) return 0;
    return Math.max(0, diffDays(todayKey, item.cooldownUntil));
  }

  // 餐次与饮食记录表纯辅助函数
  function getDefaultMealByHour(hour = new Date().getHours()) {
    return hour < 15 ? 'lunch' : 'dinner';
  }

  function sanitizeMealEntry(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.label !== 'string' || !raw.label.trim()) {
      return null;
    }
    return {
      label: raw.label.trim().slice(0, 32),
      color: typeof raw.color === 'string' && raw.color ? raw.color : PALETTE[0],
      timestamp: Number(raw.timestamp) || Date.now()
    };
  }

  function sanitizeMealLog(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const dateKey of Object.keys(raw)) {
      if (!parseDateKey(dateKey)) continue;
      const day = raw[dateKey];
      if (!day || typeof day !== 'object') continue;
      const lunch = sanitizeMealEntry(day.lunch);
      const dinner = sanitizeMealEntry(day.dinner);
      if (lunch || dinner) {
        out[dateKey] = { lunch, dinner };
      }
    }
    return out;
  }

  function recordMealEntry(mealLog, dateKey, mealType, entry) {
    if (!parseDateKey(dateKey) || (mealType !== 'lunch' && mealType !== 'dinner')) return mealLog;
    const clean = sanitizeMealEntry(entry);
    if (!clean) return mealLog;
    if (!mealLog[dateKey]) {
      mealLog[dateKey] = { lunch: null, dinner: null };
    }
    mealLog[dateKey][mealType] = clean;
    return mealLog;
  }

  function clearMealEntry(mealLog, dateKey, mealType) {
    if (!mealLog[dateKey]) return mealLog;
    if (mealType === 'lunch' || mealType === 'dinner') {
      mealLog[dateKey][mealType] = null;
    }
    if (!mealLog[dateKey].lunch && !mealLog[dateKey].dinner) {
      delete mealLog[dateKey];
    }
    return mealLog;
  }

  function formatMealDateLabel(dateKey, todayKey = currentTodayKey) {
    const parsed = parseDateKey(dateKey);
    if (!parsed) return { dateText: dateKey, weekdayText: '', isToday: false };
    const dt = new Date(parsed.y, parsed.m - 1, parsed.d);
    const ref = parseDateKey(todayKey);
    const isToday = dateKey === todayKey;
    const dateText = ref && parsed.y !== ref.y
      ? `${parsed.y}/${parsed.m}/${parsed.d}`
      : `${parsed.m}月${parsed.d}日`;
    return { dateText, weekdayText: WEEKDAYS_CN[dt.getDay()], isToday };
  }

  // 根据权重计算扇区并防相邻/首尾同色
  function buildSectors(items, todayKey = currentTodayKey) {
    const active = items.filter((it) => !it.excluded && !isItemOnCooldown(it, todayKey) && it.label.trim() !== '');
    if (active.length === 0) return [];

    const totalWeight = active.reduce((sum, it) => sum + normalizeWeight(it.weight), 0);
    const colorIndices = [];
    for (let i = 0; i < active.length; i++) {
      let c = i % PALETTE.length;
      if (i > 0 && c === colorIndices[i - 1]) {
        c = (c + 1) % PALETTE.length;
      }
      colorIndices.push(c);
    }
    if (active.length > 1 && colorIndices[active.length - 1] === colorIndices[0]) {
      let c = (colorIndices[active.length - 1] + 1) % PALETTE.length;
      if (active.length > 2 && c === colorIndices[active.length - 2]) {
        c = (c + 1) % PALETTE.length;
      }
      colorIndices[active.length - 1] = c;
    }

    const sectors = [];
    let cursor = 0;
    for (let i = 0; i < active.length; i++) {
      const item = active[i];
      const w = normalizeWeight(item.weight);
      const share = w / totalWeight;
      const span = share * TWO_PI;
      const start = cursor;
      const end = i === active.length - 1 ? TWO_PI : cursor + span;
      sectors.push({
        item,
        start,
        end,
        mid: (start + end) * 0.5,
        span: end - start,
        color: PALETTE[colorIndices[i]],
        weight: w,
        share
      });
      cursor = end;
    }
    return sectors;
  }

  // 指针所指扇区（与绘制坐标 100% 一致）
  function getSectorIndexAtPointer(rotation, sectors) {
    if (sectors.length === 0) return -1;
    const local = (((POINTER_ANGLE - rotation) % TWO_PI) + TWO_PI) % TWO_PI;
    for (let i = 0; i < sectors.length; i++) {
      if (local >= sectors[i].start && local < sectors[i].end) {
        return i;
      }
    }
    return sectors.length - 1;
  }

  // 格式化相对时间
  function formatTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) return hm;
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${hm}`;
  }

  // 应用状态
  function createDefaultState() {
    return {
      wheels: BUILTIN_TEMPLATES.map(cloneBuiltinWheel),
      activeWheelId: 'food',
      history: [],
      mealLog: {}
    };
  }

  function sanitizeWheel(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' && raw.id ? raw.id : makeId('wheel');
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 24) : '未命名转盘';
    const emoji = typeof raw.emoji === 'string' && raw.emoji ? raw.emoji : '🎲';
    const builtin = Boolean(raw.builtin && getBuiltinTemplate(id));
    let mealMode = false;
    if (id === 'food') {
      mealMode = true;
    } else if (id === 'drink' || id === 'leisure') {
      mealMode = false;
    } else {
      mealMode = Boolean(raw.mealMode);
    }
    const defaultCooldown = id === 'food' ? 3 : 0;
    const rawCd = Number(raw.lastCooldownDays);
    const lastCooldownDays = Number.isFinite(rawCd)
      ? clamp(Math.round(rawCd), 0, MAX_COOLDOWN_DAYS)
      : defaultCooldown;
    const todayKey = getTodayKey();
    const items = Array.isArray(raw.items)
      ? raw.items
          .filter((it) => it && typeof it.label === 'string' && it.label.trim() !== '')
          .map((it) => {
            const rawUntil = typeof it.cooldownUntil === 'string' && parseDateKey(it.cooldownUntil)
              ? it.cooldownUntil
              : null;
            const cooldownUntil = rawUntil && todayKey < rawUntil ? rawUntil : null;
            return {
              id: typeof it.id === 'string' && it.id ? it.id : makeId('opt'),
              label: it.label.trim().slice(0, 32),
              weight: normalizeWeight(it.weight, 1),
              excluded: false, // 临时屏蔽不跨刷新持久化丢弃选项
              cooldownUntil
            };
          })
      : [];
    return { id, emoji, name, builtin, mealMode, lastCooldownDays, items };
  }

  function sanitizeParsedState(parsed) {
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.wheels)) {
      return null;
    }
    const wheels = parsed.wheels.map(sanitizeWheel).filter(Boolean);
    // 确保内置模板都在
    for (const tpl of BUILTIN_TEMPLATES) {
      if (!wheels.some((w) => w.id === tpl.id)) {
        wheels.push(cloneBuiltinWheel(tpl));
      }
    }
    if (wheels.length === 0) return null;

    const activeWheelId = wheels.some((w) => w.id === parsed.activeWheelId)
      ? parsed.activeWheelId
      : wheels[0].id;

    const history = Array.isArray(parsed.history)
      ? parsed.history
          .filter((h) => h && typeof h.label === 'string')
          .slice(0, MAX_HISTORY)
          .map((h) => ({
            id: typeof h.id === 'string' ? h.id : makeId('his'),
            label: h.label,
            color: typeof h.color === 'string' ? h.color : PALETTE[0],
            wheelName: typeof h.wheelName === 'string' ? h.wheelName : '决策大转盘',
            timestamp: Number(h.timestamp) || Date.now(),
            cooldownDays: Number.isFinite(Number(h.cooldownDays)) && Number(h.cooldownDays) > 0
              ? clamp(Math.round(Number(h.cooldownDays)), 1, MAX_COOLDOWN_DAYS)
              : 0,
            mealType: h.mealType === 'lunch' || h.mealType === 'dinner' ? h.mealType : null
          }))
      : [];

    const mealLog = sanitizeMealLog(parsed.mealLog);
    return { wheels, activeWheelId, history, mealLog };
  }

  function parseAndSanitizeBackup(rawText) {
    let parsed;
    try {
      parsed = JSON.parse(String(rawText || '').trim());
    } catch {
      throw new Error('备份内容不是有效的 JSON 格式');
    }
    const isWrapped = parsed && typeof parsed === 'object' && parsed.state && typeof parsed.state === 'object';
    const rawState = isWrapped ? parsed.state : parsed;
    const cleanState = sanitizeParsedState(rawState);
    if (!cleanState) {
      throw new Error('备份里未找到有效的转盘数据');
    }
    const nextTheme = isWrapped && (parsed.theme === 'dark' || parsed.theme === 'light') ? parsed.theme : null;
    const nextMuted = isWrapped && typeof parsed.isMuted === 'boolean' ? parsed.isMuted : null;
    return { state: cleanState, theme: nextTheme, isMuted: nextMuted };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      return sanitizeParsedState(parsed) || createDefaultState();
    } catch {
      return createDefaultState();
    }
  }

  function saveState() {
    try {
      const payload = {
        wheels: state.wheels.map((w) => ({
          id: w.id,
          emoji: w.emoji,
          name: w.name,
          builtin: w.builtin,
          mealMode: Boolean(w.mealMode),
          lastCooldownDays: clamp(Math.round(Number(w.lastCooldownDays) || 0), 0, MAX_COOLDOWN_DAYS),
          items: w.items.map((it) => ({
            id: it.id,
            label: it.label,
            weight: normalizeWeight(it.weight, 1),
            cooldownUntil: it.cooldownUntil || null
          }))
        })),
        activeWheelId: state.activeWheelId,
        history: state.history.slice(0, MAX_HISTORY),
        mealLog: state.mealLog
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // 忽略无痕模式或配额异常
    }
  }

  // 全局状态
  let currentTodayKey = getTodayKey();
  const state = loadState();
  let theme = (() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  })();
  let isMuted = (() => {
    try {
      return localStorage.getItem(MUTED_KEY) === 'true';
    } catch {
      return false;
    }
  })();

  // 物理转盘运行状态
  let wheelRotation = 0; // rad
  let angularVelocity = 0; // rad/s
  let mode = 'idle'; // 'idle' | 'accel' | 'coast' | 'drag' | 'settle'
  let accelTimer = 0;
  let accelDuration = 0.22;
  let accelStartVel = 0;
  let accelTargetVel = 0;
  let spinShouldReveal = false;
  let lastSectorIdx = -1;
  let lastFrameTime = 0;
  let bulbPhase = 0;

  // 顶部弹性指针状态
  let pointerAngle = 0; // rad
  let pointerVel = 0; // rad/s

  // 指针拖拽与甩动采样
  let dragPointerId = null;
  let dragLastAngle = 0;
  let dragSamples = []; // { dt, dAngle, time }

  // 当前中奖上下文与餐次选择
  let lastWin = null; // { itemId, label, color, share, wheelId, wheelName, historyId }
  let selectedCooldownDays = 0;
  let pendingMeal = null; // 'lunch' | 'dinner' | 'none' | null
  let selectedModalMeal = 'lunch'; // 'lunch' | 'dinner' | 'none'
  let clearMealsConfirmTimer = null;

  // DOM 引用
  const els = {
    root: document.documentElement,
    headerBadge: document.getElementById('header-wheel-badge'),
    todayDateBadge: document.getElementById('today-date-badge'),
    btnSound: document.getElementById('btn-sound'),
    btnTheme: document.getElementById('btn-theme'),
    themeLabel: document.getElementById('theme-label'),
    wheelStatus: document.getElementById('wheel-status'),
    excludedBar: document.getElementById('excluded-bar'),
    excludedText: document.getElementById('excluded-text'),
    btnRestoreExcluded: document.getElementById('btn-restore-excluded'),
    cooldownBar: document.getElementById('cooldown-bar'),
    cooldownText: document.getElementById('cooldown-text'),
    btnViewCooldown: document.getElementById('btn-view-cooldown'),
    btnClearAllCooldown: document.getElementById('btn-clear-all-cooldown'),
    wheelWrapper: document.getElementById('wheel-wrapper'),
    wheelCanvas: document.getElementById('wheel-canvas'),
    btnCenterSpin: document.getElementById('btn-center-spin'),
    centerSpinText: document.querySelector('.center-btn-text'),
    btnSpin: document.getElementById('btn-spin'),
    btnSpinText: document.getElementById('btn-spin-text'),
    segmentedTabs: document.getElementById('segmented-tabs'),
    tabBtns: {
      templates: document.getElementById('tab-btn-templates'),
      options: document.getElementById('tab-btn-options'),
      meals: document.getElementById('tab-btn-meals'),
      history: document.getElementById('tab-btn-history')
    },
    tabPanes: {
      templates: document.getElementById('tab-templates'),
      options: document.getElementById('tab-options'),
      meals: document.getElementById('tab-meals'),
      history: document.getElementById('tab-history')
    },
    mealCount: document.getElementById('meal-count'),
    mealSummary: document.getElementById('meal-summary'),
    btnClearMeals: document.getElementById('btn-clear-meals'),
    mealTableWrap: document.getElementById('meal-table-wrap'),
    mealTableBody: document.getElementById('meal-table-body'),
    mealEmpty: document.getElementById('meal-empty'),
    historyCount: document.getElementById('history-count'),
    templateGrid: document.getElementById('template-grid'),
    btnNewWheel: document.getElementById('btn-new-wheel'),
    btnRestoreTemplateGrid: document.getElementById('btn-restore-template-from-grid'),
    btnOpenBackup: document.getElementById('btn-open-backup'),
    backupModal: document.getElementById('backup-modal'),
    btnCloseBackupX: document.getElementById('btn-close-backup-x'),
    btnExportFile: document.getElementById('btn-export-file'),
    btnCopyBackup: document.getElementById('btn-copy-backup'),
    inputImportFile: document.getElementById('input-import-file'),
    btnImportFile: document.getElementById('btn-import-file'),
    textareaImportBackup: document.getElementById('textarea-import-backup'),
    btnImportText: document.getElementById('btn-import-text'),
    metaWheelEmoji: document.getElementById('meta-wheel-emoji'),
    inputWheelName: document.getElementById('input-wheel-name'),
    btnResetDefaultWheel: document.getElementById('btn-reset-default-wheel'),
    btnDeleteWheel: document.getElementById('btn-delete-wheel'),
    mealModeSetting: document.getElementById('meal-mode-setting'),
    toggleMealMode: document.getElementById('toggle-meal-mode'),
    formAddOption: document.getElementById('form-add-option'),
    inputNewOption: document.getElementById('input-new-option'),
    btnModeList: document.getElementById('btn-mode-list'),
    btnModeBatch: document.getElementById('btn-mode-batch'),
    listEditor: document.getElementById('list-editor'),
    batchEditor: document.getElementById('batch-editor'),
    optionList: document.getElementById('option-list'),
    btnShuffle: document.getElementById('btn-shuffle-options'),
    btnResetWeights: document.getElementById('btn-reset-weights'),
    btnClearOptions: document.getElementById('btn-clear-options'),
    textareaBatch: document.getElementById('textarea-batch'),
    btnApplyBatch: document.getElementById('btn-apply-batch'),
    btnCancelBatch: document.getElementById('btn-cancel-batch'),
    btnClearHistory: document.getElementById('btn-clear-history'),
    historyList: document.getElementById('history-list'),
    historyEmpty: document.getElementById('history-empty'),
    confettiCanvas: document.getElementById('confetti-canvas'),
    mealModal: document.getElementById('meal-modal'),
    mealModalDate: document.getElementById('meal-modal-date'),
    btnChooseLunch: document.getElementById('btn-choose-lunch'),
    btnChooseDinner: document.getElementById('btn-choose-dinner'),
    badgeLunchRec: document.getElementById('badge-lunch-rec'),
    badgeDinnerRec: document.getElementById('badge-dinner-rec'),
    btnChooseSkip: document.getElementById('btn-choose-skip'),
    resultModal: document.getElementById('result-modal'),
    btnCloseResultX: document.getElementById('btn-close-result-x'),
    btnDismissResult: document.getElementById('btn-dismiss-result'),
    resultSwatch: document.getElementById('result-swatch'),
    resultTitle: document.getElementById('result-title'),
    resultMeta: document.getElementById('result-meta'),
    mealConfirmRow: document.getElementById('meal-confirm-row'),
    mealChoicePills: Array.from(document.querySelectorAll('.meal-choice-pill')),
    modalTodayLabel: document.getElementById('modal-today-label'),
    cooldownPickerTitle: document.getElementById('cooldown-picker-title'),
    cooldownPresetBtns: Array.from(document.querySelectorAll('.cooldown-pill')),
    inputCooldownDays: document.getElementById('input-cooldown-days'),
    cooldownCustomWrap: document.querySelector('.cooldown-custom'),
    cooldownPreview: document.getElementById('cooldown-preview'),
    btnAccept: document.getElementById('btn-accept'),
    btnExcludeRespin: document.getElementById('btn-exclude-respin'),
    resultExcludeNote: document.getElementById('result-exclude-note'),
    toast: document.getElementById('toast')
  };

  const wheelCtx = els.wheelCanvas.getContext('2d');
  const confettiCtx = els.confettiCanvas.getContext('2d');

  // 获取当前转盘与扇区缓存
  let cachedSectors = [];
  let cachedWheelSize = 420;
  let cachedDpr = 1;

  function getActiveWheel() {
    let w = state.wheels.find((item) => item.id === state.activeWheelId);
    if (!w) {
      w = state.wheels[0];
      state.activeWheelId = w.id;
    }
    return w;
  }

  function refreshSectors() {
    const wheel = getActiveWheel();
    cachedSectors = buildSectors(wheel.items, currentTodayKey);
    lastSectorIdx = getSectorIndexAtPointer(wheelRotation, cachedSectors);
  }

  function renderTodayDate() {
    const now = new Date();
    const label = formatTodayCN(now);
    els.todayDateBadge.textContent = `📅 ${label}`;
    els.modalTodayLabel.textContent = `今天 ${label}`;
  }

  function checkDateRollover() {
    const nextKey = getTodayKey();
    if (nextKey === currentTodayKey) return;
    const prevKey = currentTodayKey;
    currentTodayKey = nextKey;
    renderTodayDate();

    // 清理已经到期的冷却项并统计本轮刚恢复数量
    let recoveredActive = 0;
    const activeWheel = getActiveWheel();
    for (const w of state.wheels) {
      for (const it of w.items) {
        if (it.cooldownUntil && prevKey < it.cooldownUntil && currentTodayKey >= it.cooldownUntil) {
          if (w.id === activeWheel.id) recoveredActive += 1;
          it.cooldownUntil = null;
        } else if (it.cooldownUntil && currentTodayKey >= it.cooldownUntil) {
          it.cooldownUntil = null;
        }
      }
    }
    saveState();
    refreshSectors();
    renderStatus();
    renderOptions();
    renderMealLog();
    drawWheel();
    if (recoveredActive > 0) {
      showToast(`新的一天到啦，有 ${recoveredActive} 项已结束冷却回归转盘`);
    }
    if (!els.resultModal.hidden) {
      updateCooldownPickerUI();
    }
  }

  // Toast 轻提示
  let toastTimer = null;
  function showToast(msg) {
    if (toastTimer) clearTimeout(toastTimer);
    els.toast.textContent = msg;
    els.toast.hidden = false;
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2200);
  }

  // =========================================================
  // 离线 Web Audio 合成音效
  // =========================================================
  let audioCtx = null;
  let noiseBuffer = null;
  let lastTickTimeMs = 0;

  function ensureAudio() {
    if (isMuted) return null;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      if (!noiseBuffer && audioCtx) {
        const len = Math.floor(audioCtx.sampleRate * 0.04);
        const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
        }
        noiseBuffer = buf;
      }
      return audioCtx;
    } catch {
      return null;
    }
  }

  function playTick(speedRatio = 0.5) {
    if (isMuted) return;
    const nowMs = performance.now();
    if (nowMs - lastTickTimeMs < 28) return;
    lastTickTimeMs = nowMs;

    const ctx = ensureAudio();
    if (!ctx || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    const clampedSpeed = clamp(speedRatio, 0, 1);

    // 清脆木质拨片声：高频正弦瞬态 + 短噪声
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 620 + (1 - clampedSpeed) * 280;
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.exponentialRampToValueAtTime(190, t + 0.032);

    const vol = 0.14 + (1 - clampedSpeed) * 0.08;
    oscGain.gain.setValueAtTime(0.001, t);
    oscGain.gain.linearRampToValueAtTime(vol, t + 0.003);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.038);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.042);

    if (noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1800 + clampedSpeed * 600, t);
      filter.Q.setValueAtTime(3.2, t);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.07, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.025);
      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(t);
    }

    try {
      if (navigator.vibrate) navigator.vibrate(8);
    } catch {
      // 忽略设备不支持
    }
  }

  function playWin() {
    if (isMuted) return;
    const ctx = ensureAudio();
    if (!ctx || ctx.state !== 'running') return;

    // 轻快大九和弦上行琶音 C5 → E5 → G5 → B5 → C6
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    const start = ctx.currentTime + 0.02;

    notes.forEach((freq, idx) => {
      const t = start + idx * 0.075;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === notes.length - 1 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.55);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.6);
    });
  }

  // =========================================================
  // 礼花彩带粒子动画
  // =========================================================
  let confettiParticles = [];
  let confettiRaf = null;
  let confettiLastTime = 0;

  function resizeConfettiCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    els.confettiCanvas.width = Math.round(window.innerWidth * dpr);
    els.confettiCanvas.height = Math.round(window.innerHeight * dpr);
    confettiCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function launchConfetti() {
    resizeConfettiCanvas();
    const w = window.innerWidth;
    const h = window.innerHeight;
    const colors = [...PALETTE, '#FFFFFF', '#FFE066'];

    const addBurst = (originX, originY, baseAngle, spread, count, power) => {
      for (let i = 0; i < count; i++) {
        const angle = baseAngle + (Math.random() - 0.5) * spread;
        const speed = power * (0.45 + Math.random() * 0.72);
        confettiParticles.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: 6 + Math.random() * 7,
          aspect: 0.48 + Math.random() * 0.42,
          color: colors[Math.floor(Math.random() * colors.length)],
          rot: Math.random() * TWO_PI,
          rotSpeed: (Math.random() - 0.5) * 12,
          tilt: Math.random() * TWO_PI,
          tiltSpeed: 4 + Math.random() * 6,
          life: 1,
          decay: 0.24 + Math.random() * 0.16,
          shape: Math.random() > 0.22 ? 'rect' : 'circle'
        });
      }
    };

    // 左右双侧礼炮 + 顶部洒落
    addBurst(w * 0.08, h * 0.68, -Math.PI * 0.34, 0.75, 42, 720);
    addBurst(w * 0.92, h * 0.68, -Math.PI * 0.66, 0.75, 42, 720);
    addBurst(w * 0.5, -10, Math.PI * 0.5, 1.5, 28, 280);

    if (!confettiRaf) {
      confettiLastTime = performance.now();
      confettiRaf = requestAnimationFrame(stepConfetti);
    }
  }

  function stepConfetti(now) {
    const dt = Math.min((now - confettiLastTime) / 1000, 0.04);
    confettiLastTime = now;

    const w = window.innerWidth;
    const h = window.innerHeight;
    confettiCtx.clearRect(0, 0, w, h);

    const alive = [];
    for (const p of confettiParticles) {
      p.vx *= Math.pow(0.28, dt);
      p.vy += 680 * dt;
      p.vy *= Math.pow(0.55, dt);
      p.x += p.vx * dt + Math.sin(p.tilt) * 28 * dt;
      p.y += p.vy * dt;
      p.rot += p.rotSpeed * dt;
      p.tilt += p.tiltSpeed * dt;
      p.life -= p.decay * dt;

      if (p.life > 0 && p.y < h + 40) {
        confettiCtx.save();
        confettiCtx.globalAlpha = clamp(p.life * 1.4, 0, 1);
        confettiCtx.translate(p.x, p.y);
        confettiCtx.rotate(p.rot);
        confettiCtx.scale(Math.cos(p.tilt), 1);
        confettiCtx.fillStyle = p.color;
        if (p.shape === 'circle') {
          confettiCtx.beginPath();
          confettiCtx.arc(0, 0, p.size * 0.45, 0, TWO_PI);
          confettiCtx.fill();
        } else {
          confettiCtx.fillRect(-p.size * 0.5, -p.size * p.aspect * 0.5, p.size, p.size * p.aspect);
        }
        confettiCtx.restore();
        alive.push(p);
      }
    }

    confettiParticles = alive;
    if (confettiParticles.length > 0) {
      confettiRaf = requestAnimationFrame(stepConfetti);
    } else {
      confettiCtx.clearRect(0, 0, w, h);
      confettiRaf = null;
    }
  }

  // =========================================================
  // 高分屏转盘绘制
  // =========================================================
  function resizeWheelCanvas() {
    const rect = els.wheelWrapper.getBoundingClientRect();
    const size = Math.max(220, Math.round(Math.min(rect.width, rect.height || rect.width)));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (size !== cachedWheelSize || dpr !== cachedDpr || els.wheelCanvas.width === 0) {
      cachedWheelSize = size;
      cachedDpr = dpr;
      els.wheelCanvas.width = Math.round(size * dpr);
      els.wheelCanvas.height = Math.round(size * dpr);
      wheelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawWheel();
    }
  }

  function truncateText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let out = text;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out + '…';
  }

  function drawWheel() {
    const ctx = wheelCtx;
    const size = cachedWheelSize;
    const cx = size / 2;
    const cy = size / 2;
    const outerRimR = size * 0.448;
    const innerRimR = size * 0.412;
    const isDark = theme === 'dark';

    ctx.clearRect(0, 0, size, size);

    // 1. 外圈立体珐琅/金属边框
    ctx.save();
    const rimGrad = ctx.createLinearGradient(cx - outerRimR, cy - outerRimR, cx + outerRimR, cy + outerRimR);
    if (isDark) {
      rimGrad.addColorStop(0, '#38436A');
      rimGrad.addColorStop(0.5, '#1F2640');
      rimGrad.addColorStop(1, '#4C5A8A');
    } else {
      rimGrad.addColorStop(0, '#FFFDF9');
      rimGrad.addColorStop(0.5, '#F0E5D6');
      rimGrad.addColorStop(1, '#DFD0BD');
    }
    ctx.beginPath();
    ctx.arc(cx, cy, outerRimR, 0, TWO_PI);
    ctx.fillStyle = rimGrad;
    ctx.fill();
    ctx.lineWidth = isDark ? 1.5 : 1.2;
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.18)' : 'rgba(130, 96, 66, 0.18)';
    ctx.stroke();

    // 2. 转盘内部扇区
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(wheelRotation);

    const sectors = cachedSectors;
    if (sectors.length === 0) {
      ctx.beginPath();
      ctx.arc(0, 0, innerRimR, 0, TWO_PI);
      ctx.fillStyle = isDark ? '#212842' : '#EFE8DE';
      ctx.fill();
      ctx.rotate(-wheelRotation);
      ctx.fillStyle = isDark ? '#A8B3CF' : '#6A7284';
      ctx.font = `700 ${Math.round(size * 0.044)}px -apple-system, "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('请先添加至少 2 个选项', 0, size * 0.21);
    } else {
      const hasCustomWeights = sectors.some((s) => s.weight !== sectors[0].weight);

      for (let i = 0; i < sectors.length; i++) {
        const s = sectors[i];
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, innerRimR, s.start, s.end);
        ctx.closePath();
        ctx.fillStyle = s.color;
        ctx.fill();

        // 柔和径向高光渐变
        const segGrad = ctx.createRadialGradient(0, 0, innerRimR * 0.18, 0, 0, innerRimR);
        segGrad.addColorStop(0, 'rgba(255,255,255,0.22)');
        segGrad.addColorStop(0.65, 'rgba(255,255,255,0.03)');
        segGrad.addColorStop(1, 'rgba(0,0,0,0.12)');
        ctx.fillStyle = segGrad;
        ctx.fill();

        // 分隔线
        ctx.lineWidth = Math.max(1.5, size * 0.005);
        ctx.strokeStyle = isDark ? 'rgba(13, 16, 27, 0.58)' : 'rgba(255, 255, 255, 0.85)';
        ctx.stroke();
      }

      // 扇区文字
      const textInnerR = innerRimR * 0.36;
      const textOuterR = innerRimR * 0.9;
      const maxTextW = textOuterR - textInnerR;

      for (let i = 0; i < sectors.length; i++) {
        const s = sectors[i];
        if (s.span < 0.14) continue; // 过窄扇区避免文字堆叠

        ctx.save();
        ctx.rotate(s.mid);
        const arcRoom = Math.max(12, s.span * (innerRimR * 0.72));
        const baseFont = clamp(Math.min(size * 0.044, arcRoom * 0.52), 11, 22);
        ctx.font = `800 ${baseFont.toFixed(1)}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';

        const weightTag = `×${formatWeight(s.weight)}`;
        const showWeightBadge = hasCustomWeights && s.weight !== 1 && s.span > 0.28;
        let badgeGap = 0;
        if (showWeightBadge) {
          ctx.font = `700 ${Math.max(10, baseFont * 0.66).toFixed(1)}px -apple-system, sans-serif`;
          badgeGap = ctx.measureText(weightTag).width + 6;
          ctx.font = `800 ${baseFont.toFixed(1)}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
        }
        const label = truncateText(ctx, s.item.label, Math.max(20, maxTextW - badgeGap));

        ctx.fillStyle = '#FFFFFF';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.36)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 1;

        if (showWeightBadge) {
          ctx.fillText(label, textOuterR - badgeGap, 0);
          ctx.shadowBlur = 0;
          ctx.font = `700 ${Math.max(10, baseFont * 0.66).toFixed(1)}px -apple-system, sans-serif`;
          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.fillText(weightTag, textOuterR, 0.5);
        } else {
          ctx.fillText(label, textOuterR, 0);
        }
        ctx.restore();
      }

      // 分隔钉（铆钉）
      for (let i = 0; i < sectors.length; i++) {
        const angle = sectors[i].start;
        const px = Math.cos(angle) * innerRimR;
        const py = Math.sin(angle) * innerRimR;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(2.6, size * 0.009), 0, TWO_PI);
        ctx.fillStyle = isDark ? '#F2F5FF' : '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(0,0,0,0.22)';
        ctx.stroke();
      }
    }
    ctx.restore();

    // 3. 边框 24 颗跑马彩灯
    const bulbCount = 24;
    const bulbRingR = (outerRimR + innerRimR) * 0.5;
    const activeSpin = mode === 'accel' || mode === 'coast' || mode === 'drag';
    for (let i = 0; i < bulbCount; i++) {
      const a = (i / bulbCount) * TWO_PI - Math.PI / 2;
      const bx = cx + Math.cos(a) * bulbRingR;
      const by = cy + Math.sin(a) * bulbRingR;
      const isLit = activeSpin
        ? (Math.floor(bulbPhase * 10) + i) % 2 === 0
        : (Math.floor(bulbPhase * 1.4) + i) % 3 === 0;

      ctx.beginPath();
      ctx.arc(bx, by, Math.max(2.6, size * 0.0085), 0, TWO_PI);
      if (isLit) {
        ctx.fillStyle = isDark ? '#FFE066' : '#FFAE42';
        ctx.shadowColor = isDark ? '#FFE066' : '#FF944D';
        ctx.shadowBlur = isDark ? 10 : 6;
      } else {
        ctx.fillStyle = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(180,145,110,0.34)';
        ctx.shadowBlur = 0;
      }
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // 4. 顶部弹性指针
    ctx.save();
    const pivotX = cx;
    const pivotY = cy - outerRimR + size * 0.008;
    const pLen = size * 0.095;
    const pHalfW = size * 0.036;

    ctx.translate(pivotX, pivotY);
    ctx.rotate(pointerAngle);

    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;

    ctx.beginPath();
    ctx.moveTo(-pHalfW, -size * 0.018);
    ctx.quadraticCurveTo(0, -size * 0.042, pHalfW, -size * 0.018);
    ctx.lineTo(0, pLen);
    ctx.closePath();

    const ptrGrad = ctx.createLinearGradient(0, -size * 0.03, 0, pLen);
    ptrGrad.addColorStop(0, isDark ? '#FF5E7E' : '#FF5A3D');
    ptrGrad.addColorStop(1, isDark ? '#FFB347' : '#FF8E53');
    ctx.fillStyle = ptrGrad;
    ctx.fill();

    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();

    // 指针转轴圆钉
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(0, -size * 0.006, size * 0.016, 0, TWO_PI);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = isDark ? '#181E33' : '#FF6B4A';
    ctx.stroke();

    ctx.restore();
    ctx.restore();
  }

  // =========================================================
  // 主物理循环（惯性旋转 + 阻尼弹簧指针 + 灯珠动画）
  // =========================================================
  function triggerPegBounce(vel) {
    const dir = vel >= 0 ? -1 : 1;
    const strength = clamp(Math.abs(vel) / 14, 0.28, 1.0);
    pointerVel += dir * (9.5 + strength * 9.5);
    const speedRatio = clamp(Math.abs(vel) / 22, 0, 1);
    playTick(speedRatio);
  }

  function finishSpin() {
    mode = 'idle';
    angularVelocity = 0;
    updateSpinButtons();

    if (!spinShouldReveal || cachedSectors.length === 0) {
      spinShouldReveal = false;
      return;
    }
    spinShouldReveal = false;

    const idx = getSectorIndexAtPointer(wheelRotation, cachedSectors);
    const winner = cachedSectors[idx];
    if (!winner) return;

    const wheel = getActiveWheel();
    const historyId = makeId('his');
    lastWin = {
      itemId: winner.item.id,
      label: winner.item.label,
      color: winner.color,
      share: winner.share,
      wheelId: wheel.id,
      wheelName: wheel.name,
      historyId
    };

    // 记录历史
    state.history.unshift({
      id: historyId,
      label: winner.item.label,
      color: winner.color,
      wheelName: wheel.name,
      timestamp: Date.now(),
      cooldownDays: 0,
      mealType: null
    });
    if (state.history.length > MAX_HISTORY) {
      state.history.length = MAX_HISTORY;
    }
    saveState();
    renderHistory();

    playWin();
    launchConfetti();
    openResultModal(lastWin);
  }

  function physicsStep(now) {
    const dt = lastFrameTime ? Math.min((now - lastFrameTime) / 1000, 0.04) : 1 / 60;
    lastFrameTime = now;

    // 边框灯珠相位
    const bulbSpeed = mode === 'accel' || mode === 'coast' ? 1.8 : mode === 'drag' ? 1.2 : 0.45;
    bulbPhase += dt * bulbSpeed;

    // 1. 更新转盘角度与速度
    if (mode === 'accel') {
      accelTimer += dt;
      const t = clamp(accelTimer / accelDuration, 0, 1);
      const easeOut = 1 - Math.pow(1 - t, 3);
      angularVelocity = accelStartVel + (accelTargetVel - accelStartVel) * easeOut;
      wheelRotation += angularVelocity * dt;
      if (t >= 1) {
        mode = 'coast';
      }
    } else if (mode === 'coast' || mode === 'settle') {
      const sign = angularVelocity >= 0 ? 1 : -1;
      const speed = Math.abs(angularVelocity);
      // 空气阻力 + 轴承干摩擦，打造真实起步快、中段滑行、临停慢滑手感
      const decel = mode === 'settle' ? speed * 5.2 + 1.8 : speed * 0.46 + 0.52;
      const nextSpeed = Math.max(0, speed - decel * dt);
      angularVelocity = sign * nextSpeed;
      wheelRotation += angularVelocity * dt;

      if (nextSpeed < 0.035) {
        finishSpin();
      }
    }

    // 2. 检测指针越过扇区分隔钉
    if (cachedSectors.length > 0 && mode !== 'idle') {
      const currentIdx = getSectorIndexAtPointer(wheelRotation, cachedSectors);
      if (currentIdx !== lastSectorIdx && lastSectorIdx !== -1) {
        triggerPegBounce(angularVelocity);
      }
      lastSectorIdx = currentIdx;
    }

    // 3. 阻尼弹簧指针动力学
    const k = 280;
    const damping = 18;
    const springAcc = -k * pointerAngle - damping * pointerVel;
    pointerVel += springAcc * dt;
    pointerAngle = clamp(pointerAngle + pointerVel * dt, -0.55, 0.55);
    if (Math.abs(pointerAngle) < 0.002 && Math.abs(pointerVel) < 0.01) {
      pointerAngle = 0;
      pointerVel = 0;
    }

    drawWheel();
    requestAnimationFrame(physicsStep);
  }

  // 抽奖前询问午饭/晚饭 & 启动旋转
  function openMealModal() {
    renderTodayDate();
    els.mealModalDate.textContent = `📅 今天 ${formatTodayCN(new Date())}`;
    const rec = getDefaultMealByHour();
    els.btnChooseLunch.classList.toggle('is-recommended', rec === 'lunch');
    els.badgeLunchRec.hidden = rec !== 'lunch';
    els.btnChooseDinner.classList.toggle('is-recommended', rec === 'dinner');
    els.badgeDinnerRec.hidden = rec !== 'dinner';
    els.mealModal.hidden = false;
  }

  function closeMealModal() {
    els.mealModal.hidden = true;
  }

  function requestSpinWithMealPrompt() {
    ensureAudio();
    refreshSectors();
    if (cachedSectors.length < 2) {
      showToast('至少需要 2 个有效选项才能开转哦');
      return;
    }
    if (mode === 'accel' || mode === 'coast') return;
    closeResultModal();
    if (isMealWheel(getActiveWheel())) {
      openMealModal();
    } else {
      launchSpin('none');
    }
  }

  function launchSpin(mealChoice) {
    ensureAudio();
    refreshSectors();
    if (cachedSectors.length < 2) {
      showToast('至少需要 2 个有效选项才能开转哦');
      return;
    }
    if (mode === 'accel' || mode === 'coast') return;

    pendingMeal = mealChoice === 'lunch' || mealChoice === 'dinner' || mealChoice === 'none'
      ? mealChoice
      : null;

    closeMealModal();
    closeResultModal();
    accelTimer = 0;
    accelDuration = 0.2 + Math.random() * 0.08;
    accelStartVel = angularVelocity;
    // 随机峰值角速度（顺时针），保证 5~8 圈充分旋转 + 自然随机落点
    accelTargetVel = 15 + Math.random() * 8;
    mode = 'accel';
    spinShouldReveal = true;
    updateSpinButtons();
  }

  // =========================================================
  // 手指按住转盘拖甩（Pointer Events）
  // =========================================================
  function getPointerAngleFromCenter(evt) {
    const rect = els.wheelCanvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return Math.atan2(evt.clientY - cy, evt.clientX - cx);
  }

  function isWithinWheelDisc(evt) {
    const rect = els.wheelCanvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dist = Math.hypot(evt.clientX - cx, evt.clientY - cy);
    return dist <= rect.width * 0.46;
  }

  els.wheelCanvas.addEventListener('pointerdown', (evt) => {
    if (!isWithinWheelDisc(evt)) return;
    if (cachedSectors.length === 0) return;

    ensureAudio();
    dragPointerId = evt.pointerId;
    dragLastAngle = getPointerAngleFromCenter(evt);
    dragSamples = [];
    mode = 'drag';
    angularVelocity = 0;
    spinShouldReveal = false;
    lastSectorIdx = getSectorIndexAtPointer(wheelRotation, cachedSectors);

    els.wheelCanvas.classList.add('is-dragging');
    try {
      els.wheelCanvas.setPointerCapture(evt.pointerId);
    } catch {
      // 忽略
    }
    updateSpinButtons();
  });

  els.wheelCanvas.addEventListener('pointermove', (evt) => {
    if (evt.pointerId !== dragPointerId || mode !== 'drag') return;
    const angle = getPointerAngleFromCenter(evt);
    const dAngle = normalizeAngleDelta(angle - dragLastAngle);
    dragLastAngle = angle;

    const now = performance.now();
    wheelRotation += dAngle;

    // 记录最近 ~95ms 的采样，用于估算松手甩动角速度
    dragSamples.push({ dAngle, time: now });
    while (dragSamples.length > 0 && now - dragSamples[0].time > 95) {
      dragSamples.shift();
    }

    // 跟手时也实时触发轻快拨片声
    const approxVel = dAngle * 60;
    angularVelocity = approxVel;
  });

  function endDrag(evt) {
    if (evt.pointerId !== dragPointerId) return;
    try {
      els.wheelCanvas.releasePointerCapture(evt.pointerId);
    } catch {
      // 忽略
    }
    dragPointerId = null;
    els.wheelCanvas.classList.remove('is-dragging');

    const now = performance.now();
    const recent = dragSamples.filter((s) => now - s.time <= 110);
    let releaseVel = 0;
    if (recent.length >= 2) {
      const totalDelta = recent.reduce((acc, s) => acc + s.dAngle, 0);
      const dtSec = Math.max(0.016, (recent[recent.length - 1].time - recent[0].time) / 1000);
      releaseVel = clamp(totalDelta / dtSec, -28, 28);
    }
    dragSamples = [];

    if (Math.abs(releaseVel) > 1.8 && cachedSectors.length >= 2) {
      angularVelocity = releaseVel;
      mode = 'coast';
      pendingMeal = null;
      spinShouldReveal = true;
    } else if (Math.abs(releaseVel) > 0.25) {
      angularVelocity = releaseVel;
      mode = 'settle';
      spinShouldReveal = false;
    } else {
      angularVelocity = 0;
      mode = 'idle';
      spinShouldReveal = false;
    }
    updateSpinButtons();
  }

  els.wheelCanvas.addEventListener('pointerup', endDrag);
  els.wheelCanvas.addEventListener('pointercancel', endDrag);

  // =========================================================
  // 中奖弹窗逻辑（含冷却天数设置）
  // =========================================================
  const PRESET_DAYS = [0, 1, 3, 5, 7];

  function updateCooldownPickerUI() {
    const days = clamp(Math.round(selectedCooldownDays || 0), 0, MAX_COOLDOWN_DAYS);
    selectedCooldownDays = days;
    const isPreset = PRESET_DAYS.includes(days);

    els.cooldownPresetBtns.forEach((btn) => {
      const val = Number(btn.dataset.days);
      btn.classList.toggle('is-active', val === days);
    });
    els.cooldownCustomWrap.classList.toggle('is-active', !isPreset && days > 0);
    if (!isPreset && days > 0) {
      els.inputCooldownDays.value = String(days);
    } else if (document.activeElement !== els.inputCooldownDays) {
      els.inputCooldownDays.value = '';
    }

    if (days > 0) {
      const untilKey = addDaysToDateKey(currentTodayKey, days);
      const untilCN = formatDateKeyCN(untilKey, currentTodayKey);
      els.cooldownPreview.textContent = `将冷却至 ${untilCN}（含今天共 ${days} 天内不再抽到）`;
      els.cooldownPreview.classList.remove('is-none');
      els.btnAccept.textContent = `就它了（${days}天内不再抽）`;
    } else {
      els.cooldownPreview.textContent = '不设冷却，下次仍可抽到';
      els.cooldownPreview.classList.add('is-none');
      els.btnAccept.textContent = '就它了';
    }
  }

  function updateMealChoicePillsUI() {
    els.mealChoicePills.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.meal === selectedModalMeal);
    });
  }

  function openResultModal(win) {
    renderTodayDate();
    els.resultSwatch.style.background = win.color;
    els.resultTitle.textContent = win.label;
    els.resultMeta.textContent = `来自「${win.wheelName}」· 概率 ${formatSharePercent(win.share)}`;

    const wheel = state.wheels.find((w) => w.id === win.wheelId) || getActiveWheel();
    const mealEnabled = isMealWheel(wheel);
    els.mealConfirmRow.hidden = !mealEnabled;
    els.cooldownPickerTitle.textContent = mealEnabled
      ? '吃完后多久不再抽到？'
      : '抽中后多久不再抽到？';

    if (mealEnabled) {
      selectedModalMeal = pendingMeal === 'lunch' || pendingMeal === 'dinner' || pendingMeal === 'none'
        ? pendingMeal
        : getDefaultMealByHour();
      updateMealChoicePillsUI();
    } else {
      selectedModalMeal = 'none';
    }

    selectedCooldownDays = clamp(Math.round(Number(wheel.lastCooldownDays) || 0), 0, MAX_COOLDOWN_DAYS);
    updateCooldownPickerUI();

    const remainingCount = wheel.items.filter(
      (it) => !it.excluded && !isItemOnCooldown(it, currentTodayKey) && it.id !== win.itemId
    ).length;
    const canExclude = remainingCount >= 2;
    els.btnExcludeRespin.disabled = !canExclude;
    els.resultExcludeNote.hidden = canExclude;

    els.resultModal.hidden = false;
    els.btnAccept.focus();
  }

  function closeResultModal() {
    els.resultModal.hidden = true;
  }

  function dismissResultModal() {
    pendingMeal = null;
    closeResultModal();
  }

  els.btnCloseResultX.addEventListener('click', dismissResultModal);
  els.btnDismissResult.addEventListener('click', dismissResultModal);

  els.mealChoicePills.forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.meal;
      selectedModalMeal = m === 'lunch' || m === 'dinner' ? m : 'none';
      updateMealChoicePillsUI();
    });
  });

  els.btnChooseLunch.addEventListener('click', () => launchSpin('lunch'));
  els.btnChooseDinner.addEventListener('click', () => launchSpin('dinner'));
  els.btnChooseSkip.addEventListener('click', () => launchSpin('none'));
  els.mealModal.addEventListener('click', (evt) => {
    if (evt.target === els.mealModal) closeMealModal();
  });

  els.cooldownPresetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCooldownDays = Number(btn.dataset.days) || 0;
      els.inputCooldownDays.value = '';
      updateCooldownPickerUI();
    });
  });

  els.inputCooldownDays.addEventListener('input', () => {
    const raw = els.inputCooldownDays.value.trim();
    if (!raw) {
      selectedCooldownDays = 0;
      updateCooldownPickerUI();
      return;
    }
    const parsed = parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      selectedCooldownDays = clamp(parsed, 1, MAX_COOLDOWN_DAYS);
      updateCooldownPickerUI();
    }
  });

  els.inputCooldownDays.addEventListener('focus', () => {
    const parsed = parseInt(els.inputCooldownDays.value, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      selectedCooldownDays = clamp(parsed, 1, MAX_COOLDOWN_DAYS);
      updateCooldownPickerUI();
    }
  });

  els.btnAccept.addEventListener('click', () => {
    if (!lastWin) {
      pendingMeal = null;
      closeResultModal();
      return;
    }
    checkDateRollover();
    const wheel = state.wheels.find((w) => w.id === lastWin.wheelId) || getActiveWheel();
    const days = clamp(Math.round(selectedCooldownDays || 0), 0, MAX_COOLDOWN_DAYS);
    wheel.lastCooldownDays = days;

    const hisItem = state.history.find((h) => h.id === lastWin.historyId);
    let mealNote = '';
    if (isMealWheel(wheel) && (selectedModalMeal === 'lunch' || selectedModalMeal === 'dinner')) {
      recordMealEntry(state.mealLog, currentTodayKey, selectedModalMeal, {
        label: lastWin.label,
        color: lastWin.color,
        timestamp: Date.now()
      });
      if (hisItem) hisItem.mealType = selectedModalMeal;
      mealNote = `已记入今日${selectedModalMeal === 'lunch' ? '午饭' : '晚饭'}「${lastWin.label}」`;
    }

    let coolNote = '';
    if (days > 0) {
      const untilKey = addDaysToDateKey(currentTodayKey, days);
      const target = wheel.items.find((it) => it.id === lastWin.itemId);
      if (target) {
        target.cooldownUntil = untilKey;
      }
      if (hisItem) {
        hisItem.cooldownDays = days;
      }
      coolNote = mealNote
        ? `${days} 天内不再抽到（${formatDateKeyCN(untilKey, currentTodayKey)}恢复）`
        : `已设置「${lastWin.label}」${days} 天内不再抽到（${formatDateKeyCN(untilKey, currentTodayKey)}恢复）`;
    }

    onWheelDataChanged(true, true);
    renderMealLog();
    renderHistory();

    if (mealNote && coolNote) {
      showToast(`${mealNote}，${coolNote}`);
    } else if (mealNote) {
      showToast(mealNote);
    } else if (coolNote) {
      showToast(coolNote);
    }

    pendingMeal = null;
    closeResultModal();
  });

  els.btnExcludeRespin.addEventListener('click', () => {
    if (!lastWin) return;
    const wheel = getActiveWheel();
    const target = wheel.items.find((it) => it.id === lastWin.itemId);
    if (target) {
      target.excluded = true;
    }
    const carryMeal = isMealWheel(wheel)
      ? (pendingMeal || selectedModalMeal || getDefaultMealByHour())
      : 'none';
    refreshSectors();
    renderStatus();
    renderOptions();
    closeResultModal();

    if (cachedSectors.length >= 2) {
      showToast(`已临时剔除「${lastWin.label}」，再转一次！`);
      launchSpin(carryMeal);
    } else {
      pendingMeal = null;
      showToast('可用选项不足 2 项，已停止连抽');
    }
  });

  els.resultModal.addEventListener('click', (evt) => {
    if (evt.target === els.resultModal) {
      dismissResultModal();
    }
  });

  window.addEventListener('keydown', (evt) => {
    if (evt.key !== 'Escape') return;
    if (!els.backupModal.hidden) {
      closeBackupModal();
    } else if (!els.mealModal.hidden) {
      closeMealModal();
    } else if (!els.resultModal.hidden) {
      dismissResultModal();
    }
  });

  // =========================================================
  // UI 渲染
  // =========================================================
  function updateSpinButtons() {
    const busy = mode === 'accel' || mode === 'coast';
    const enough = cachedSectors.length >= 2;

    els.btnSpin.disabled = busy || !enough;
    els.btnCenterSpin.disabled = busy || !enough;
    els.btnCenterSpin.classList.toggle('is-spinning', busy);

    if (busy) {
      els.btnSpinText.textContent = '旋转中…';
      els.centerSpinText.textContent = '旋转中';
    } else if (!enough) {
      els.btnSpinText.textContent = '请先添加选项';
      els.centerSpinText.textContent = '添项';
    } else {
      els.btnSpinText.textContent = '开始旋转';
      els.centerSpinText.textContent = '转！';
    }
  }

  function renderStatus() {
    const wheel = getActiveWheel();
    const cooldownCount = wheel.items.filter((it) => isItemOnCooldown(it, currentTodayKey)).length;
    const excludedCount = wheel.items.filter((it) => !isItemOnCooldown(it, currentTodayKey) && it.excluded).length;
    const activeCount = wheel.items.length - cooldownCount - excludedCount;

    els.headerBadge.textContent = `${wheel.emoji} ${wheel.name}`;
    els.wheelStatus.textContent = `${wheel.emoji} ${wheel.name} · 可用 ${activeCount} 项`;

    els.excludedText.textContent = `已临时剔除 ${excludedCount} 项`;
    els.excludedBar.hidden = excludedCount === 0;

    els.cooldownText.textContent = `❄️ 冷却中 ${cooldownCount} 项`;
    els.cooldownBar.hidden = cooldownCount === 0;
    updateSpinButtons();
  }

  function renderTemplates() {
    const activeWheel = getActiveWheel();
    els.templateGrid.textContent = '';

    for (const w of state.wheels) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'template-card' + (w.id === activeWheel.id ? ' is-active' : '');

      const top = document.createElement('div');
      top.className = 'template-card-top';

      const emoji = document.createElement('span');
      emoji.className = 'template-emoji';
      emoji.textContent = w.emoji;

      const tag = document.createElement('span');
      tag.className = 'template-tag';
      tag.textContent = isMealWheel(w) ? `🍱 ${w.items.length} 项` : `${w.items.length} 项`;

      top.append(emoji, tag);

      const name = document.createElement('div');
      name.className = 'template-name';
      name.textContent = w.name;

      const preview = document.createElement('div');
      preview.className = 'template-preview';
      preview.textContent = w.items.length > 0
        ? w.items.slice(0, 6).map((it) => it.label).join('、') + (w.items.length > 6 ? '…' : '')
        : '点击进入编辑添加选项';

      card.append(top, name, preview);
      card.addEventListener('click', () => switchWheel(w.id));
      els.templateGrid.appendChild(card);
    }

    els.btnRestoreTemplateGrid.hidden = !activeWheel.builtin;
  }

  function getActiveColorMap(wheel) {
    const map = new Map();
    const sectors = buildSectors(wheel.items, currentTodayKey);
    for (const s of sectors) {
      map.set(s.item.id, { color: s.color, share: s.share });
    }
    return map;
  }

  function updateOptionSharesInPlace(wheel) {
    const infoMap = getActiveColorMap(wheel);
    const itemMap = new Map(wheel.items.map((it) => [it.id, it]));
    els.optionList.querySelectorAll('.option-row[data-item-id]').forEach((row) => {
      const item = itemMap.get(row.dataset.itemId);
      if (!item) return;
      const onCooldown = isItemOnCooldown(item, currentTodayKey);
      const info = infoMap.get(item.id);
      const shareSpan = row.querySelector('.weight-share');
      if (shareSpan) {
        shareSpan.textContent = onCooldown
          ? '冷却跳过'
          : item.excluded
            ? '本轮跳过'
            : `概率 ${info ? formatSharePercent(info.share) : '0%'}`;
      }
      const w = normalizeWeight(item.weight);
      const minusBtn = row.querySelector('[data-step="minus"]');
      const plusBtn = row.querySelector('[data-step="plus"]');
      if (minusBtn) minusBtn.disabled = w <= MIN_WEIGHT;
      if (plusBtn) plusBtn.disabled = w >= MAX_WEIGHT;
    });
  }

  function renderOptions() {
    const wheel = getActiveWheel();
    els.metaWheelEmoji.textContent = wheel.emoji;
    els.inputWheelName.value = wheel.name;
    els.btnResetDefaultWheel.hidden = !wheel.builtin;
    els.btnDeleteWheel.hidden = wheel.builtin;

    const infoMap = getActiveColorMap(wheel);
    els.optionList.textContent = '';

    wheel.items.forEach((item, index) => {
      const onCooldown = isItemOnCooldown(item, currentTodayKey);
      const remainDays = onCooldown ? getCooldownRemainingDays(item, currentTodayKey) : 0;

      const li = document.createElement('li');
      li.dataset.itemId = item.id;
      li.className = 'option-row' + (onCooldown ? ' is-cooldown' : item.excluded ? ' is-excluded' : '');

      const info = infoMap.get(item.id);
      const dotColor = info ? info.color : PALETTE[index % PALETTE.length];
      const shareText = info ? formatSharePercent(info.share) : (onCooldown ? '冷却中' : '已屏蔽');

      const top = document.createElement('div');
      top.className = 'option-row-top';

      const dot = document.createElement('span');
      dot.className = 'option-dot';
      dot.style.background = onCooldown ? 'var(--cooldown)' : dotColor;

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'option-name-input';
      input.value = item.label;
      input.maxLength = 32;
      input.setAttribute('aria-label', `选项 ${index + 1}`);
      input.addEventListener('change', () => {
        const val = input.value.trim();
        if (!val) {
          input.value = item.label;
          return;
        }
        item.label = val;
        onWheelDataChanged(false);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-icon-btn is-danger';
      delBtn.title = '删除选项';
      delBtn.setAttribute('aria-label', '删除选项');
      delBtn.textContent = '×';
      delBtn.style.fontSize = '19px';
      delBtn.addEventListener('click', () => {
        wheel.items.splice(index, 1);
        onWheelDataChanged(true);
      });

      if (onCooldown) {
        top.append(dot, input, delBtn);
      } else {
        const excludeBtn = document.createElement('button');
        excludeBtn.type = 'button';
        excludeBtn.className = 'mini-icon-btn' + (item.excluded ? ' is-excluded-active' : '');
        excludeBtn.title = item.excluded ? '恢复此项参与抽取' : '本轮临时屏蔽此项';
        excludeBtn.setAttribute('aria-label', excludeBtn.title);
        excludeBtn.textContent = item.excluded ? '👁' : '🚫';
        excludeBtn.addEventListener('click', () => {
          item.excluded = !item.excluded;
          onWheelDataChanged(true, false);
        });
        top.append(dot, input, excludeBtn, delBtn);
      }

      li.append(top);

      if (onCooldown) {
        const cdRow = document.createElement('div');
        cdRow.className = 'option-cooldown-meta';

        const badge = document.createElement('span');
        badge.className = 'cooldown-badge';
        badge.textContent = `❄️ 剩 ${remainDays} 天 · ${formatDateKeyCN(item.cooldownUntil, currentTodayKey)}恢复`;

        const unfreezeBtn = document.createElement('button');
        unfreezeBtn.type = 'button';
        unfreezeBtn.className = 'unfreeze-btn';
        unfreezeBtn.textContent = '解除冷却';
        unfreezeBtn.addEventListener('click', () => {
          item.cooldownUntil = null;
          onWheelDataChanged(true, true);
          showToast(`已解除「${item.label}」冷却`);
        });

        cdRow.append(badge, unfreezeBtn);
        li.append(cdRow);
      }

      const bottom = document.createElement('div');
      bottom.className = 'option-row-bottom';

      const stepper = document.createElement('div');
      stepper.className = 'weight-stepper';

      const minusBtn = document.createElement('button');
      minusBtn.type = 'button';
      minusBtn.className = 'step-btn';
      minusBtn.dataset.step = 'minus';
      minusBtn.textContent = '−';
      minusBtn.disabled = normalizeWeight(item.weight) <= MIN_WEIGHT;
      minusBtn.setAttribute('aria-label', '降低权重');
      minusBtn.addEventListener('click', () => {
        const curTenths = Math.round(normalizeWeight(item.weight) * 10);
        if (curTenths > Math.round(MIN_WEIGHT * 10)) {
          item.weight = normalizeWeight((curTenths - 1) / 10);
          onWheelDataChanged(true);
        }
      });

      const weightWrap = document.createElement('label');
      weightWrap.className = 'weight-input-wrap';
      weightWrap.title = '支持 0.1~10，精确到小数点后一位';

      const weightPrefix = document.createElement('span');
      weightPrefix.className = 'weight-prefix';
      weightPrefix.setAttribute('aria-hidden', 'true');
      weightPrefix.textContent = '×';

      const weightInput = document.createElement('input');
      weightInput.type = 'text';
      weightInput.inputMode = 'decimal';
      weightInput.autocomplete = 'off';
      weightInput.spellcheck = false;
      weightInput.maxLength = 5;
      weightInput.className = 'weight-input';
      weightInput.value = formatWeight(item.weight);
      weightInput.setAttribute('aria-label', `${item.label} 权重`);

      weightInput.addEventListener('focus', () => {
        weightInput.select();
      });

      weightInput.addEventListener('input', () => {
        const parsed = parseWeightDraft(weightInput.value);
        if (parsed !== null && parsed >= MIN_WEIGHT) {
          const next = normalizeWeight(parsed);
          if (next !== item.weight) {
            item.weight = next;
            saveState();
            refreshSectors();
            drawWheel();
            updateOptionSharesInPlace(wheel);
          }
        }
      });

      weightInput.addEventListener('keydown', (evt) => {
        if (evt.key === 'Enter') {
          evt.preventDefault();
          weightInput.blur();
        } else if (evt.key === 'Escape') {
          weightInput.value = formatWeight(item.weight);
          weightInput.blur();
        }
      });

      weightInput.addEventListener('blur', () => {
        const parsed = parseWeightDraft(weightInput.value);
        if (parsed === null) {
          weightInput.value = formatWeight(item.weight);
          return;
        }
        item.weight = normalizeWeight(parsed, item.weight);
        weightInput.value = formatWeight(item.weight);
        onWheelDataChanged(false, true);
        updateOptionSharesInPlace(wheel);
      });

      weightWrap.append(weightPrefix, weightInput);

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'step-btn';
      plusBtn.dataset.step = 'plus';
      plusBtn.textContent = '+';
      plusBtn.disabled = normalizeWeight(item.weight) >= MAX_WEIGHT;
      plusBtn.setAttribute('aria-label', '提高权重');
      plusBtn.addEventListener('click', () => {
        const curTenths = Math.round(normalizeWeight(item.weight) * 10);
        if (curTenths < Math.round(MAX_WEIGHT * 10)) {
          item.weight = normalizeWeight((curTenths + 1) / 10);
          onWheelDataChanged(true);
        }
      });

      stepper.append(minusBtn, weightWrap, plusBtn);

      const shareSpan = document.createElement('span');
      shareSpan.className = 'weight-share';
      shareSpan.textContent = onCooldown ? '冷却跳过' : item.excluded ? '本轮跳过' : `概率 ${shareText}`;

      bottom.append(stepper, shareSpan);
      li.append(bottom);
      els.optionList.appendChild(li);
    });

    if (wheel.items.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty-state';
      empty.style.padding = '20px 10px';
      empty.textContent = '暂无选项，在上方输入框添加或使用「批量粘贴」';
      els.optionList.appendChild(empty);
    }
  }

  function buildMealCell(dateKey, mealType, entry) {
    const td = document.createElement('td');
    if (!entry) {
      const dash = document.createElement('span');
      dash.className = 'meal-cell-empty';
      dash.textContent = '—';
      td.append(dash);
      return td;
    }
    const pill = document.createElement('div');
    pill.className = 'meal-cell-pill';
    pill.title = entry.label;

    const dot = document.createElement('span');
    dot.className = 'meal-cell-dot';
    dot.style.background = entry.color || PALETTE[0];

    const txt = document.createElement('span');
    txt.className = 'meal-cell-text';
    txt.textContent = entry.label;

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'meal-cell-clear';
    clearBtn.title = `清除${mealType === 'lunch' ? '午饭' : '晚饭'}记录`;
    clearBtn.setAttribute('aria-label', clearBtn.title);
    clearBtn.textContent = '×';
    clearBtn.addEventListener('click', () => {
      clearMealEntry(state.mealLog, dateKey, mealType);
      saveState();
      renderMealLog();
      showToast(`已清除 ${formatDateKeyCN(dateKey, currentTodayKey)} ${mealType === 'lunch' ? '午饭' : '晚饭'}记录`);
    });

    pill.append(dot, txt, clearBtn);
    td.append(pill);
    return td;
  }

  function renderMealLog() {
    const dateKeys = Object.keys(state.mealLog).sort((a, b) => (a < b ? 1 : -1));
    const dayCount = dateKeys.length;
    els.mealCount.textContent = String(dayCount);
    els.mealCount.hidden = dayCount === 0;
    els.mealTableWrap.hidden = dayCount === 0;
    els.mealEmpty.hidden = dayCount > 0;
    els.btnClearMeals.disabled = dayCount === 0;

    if (dayCount === 0) {
      els.mealSummary.textContent = '最终确定「就它了」后自动记入';
      els.mealTableBody.textContent = '';
      return;
    }

    const todayEntry = state.mealLog[currentTodayKey];
    const lunchStatus = todayEntry && todayEntry.lunch ? '午饭已定' : '午饭待定';
    const dinnerStatus = todayEntry && todayEntry.dinner ? '晚饭已定' : '晚饭待定';
    els.mealSummary.textContent = `共记录 ${dayCount} 天 · 今日${lunchStatus}，${dinnerStatus}`;

    els.mealTableBody.textContent = '';
    for (const dateKey of dateKeys) {
      const day = state.mealLog[dateKey];
      const tr = document.createElement('tr');
      const { dateText, weekdayText, isToday } = formatMealDateLabel(dateKey, currentTodayKey);
      if (isToday) tr.className = 'is-today';

      const dateTd = document.createElement('td');
      const dateBox = document.createElement('div');
      dateBox.className = 'meal-date-cell';

      const dateMain = document.createElement('div');
      dateMain.className = 'meal-date-main';
      dateMain.textContent = dateText;
      if (isToday) {
        const tag = document.createElement('span');
        tag.className = 'today-tag';
        tag.textContent = '今天';
        dateMain.append(tag);
      }

      const dateSub = document.createElement('div');
      dateSub.className = 'meal-date-sub';
      dateSub.textContent = weekdayText;

      dateBox.append(dateMain, dateSub);
      dateTd.append(dateBox);

      tr.append(
        dateTd,
        buildMealCell(dateKey, 'lunch', day ? day.lunch : null),
        buildMealCell(dateKey, 'dinner', day ? day.dinner : null)
      );
      els.mealTableBody.append(tr);
    }
  }

  function renderHistory() {
    els.historyList.textContent = '';
    const count = state.history.length;
    els.historyCount.textContent = String(count);
    els.historyCount.hidden = count === 0;
    els.historyEmpty.hidden = count > 0;
    els.btnClearHistory.disabled = count === 0;

    for (const h of state.history) {
      const li = document.createElement('li');
      li.className = 'history-item';

      const swatch = document.createElement('span');
      swatch.className = 'history-swatch';
      swatch.style.background = h.color;

      const content = document.createElement('div');
      content.className = 'history-content';

      const label = document.createElement('div');
      label.className = 'history-label';
      label.textContent = h.label;

      const sub = document.createElement('div');
      sub.className = 'history-sub';
      const wName = document.createElement('span');
      wName.textContent = h.wheelName;
      sub.append(wName);
      if (h.mealType === 'lunch' || h.mealType === 'dinner') {
        const mealTag = document.createElement('span');
        mealTag.className = 'history-meal-tag';
        mealTag.textContent = h.mealType === 'lunch' ? '☀️ 午饭' : '🌙 晚饭';
        sub.append(mealTag);
      }
      if (h.cooldownDays && h.cooldownDays > 0) {
        const tag = document.createElement('span');
        tag.className = 'history-cooldown-tag';
        tag.textContent = `❄️ ${h.cooldownDays}天冷却`;
        sub.append(tag);
      }

      content.append(label, sub);

      const time = document.createElement('span');
      time.className = 'history-time';
      time.textContent = formatTime(h.timestamp);

      li.append(swatch, content, time);
      els.historyList.appendChild(li);
    }
  }

  function onWheelDataChanged(rerenderOptions = true, shouldSave = true) {
    if (shouldSave) saveState();
    refreshSectors();
    renderStatus();
    renderTemplates();
    if (rerenderOptions) renderOptions();
    drawWheel();
  }

  function syncMealModeUI() {
    const wheel = getActiveWheel();
    const mealEnabled = isMealWheel(wheel);
    els.tabBtns.meals.hidden = !mealEnabled;
    els.segmentedTabs.classList.toggle('is-3-tabs', !mealEnabled);

    if (!mealEnabled && !els.tabPanes.meals.hidden) {
      switchTab('templates');
    }

    const canToggle = canToggleMealMode(wheel);
    els.mealModeSetting.hidden = !canToggle;
    if (canToggle) {
      els.toggleMealMode.checked = mealEnabled;
    }
  }

  function switchWheel(wheelId) {
    if (mode === 'accel' || mode === 'coast') {
      mode = 'idle';
      angularVelocity = 0;
      spinShouldReveal = false;
    }
    pendingMeal = null;
    closeMealModal();
    state.activeWheelId = wheelId;
    saveState();
    refreshSectors();
    renderStatus();
    renderTemplates();
    renderOptions();
    syncMealModeUI();
    syncBatchTextarea();
    drawWheel();
    showToast(`已切换至「${getActiveWheel().name}」`);
  }

  // =========================================================
  // 主题、静音、标签页切换
  // =========================================================
  function applyTheme(next) {
    theme = next === 'dark' ? 'dark' : 'light';
    els.root.setAttribute('data-theme', theme);
    els.themeLabel.textContent = theme === 'dark' ? '亮色' : '暗夜';
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // 忽略
    }
    drawWheel();
  }

  function applyMuted(next) {
    isMuted = Boolean(next);
    els.btnSound.classList.toggle('is-muted', isMuted);
    els.btnSound.setAttribute('aria-pressed', String(isMuted));
    try {
      localStorage.setItem(MUTED_KEY, String(isMuted));
    } catch {
      // 忽略
    }
  }

  function switchTab(tabKey) {
    Object.keys(els.tabBtns).forEach((key) => {
      const active = key === tabKey;
      els.tabBtns[key].classList.toggle('is-active', active);
      els.tabBtns[key].setAttribute('aria-selected', String(active));
      els.tabPanes[key].hidden = !active;
      els.tabPanes[key].classList.toggle('is-active', active);
    });
    if (tabKey === 'options') {
      syncBatchTextarea();
    }
  }

  function setEditorMode(editorMode) {
    const isBatch = editorMode === 'batch';
    els.btnModeList.classList.toggle('is-active', !isBatch);
    els.btnModeBatch.classList.toggle('is-active', isBatch);
    els.listEditor.hidden = isBatch;
    els.batchEditor.hidden = !isBatch;
    if (isBatch) {
      syncBatchTextarea();
      els.textareaBatch.focus();
    }
  }

  function syncBatchTextarea() {
    const wheel = getActiveWheel();
    els.textareaBatch.value = wheel.items
      .map((it) => (normalizeWeight(it.weight) !== 1 ? `${it.label} *${formatWeight(it.weight)}` : it.label))
      .join('\n');
  }

  // =========================================================
  // 事件绑定
  // =========================================================
  els.btnSound.addEventListener('click', () => {
    applyMuted(!isMuted);
    if (!isMuted) {
      ensureAudio();
      playTick(0.2);
      showToast('已开启拟真音效');
    } else {
      showToast('已静音');
    }
  });

  els.btnTheme.addEventListener('click', () => {
    applyTheme(theme === 'light' ? 'dark' : 'light');
  });

  els.btnSpin.addEventListener('click', requestSpinWithMealPrompt);
  els.btnCenterSpin.addEventListener('click', requestSpinWithMealPrompt);

  els.btnRestoreExcluded.addEventListener('click', () => {
    const wheel = getActiveWheel();
    wheel.items.forEach((it) => {
      it.excluded = false;
    });
    onWheelDataChanged(true, false);
    showToast('已恢复全部选项');
  });

  els.btnViewCooldown.addEventListener('click', () => {
    switchTab('options');
    setEditorMode('list');
  });

  els.btnClearAllCooldown.addEventListener('click', () => {
    const wheel = getActiveWheel();
    let cleared = 0;
    wheel.items.forEach((it) => {
      if (isItemOnCooldown(it, currentTodayKey)) {
        it.cooldownUntil = null;
        cleared += 1;
      }
    });
    if (cleared > 0) {
      onWheelDataChanged(true, true);
      showToast(`已解除 ${cleared} 项的冷却期`);
    }
  });

  Object.keys(els.tabBtns).forEach((key) => {
    els.tabBtns[key].addEventListener('click', () => switchTab(key));
  });

  els.btnNewWheel.addEventListener('click', () => {
    const idx = state.wheels.filter((w) => !w.builtin).length + 1;
    const emoji = CUSTOM_EMOJIS[(idx - 1) % CUSTOM_EMOJIS.length];
    const newWheel = {
      id: makeId('wheel'),
      emoji,
      name: `我的转盘 ${idx}`,
      builtin: false,
      mealMode: false,
      lastCooldownDays: 0,
      items: [
        { id: makeId('opt'), label: '选项 A', weight: 1, excluded: false, cooldownUntil: null },
        { id: makeId('opt'), label: '选项 B', weight: 1, excluded: false, cooldownUntil: null },
        { id: makeId('opt'), label: '选项 C', weight: 1, excluded: false, cooldownUntil: null }
      ]
    };
    state.wheels.push(newWheel);
    state.activeWheelId = newWheel.id;
    onWheelDataChanged(true);
    syncMealModeUI();
    switchTab('options');
    setEditorMode('list');
    els.inputWheelName.select();
    showToast('已新建自定义转盘');
  });

  els.toggleMealMode.addEventListener('change', () => {
    const wheel = getActiveWheel();
    if (!canToggleMealMode(wheel)) return;
    wheel.mealMode = Boolean(els.toggleMealMode.checked);
    saveState();
    syncMealModeUI();
    renderTemplates();
    showToast(wheel.mealMode
      ? `已为「${wheel.name}」开启饮食打卡与饮食表`
      : `已关闭「${wheel.name}」的饮食打卡`);
  });

  function restoreActiveBuiltin() {
    const wheel = getActiveWheel();
    const tpl = getBuiltinTemplate(wheel.id);
    if (!tpl) return;
    wheel.name = tpl.name;
    wheel.emoji = tpl.emoji;
    wheel.mealMode = tpl.id === 'food';
    wheel.lastCooldownDays = tpl.id === 'food' ? 3 : 0;
    wheel.items = tpl.items.map((label) => ({
      id: makeId('opt'),
      label,
      weight: 1,
      excluded: false,
      cooldownUntil: null
    }));
    onWheelDataChanged(true);
    syncMealModeUI();
    syncBatchTextarea();
    showToast(`已恢复「${tpl.name}」默认选项`);
  }

  els.btnRestoreTemplateGrid.addEventListener('click', restoreActiveBuiltin);
  els.btnResetDefaultWheel.addEventListener('click', restoreActiveBuiltin);

  els.btnDeleteWheel.addEventListener('click', () => {
    const wheel = getActiveWheel();
    if (wheel.builtin) return;
    const idx = state.wheels.findIndex((w) => w.id === wheel.id);
    if (idx === -1) return;
    const removedName = wheel.name;
    state.wheels.splice(idx, 1);
    state.activeWheelId = state.wheels[0].id;
    onWheelDataChanged(true);
    syncMealModeUI();
    switchTab('templates');
    showToast(`已删除「${removedName}」`);
  });

  els.inputWheelName.addEventListener('change', () => {
    const wheel = getActiveWheel();
    const next = els.inputWheelName.value.trim();
    if (!next) {
      els.inputWheelName.value = wheel.name;
      return;
    }
    wheel.name = next.slice(0, 24);
    onWheelDataChanged(false);
  });

  els.formAddOption.addEventListener('submit', (evt) => {
    evt.preventDefault();
    const val = els.inputNewOption.value.trim();
    if (!val) return;
    const wheel = getActiveWheel();
    wheel.items.push({
      id: makeId('opt'),
      label: val.slice(0, 32),
      weight: 1,
      excluded: false,
      cooldownUntil: null
    });
    els.inputNewOption.value = '';
    onWheelDataChanged(true);
    showToast(`已添加「${val.slice(0, 16)}」`);
  });

  els.btnModeList.addEventListener('click', () => setEditorMode('list'));
  els.btnModeBatch.addEventListener('click', () => setEditorMode('batch'));
  els.btnCancelBatch.addEventListener('click', () => setEditorMode('list'));

  els.btnApplyBatch.addEventListener('click', () => {
    const lines = els.textareaBatch.value
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      showToast('请至少输入一行选项');
      return;
    }

    const wheel = getActiveWheel();
    const existingCooldownMap = new Map();
    for (const it of wheel.items) {
      if (isItemOnCooldown(it, currentTodayKey)) {
        existingCooldownMap.set(it.label.trim(), it.cooldownUntil);
      }
    }

    const nextItems = lines.map((line) => {
      const m = line.match(/^(.*?)\s*\*\s*(\d+(?:\.\d+)?|\.\d+)\s*$/);
      if (m && m[1].trim()) {
        const label = m[1].trim().slice(0, 32);
        return {
          id: makeId('opt'),
          label,
          weight: normalizeWeight(parseFloat(m[2]), 1),
          excluded: false,
          cooldownUntil: existingCooldownMap.get(label) || null
        };
      }
      const label = line.slice(0, 32);
      return {
        id: makeId('opt'),
        label,
        weight: 1,
        excluded: false,
        cooldownUntil: existingCooldownMap.get(label) || null
      };
    });

    wheel.items = nextItems;
    onWheelDataChanged(true);
    setEditorMode('list');
    showToast(`已应用 ${nextItems.length} 个选项`);
  });

  els.btnShuffle.addEventListener('click', () => {
    const wheel = getActiveWheel();
    for (let i = wheel.items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [wheel.items[i], wheel.items[j]] = [wheel.items[j], wheel.items[i]];
    }
    onWheelDataChanged(true);
    showToast('已随机打乱选项顺序');
  });

  els.btnResetWeights.addEventListener('click', () => {
    const wheel = getActiveWheel();
    wheel.items.forEach((it) => {
      it.weight = 1;
    });
    onWheelDataChanged(true);
    showToast('已将全部权重重置为 ×1');
  });

  els.btnClearOptions.addEventListener('click', () => {
    const wheel = getActiveWheel();
    if (wheel.items.length === 0) return;
    wheel.items = [];
    onWheelDataChanged(true);
    showToast('已清空当前转盘选项');
  });

  function resetClearMealsBtn() {
    if (clearMealsConfirmTimer) {
      clearTimeout(clearMealsConfirmTimer);
      clearMealsConfirmTimer = null;
    }
    els.btnClearMeals.textContent = '清空饮食表';
    els.btnClearMeals.dataset.confirming = 'false';
  }

  els.btnClearMeals.addEventListener('click', () => {
    if (Object.keys(state.mealLog).length === 0) return;
    if (els.btnClearMeals.dataset.confirming === 'true') {
      state.mealLog = {};
      saveState();
      resetClearMealsBtn();
      renderMealLog();
      showToast('已清空饮食记录表');
    } else {
      els.btnClearMeals.dataset.confirming = 'true';
      els.btnClearMeals.textContent = '确认清空？';
      clearMealsConfirmTimer = setTimeout(resetClearMealsBtn, 3000);
    }
  });

  els.btnClearHistory.addEventListener('click', () => {
    if (state.history.length === 0) return;
    state.history = [];
    saveState();
    renderHistory();
    showToast('已清空抽签记录');
  });

  // =========================================================
  // 数据备份与迁移（导出 / 复制 / 导入 JSON）
  // =========================================================
  function buildBackupPayload() {
    return {
      format: 'decision-wheel-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      theme,
      isMuted,
      state: {
        wheels: state.wheels.map((w) => ({
          id: w.id,
          emoji: w.emoji,
          name: w.name,
          builtin: w.builtin,
          mealMode: Boolean(w.mealMode),
          lastCooldownDays: clamp(Math.round(Number(w.lastCooldownDays) || 0), 0, MAX_COOLDOWN_DAYS),
          items: w.items.map((it) => ({
            id: it.id,
            label: it.label,
            weight: normalizeWeight(it.weight, 1),
            cooldownUntil: it.cooldownUntil || null
          }))
        })),
        activeWheelId: state.activeWheelId,
        history: state.history.slice(0, MAX_HISTORY),
        mealLog: state.mealLog
      }
    };
  }

  function openBackupModal() {
    els.textareaImportBackup.value = '';
    els.backupModal.hidden = false;
  }

  function closeBackupModal() {
    els.backupModal.hidden = true;
  }

  function applyImportedBackup(rawText) {
    let imported;
    try {
      imported = parseAndSanitizeBackup(rawText);
    } catch (err) {
      showToast(err.message || '导入失败，请检查备份格式');
      return;
    }
    state.wheels = imported.state.wheels;
    state.activeWheelId = imported.state.activeWheelId;
    state.history = imported.state.history;
    state.mealLog = imported.state.mealLog;
    if (imported.theme) applyTheme(imported.theme);
    if (typeof imported.isMuted === 'boolean') applyMuted(imported.isMuted);
    saveState();

    refreshSectors();
    renderStatus();
    renderTemplates();
    renderOptions();
    renderMealLog();
    renderHistory();
    syncMealModeUI();
    syncBatchTextarea();
    drawWheel();
    closeBackupModal();

    const mealDays = Object.keys(state.mealLog).length;
    showToast(`已导入 ${state.wheels.length} 个转盘，${mealDays} 天饮食记录`);
  }

  els.btnOpenBackup.addEventListener('click', openBackupModal);
  els.btnCloseBackupX.addEventListener('click', closeBackupModal);
  els.backupModal.addEventListener('click', (evt) => {
    if (evt.target === els.backupModal) closeBackupModal();
  });

  els.btnExportFile.addEventListener('click', () => {
    const json = JSON.stringify(buildBackupPayload(), null, 2);
    const filename = `决策大转盘备份-${getTodayKey()}.json`;
    try {
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`已导出 ${filename}`);
    } catch {
      els.textareaImportBackup.value = json;
      els.textareaImportBackup.select();
      showToast('当前环境不支持直接下载，已填入下方文本框');
    }
  });

  els.btnCopyBackup.addEventListener('click', async () => {
    const json = JSON.stringify(buildBackupPayload());
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(json);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const temp = document.createElement('textarea');
        temp.value = json;
        temp.setAttribute('readonly', '');
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        copied = document.execCommand('copy');
        temp.remove();
      } catch {
        copied = false;
      }
    }
    if (copied) {
      showToast('备份码已复制！到新版里粘贴导入即可');
    } else {
      els.textareaImportBackup.value = json;
      els.textareaImportBackup.focus();
      els.textareaImportBackup.select();
      showToast('请长按下方文本框全选并复制');
    }
  });

  els.btnImportFile.addEventListener('click', () => {
    els.inputImportFile.value = '';
    els.inputImportFile.click();
  });

  els.inputImportFile.addEventListener('change', () => {
    const file = els.inputImportFile.files && els.inputImportFile.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => applyImportedBackup(String(reader.result || ''));
    reader.onerror = () => showToast('读取备份文件失败');
    reader.readAsText(file, 'utf-8');
  });

  els.btnImportText.addEventListener('click', () => {
    const raw = els.textareaImportBackup.value.trim();
    if (!raw) {
      showToast('请先粘贴备份码');
      return;
    }
    applyImportedBackup(raw);
  });

  // 监听尺寸变化保持高清
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => resizeWheelCanvas());
    ro.observe(els.wheelWrapper);
  }
  window.addEventListener('resize', () => {
    resizeWheelCanvas();
    if (confettiRaf) resizeConfettiCanvas();
  });

  // 自然日切换自动检测（跨午夜/平板唤醒）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkDateRollover();
  });
  window.addEventListener('focus', checkDateRollover);
  setInterval(checkDateRollover, 60000);

  // 初始化
  renderTodayDate();
  applyTheme(theme);
  applyMuted(isMuted);
  refreshSectors();
  renderStatus();
  renderTemplates();
  renderOptions();
  renderMealLog();
  renderHistory();
  syncMealModeUI();
  resizeWheelCanvas();
  requestAnimationFrame(physicsStep);
})();
