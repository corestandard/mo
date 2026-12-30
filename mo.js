// ==UserScript==
// @name         모닥 온라인 자동화 v4.81
// @namespace    http://tampermonkey.net/
// @version      4.81
// @description  모닥 온라인 레이드/월보 분리 자동화 (단일 출동, 56초 합류 대기, 전투 참여/복귀, 포탈 보정, 낚시, 백그라운드 유지, 상점 등급/옵션별 판매, 강화/보관함 정비)
// @match        https://modakmmo.com/*
// @updateURL    https://raw.githubusercontent.com/corestandard/mo/refs/heads/main/mo.js
// @downloadURL  https://raw.githubusercontent.com/corestandard/mo/refs/heads/main/mo.js
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // 창이 최소화되거나 가려져도 게임과 봇이 계속 돌도록 하는 우회 코드.
    // 페이지에는 항상 보이는 상태로 알리고, 숨겨진 동안에는 Web Worker 틱이 rAF와 타이머를 대신 실행한다.
    (function keepAliveInBackground() {
        const realHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get.bind(document);
        const native = {
            raf: window.requestAnimationFrame.bind(window),
            caf: window.cancelAnimationFrame.bind(window),
            setTimeout: window.setTimeout.bind(window),
            clearTimeout: window.clearTimeout.bind(window),
            clearInterval: window.clearInterval.bind(window)
        };
        let worker;
        try {
            const code = 'let t; onmessage = e => { clearInterval(t); if (e.data) t = setInterval(() => postMessage(0), 33); };';
            worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
        } catch (e) {
            console.warn('백그라운드 유지 기능을 켤 수 없습니다:', e);
            return;
        }

        const frames = new Map();
        const timers = new Map();
        let seq = 1e9; // 네이티브 타이머 ID와 겹치지 않게 큰 값에서 시작

        const runFrame = (id, ts) => {
            const frame = frames.get(id);
            if (!frame) return;
            frames.delete(id);
            native.caf(frame.nativeId);
            frame.cb(ts);
        };
        window.requestAnimationFrame = cb => {
            const id = ++seq;
            frames.set(id, { cb, nativeId: native.raf(ts => runFrame(id, ts)) });
            return id;
        };
        window.cancelAnimationFrame = id => {
            const frame = frames.get(id);
            if (!frame) return native.caf(id);
            frames.delete(id);
            native.caf(frame.nativeId);
        };

        const runTimer = id => {
            const timer = timers.get(id);
            if (!timer) return;
            native.clearTimeout(timer.nativeId);
            if (timer.repeat) arm(id, timer);
            else timers.delete(id);
            timer.cb(...timer.args);
        };
        const arm = (id, timer) => {
            timer.due = performance.now() + timer.delay;
            timer.nativeId = native.setTimeout(runTimer, timer.delay, id);
        };
        const addTimer = (repeat, cb, delay, args) => {
            const id = ++seq;
            const timer = { cb, args, repeat, delay: Math.max(repeat ? 4 : 0, Number(delay) || 0) };
            timers.set(id, timer);
            arm(id, timer);
            return id;
        };
        const removeTimer = (id, fallback) => {
            const timer = timers.get(id);
            if (!timer) return fallback(id);
            timers.delete(id);
            native.clearTimeout(timer.nativeId);
        };
        const nativeSetInterval = window.setInterval.bind(window);
        window.setTimeout = (cb, delay, ...args) =>
            typeof cb === 'function' ? addTimer(false, cb, delay, args) : native.setTimeout(cb, delay, ...args);
        window.setInterval = (cb, delay, ...args) =>
            typeof cb === 'function' ? addTimer(true, cb, delay, args) : nativeSetInterval(cb, delay, ...args);
        window.clearTimeout = id => removeTimer(id, native.clearTimeout);
        window.clearInterval = id => removeTimer(id, native.clearInterval);

        // 콜백 하나에서 오류가 나도 나머지는 계속 실행
        const safely = fn => {
            try { fn(); } catch (e) { native.setTimeout(() => { throw e; }); }
        };
        worker.onmessage = () => {
            if (!realHidden()) return;
            const now = performance.now();
            for (const [id, timer] of [...timers]) {
                if (timer.due <= now) safely(() => runTimer(id));
            }
            for (const id of [...frames.keys()]) safely(() => runFrame(id, now));
        };

        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
        window.addEventListener('visibilitychange', e => {
            e.stopImmediatePropagation();
            worker.postMessage(realHidden());
        }, true);
        worker.postMessage(realHidden());
    })();

    function formatTimeNow() {
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        const ss = String(now.getSeconds()).padStart(2, '0');
        return `[${hh}:${mm}:${ss}]`;
    }

    for (const method of ['log', 'warn', 'error']) {
        const orig = console[method].bind(console);
        console[method] = (...args) => {
            const prefix = formatTimeNow();
            if (typeof args[0] === 'string') {
                orig(`${prefix} ${args[0]}`, ...args.slice(1));
            } else {
                orig(prefix, ...args);
            }
        };
    }

    const BOT_VERSION = "4.81";
    const DEBUG_HELPERS = false;
    const WRONG_PANEL_SELECTOR = 'section.job-panel, [aria-labelledby="promotion-title"], section.shop-panel, .dialogue-box';
    const ALL_WRONG_NPC_SELECTORS = `section.storage-panel, ${WRONG_PANEL_SELECTOR}, button[aria-label="강화소 닫기"]`;
    const NON_REFORGE_WRONG_SELECTORS = `section.storage-panel, ${WRONG_PANEL_SELECTOR}`;
    const CAMP_ORDER = [
        "모닥마을",
        "붉은숲 외곽",
        "그늘숲",
        "망자의 묘지",
        "잊혀진 고성",
        "뼈바람 협곡",
        "붉은숲 피난처",
        "고요한 숲길",
        "모닥섬 선착장",
        "난파선 해변",
        "해안 마을",
        "성하 들녘",
        "왕성"
    ];

    // 💡 [전체 캠프파이어 좌표 - 최신 맵 기준 갱신]
    const CAMPFIRES = {
        "모닥마을": { x: 317.50, y: 268.50 },
        "붉은숲 외곽": { x: -20.00, y: 567.25 },
        "그늘숲": { x: 347.50, y: 383.50 },
        "망자의 묘지": { x: 780.00, y: 374.81 },
        "잊혀진 고성": { x: 960.00, y: 237.25 },
        "뼈바람 협곡": { x: 145.00, y: 442.25 },
        "붉은숲 피난처": { x: 130.00, y: 632.25 },
        "고요한 숲길": { x: 357.50, y: 716.00 },
        "모닥섬 선착장": { x: 777.50, y: 487.25 },
        "난파선 해변": { x: 1125.00, y: 746.00 },
        "해안 마을": { x: 1362.50, y: 853.25 },
        "성하 들녘": { x: 1530.00, y: 933.25 },
        "왕성": { x: 1797.50, y: 848.25 }
    };

    const TOWN_SHOP = { x: 286.25, y: 221.63 };
    const TOWN_BLACKSMITH = { x: 247.50, y: 278.50 };
    const TOWN_STORAGE = { x: 283.75, y: 254.13 };

    // 💡 [레이드/월보 목록 (kind: 'raid' | 'boss')]
    const BOSS_TARGETS = {
        14: { kind: "raid", map: "해안 마을", x: 1327.50, y: 833.25, name: "초거대 공성병기" },
        10: { kind: "raid", map: "고요한 숲길", x: 307.50, y: 731.00, name: "숲길의 두 사슴" },
        1:  { kind: "raid", map: "망국의 병기창", x: 1128.75, y: 310.38, name: "망국의 마도병기" },
        0:  { kind: "boss", map: "망국의 기록보관소", x: 851.25, y: 185.38, name: "악몽의 집합체" },
        2:  { kind: "boss", map: "잊혀진 고성", x: 830.00, y: 242.25, name: "망령 공성대장" },
        3:  { kind: "boss", map: "망자의 묘지", x: 780.00, y: 283.50, name: "공허의 해골마도사" },
        4:  { kind: "boss", map: "평원", x: 538.12, y: 327.25, name: "고대 점액군주" },
        5:  { kind: "boss", map: "황야", x: 620.00, y: 451.00, name: "태양가시 거수" },
        6:  { kind: "boss", map: "그늘숲", x: 221.88, y: 407.25, name: "스컬 워로드" },
        7:  { kind: "boss", map: "뼈바람 협곡", x: 197.50, y: 448.50, name: "뼈바람 포식자" },
        8:  { kind: "boss", map: "수호자의 안식처", x: 225.00, y: 567.25, name: "뒤틀린 태초목" },
        9:  { kind: "boss", map: "붉은숲 피난처", x: 62.50, y: 648.50, name: "붉은송곳니 우두머리" },
        11: { kind: "boss", map: "난파선 해변", x: 990.00, y: 756.00, name: "파도파괴자" },
        12: { kind: "boss", map: "해적의 본거지", x: 885.00, y: 656.00, name: "선장 큐알" },
        13: { kind: "boss", map: "잿빛 들판", x: 1505.00, y: 744.50, name: "철갑 채굴기" }
    };

    const BOSS_ENTRIES = Object.entries(BOSS_TARGETS).map(([idx, info]) => [Number(idx), info]);
    const RAID_ENTRIES = BOSS_ENTRIES.filter(([_, info]) => info.kind === "raid");
    const WORLD_BOSS_ENTRIES = BOSS_ENTRIES.filter(([_, info]) => info.kind === "boss");

    // 💡 [정시 월드레이드 출현 시간표 (KST)] — 시간 체크박스별 개별 제어 대상
    const SCHEDULED_BOSS_HOURS = {
        14: [3, 11, 20],  // 초거대 공성병기: 03:00, 11:00, 20:00
        10: [4, 12, 21],  // 숲길의 두 사슴: 04:00, 12:00, 21:00
        1:  [5, 13, 22]   // 망국의 마도병기: 05:00, 13:00, 22:00
    };

    const bossSchedCache = new Map();
    function getBossScheduleEnabled(bossIndex, hour) {
        const idx = Number(bossIndex);
        const h = Number(hour);
        const key = `${idx}_${h}`;
        if (bossSchedCache.has(key)) return bossSchedCache.get(key);
        const saved = localStorage.getItem(`modak_boss_sched_${key}`);
        const val = saved !== null ? saved === 'true' : (h >= 8);
        bossSchedCache.set(key, val);
        return val;
    }

    function setBossScheduleEnabled(bossIndex, hour, enabled) {
        const idx = Number(bossIndex);
        const h = Number(hour);
        const val = Boolean(enabled);
        bossSchedCache.set(`${idx}_${h}`, val);
        localStorage.setItem(`modak_boss_sched_${idx}_${h}`, String(val));
    }

    function isScheduledBossAllowedNow(bossIndex) {
        const hours = SCHEDULED_BOSS_HOURS[Number(bossIndex)];
        if (!hours) return true;

        const now = new Date();
        const curTotalMin = now.getHours() * 60 + now.getMinutes();

        let matchedHour = null;
        for (const h of hours) {
            const targetMin = h * 60;
            let diff = Math.abs(curTotalMin - targetMin);
            if (diff > 720) diff = 1440 - diff;
            if (diff <= 15) {
                matchedHour = h;
                break;
            }
        }

        if (matchedHour !== null) {
            return getBossScheduleEnabled(bossIndex, matchedHour);
        }

        return hours.some(h => getBossScheduleEnabled(bossIndex, h));
    }

    const bossEnabledCache = new Map();
    function getBossEnabledStatus(bossIndex) {
        const idx = Number(bossIndex);
        if (bossEnabledCache.has(idx)) return bossEnabledCache.get(idx);
        const enabled = localStorage.getItem(`modak_boss_enabled_${idx}`) !== 'false';
        bossEnabledCache.set(idx, enabled);
        return enabled;
    }

    function setBossEnabledStatus(bossIndex, val) {
        const idx = Number(bossIndex);
        const enabled = Boolean(val);
        bossEnabledCache.set(idx, enabled);
        localStorage.setItem(`modak_boss_enabled_${idx}`, String(enabled));
    }

    // 💡 [레이드/월보 재출동 방지 쿨다운] 처치/복귀 후 5분간 동일 대상 잔상 재출동 차단
    const BOSS_COOLDOWN_UNTIL = new Map();
    function setBossCooldown(bossIndex, durationMs = 5 * 60 * 1000) {
        if (bossIndex === -1 || bossIndex === undefined || bossIndex === null) return;
        BOSS_COOLDOWN_UNTIL.set(Number(bossIndex), Date.now() + durationMs);
    }
    function isBossOnCooldown(bossIndex) {
        const until = BOSS_COOLDOWN_UNTIL.get(Number(bossIndex));
        if (!until) return false;
        if (Date.now() > until) {
            BOSS_COOLDOWN_UNTIL.delete(Number(bossIndex));
            return false;
        }
        return true;
    }

    function loadCustomHuntingGrounds() {
        try {
            const raw = localStorage.getItem('modak_custom_grounds');
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function saveCustomHuntingGrounds(list) {
        localStorage.setItem('modak_custom_grounds', JSON.stringify(list));
    }

    // 💡 [월드맵 맵 간 연결 그래프 데이터 - 최신 좌표 반영]
    const MAP_EDGES = {
        "모닥마을": [
            { to: "평원", portal: { x: 372.50, y: 283.50 } }
        ],
        "붉은숲 외곽": [
            { to: "붉은숲 피난처", portal: { x: 57.50, y: 606.00 } },
            { to: "뼈바람 협곡", portal: { x: 60.00, y: 527.25 } }
        ],
        "평원": [
            { to: "모닥마을", portal: { x: 387.50, y: 291.00 } },
            { to: "그늘숲", portal: { x: 382.50, y: 366.00 } },
            { to: "황야", portal: { x: 532.50, y: 363.50 } }
        ],
        "그늘숲": [
            { to: "뼈바람 협곡", portal: { x: 157.50, y: 413.50 } },
            { to: "평원", portal: { x: 380.00, y: 367.25 } }
        ],
        "황야": [
            { to: "모닥섬 선착장", portal: { x: 692.50, y: 444.81 } },
            { to: "망자의 묘지", portal: { x: 692.50, y: 371.00 } },
            { to: "평원", portal: { x: 540.00, y: 367.25 } }
        ],
        "망자의 묘지": [
            { to: "황야", portal: { x: 707.50, y: 363.50 } },
            { to: "잊혀진 고성", portal: { x: 852.50, y: 291.00 } }
        ],
        "잊혀진 고성": [
            { to: "망국의 왕좌", portal: { x: 1012.50, y: 211.00 } },
            { to: "망자의 묘지", portal: { x: 866.25, y: 284.13 } },
            { to: "망국의 병기창", portal: { x: 1058.75, y: 261.63 } },
            { to: "망국의 기록보관소", portal: { x: 886.25, y: 200.38 } }
        ],
        "망국의 병기창": [
            { to: "잊혀진 고성", portal: { x: 1067.50, y: 266.00 } }
        ],
        "망국의 기록보관소": [
            { to: "잊혀진 고성", portal: { x: 876.25, y: 195.38 } }
        ],
        "뼈바람 협곡": [
            { to: "그늘숲", portal: { x: 152.50, y: 416.00 } },
            { to: "스컬킹의 전쟁요새", portal: { x: 275.00, y: 484.81 } },
            { to: "붉은숲 외곽", portal: { x: 62.50, y: 526.00 } },
            { to: "수호자의 안식처", portal: { x: 190.00, y: 539.75 } }
        ],
        "스컬킹의 전쟁요새": [
            { to: "뼈바람 협곡", portal: { x: 375.00, y: 477.25 } }
        ],
        "수호자의 안식처": [
            { to: "붉은숲 피난처", portal: { x: 222.50, y: 603.50 } },
            { to: "뼈바람 협곡", portal: { x: 192.50, y: 541.00 } }
        ],
        "붉은숲 피난처": [
            { to: "수호자의 안식처", portal: { x: 212.50, y: 611.00 } },
            { to: "붉은숲 외곽", portal: { x: 60.00, y: 607.25 } },
            { to: "고요한 숲길", portal: { x: 187.50, y: 696.00 } }
        ],
        "고요한 숲길": [
            { to: "붉은숲 피난처", portal: { x: 222.50, y: 713.50 } },
            { to: "숲의 심장", portal: { x: 375.00, y: 712.25 } }
        ],
        "숲의 심장": [
            { to: "고요한 숲길", portal: { x: 432.50, y: 683.50 } }
        ],
        "모닥섬 선착장": [
            { to: "황야", portal: { x: 702.50, y: 449.75 } },
            { to: "난파선 해변", portal: { x: 820.00, y: 511.00 } }
        ],
        "난파선 해변": [
            { to: "해적의 본거지", portal: { x: 955.00, y: 718.50 } }
        ],
        "해적의 본거지": [
            { to: "난파선 해변", portal: { x: 942.50, y: 712.25 } },
            { to: "해안 마을", portal: { x: 872.50, y: 699.75 } }
        ],
        "해안 마을": [
            { to: "잿빛 들판", portal: { x: 1477.50, y: 830.75 } },
            { to: "성하 들녘", portal: { x: 1405.00, y: 910.75 } },
            { to: "해적의 본거지", portal: { x: 1332.50, y: 835.75 } }
        ],
        "성하 들녘": [
            { to: "해안 마을", portal: { x: 1412.50, y: 914.50 } },
            { to: "왕성", portal: { x: 1607.50, y: 895.75 } }
        ],
        "잿빛 들판": [
            { to: "해안 마을", portal: { x: 1485.00, y: 827.00 } },
            { to: "왕성", portal: { x: 1602.50, y: 813.25 } }
        ],
        "왕성": [
            { to: "공중전함 드레드", portal: { x: 1822.50, y: 855.75 } },
            { to: "잿빛 들판", portal: { x: 1610.00, y: 817.00 } },
            { to: "성하 들녘", portal: { x: 1615.00, y: 892.00 } }
        ],
        "공중전함 드레드": [
            { to: "왕성", portal: { x: 1672.50, y: 711.75 } }
        ]
    };

    const ALL_SELL_GRADES = ["노멀", "매직", "레어"];
    const ALL_BASE_QUALITIES = ["하급", "일반", "상급"];
    const SELL_OPTION_DEFS = [
        { key: "crit_chance", label: "치명타 점수", regex: /치명타\s*점수\s*\+\s*\d+/ },
        { key: "crit_damage", label: "치명타 피해량", regex: /치명타\s*피해량\s*\+\s*\d+\s*%/ },
        { key: "attack_speed", label: "공격속도", regex: /공격\s*속도\s*\+\s*\d+\s*%/ },
        { key: "skill_haste", label: "스킬 가속", regex: /스킬\s*가속\s*\+\s*\d+/ },
        { key: "evasion", label: "회피 점수", regex: /회피\s*점수\s*\+\s*\d+/ },
        { key: "hp", label: "HP", regex: /\bHP\s*\+\s*\d+/i },
        { key: "hp_regen", label: "초당 체력 회복", regex: /초당\s*체력\s*\+\s*\d+\s*회복/ },
        { key: "on_kill_hp", label: "적 처치 시 체력 회복", regex: /적\s*처치\s*시\s*체력\s*\+\s*\d+\s*회복/ },
        { key: "on_hit_hp", label: "기본 공격 적중 시 체력 회복", regex: /기본\s*공격\s*적중\s*시\s*체력\s*\+\s*\d+\s*회복/ },
        { key: "armor_pen", label: "방어관통", regex: /방어\s*관통\s*\+\s*\d+|방어관통\s*\+\s*\d+/ },
        { key: "bonus_atk", label: "추가 공격력", regex: /추가\s*공격력\s*\+\s*\d+/ }
    ];

    const SHOP_SELL_EXCLUDED_ITEMS = [
        "마도마 제타",
        "마력관 방패",
        "성채 수호인장",
        "왕국 지휘의 홀",
        "파쇄기의 과부하 축전기",
        "포대 조준구",
        "고목뿔 반지",
        "교차뿔 목걸이",
        "숲 사슴",
        "이끼뿔 지팡이",
        "밀물진주 반지",
        "선장의 항해 장화"
    ];

    function isShopSellExcludedItem(slot, headingText = "") {
        const slotName = getSlotItemName(slot);
        const combined = `${slotName} ${headingText}`.replace(/\s+/g, " ").trim();
        if (!combined) return false;
        return SHOP_SELL_EXCLUDED_ITEMS.some(exName => combined.includes(exName));
    }

    function loadStringArraySetting(storageKey, fallback) {
        try {
            const raw = localStorage.getItem(storageKey);
            if (raw === null) return [...fallback];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [...fallback];
        } catch (e) {
            return [...fallback];
        }
    }

    let isMasterBotEnabled = localStorage.getItem('modak_master_bot_enabled') !== 'false';
    let isFishingEnabled = false;
    let fishingRunToken = 0;
    let fishingSpot = null;
    let selectedHuntingGround = localStorage.getItem('modak_default_ground') || "";
    let isRaidHuntingEnabled = localStorage.getItem('modak_raid_hunt_enabled') !== 'false';
    let isBossHuntingEnabled = localStorage.getItem('modak_boss_hunt_enabled') !== 'false';
    let isShopSellEnabled = localStorage.getItem('modak_shop_sell_enabled') !== 'false';
    let isOptionSellEnabled = localStorage.getItem('modak_shop_option_sell_enabled') === 'true';
    let shopSellSlotThreshold = parseInt(localStorage.getItem('modak_shop_slot_threshold') ?? '50', 10);
    let shopCheckIntervalMin = parseInt(localStorage.getItem('modak_shop_check_interval') ?? '30', 10);
    let shopSellGrades = loadStringArraySetting('modak_shop_sell_grades', ALL_SELL_GRADES);
    let shopSellOptions = loadStringArraySetting('modak_shop_sell_options', []);
    let shopSellBaseQualities = loadStringArraySetting('modak_shop_base_qualities', []);
    let isStorageDepositEnabled = localStorage.getItem('modak_storage_deposit_enabled') !== 'false';
    let isAutoEnhanceEnabled = localStorage.getItem('modak_auto_enhance_enabled') !== 'false';
    let autoEnhanceTargetLevel = parseInt(localStorage.getItem('modak_auto_enhance_level') ?? '8', 10);
    let bossHuntStartHour = parseInt(localStorage.getItem('modak_boss_start_hour') ?? '0', 10);
    let bossHuntEndHour = parseInt(localStorage.getItem('modak_boss_end_hour') ?? '24', 10);

    let lastInventoryCheckTime = Date.now();
    let lastBagFullTriggerTime = 0;
    let isBagFullPending = false;
    let maintenancePauseUntil = 0;

    // 💡 월드 랠리 상태 추적 (중복 클릭 방지 & 복귀 처리)
    let isReturningViaRally = false;
    const joinedRallyBosses = new Set();
    // 💡 출현 예고(60초 전) 감지 시각 기록 — 전투 합류 시 56초 경과 대기용
    const bossSpawnNoticeAt = new Map();
    const RALLY_JOIN_WAIT_AFTER_NOTICE_MS = 56000;

    // 💡 실행/상태 공통 변수
    let runToken = 0;
    let isEngagingBoss = false;
    let isReturning = false;
    let currentBossIndex = -1;
    let isHandlingDeath = false;
    let isUiCollapsed = false;
    const defeatedBosses = new Set();
    let onBossKilledForTimer = () => {}; // 보스 타이머 UI가 생성되면 교체됨

    let lastRallyScanBoss = "";

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const randomSleep = (minMs, maxMs) => new Promise(r => setTimeout(r, Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs));
    const isDead = () => Boolean(document.querySelector('div.death-overlay'));

    function resetRunState() {
        runToken++;
        isEngagingBoss = false;
        isReturning = false;
    }

    const isAborted = (token, bossIdx = -1) =>
        !isMasterBotEnabled || token !== runToken || isHandlingDeath || (bossIdx !== -1 && defeatedBosses.has(bossIdx));

    const isBossActive = (index) => index !== -1 && !defeatedBosses.has(index) && !isBossOnCooldown(index);
    const hasActiveBoss = () => isBossActive(currentBossIndex);

    function isCurrentTimeInBossRange() {
        const cur = new Date().getHours();
        if (bossHuntStartHour === bossHuntEndHour) return true;
        if (bossHuntStartHour < bossHuntEndHour) return cur >= bossHuntStartHour && cur < bossHuntEndHour;
        return cur >= bossHuntStartHour || cur < bossHuntEndHour;
    }

    function shouldEngageBoss(bossIndex, logReason = false) {
        if (!isMasterBotEnabled) return false;
        const target = BOSS_TARGETS[bossIndex];
        const bossName = target?.name || "대상";
        if (!target) return false;

        if (target.kind === "raid") {
            if (!isRaidHuntingEnabled) {
                if (logReason) console.log(`⏭️ [출동 스킵: 레이드 자동 사냥 OFF] [${bossIndex}] ${bossName}`);
                return false;
            }
            if (!isScheduledBossAllowedNow(bossIndex)) {
                if (logReason) console.log(`⏰ [정시 레이드 시간 미체크] [${bossIndex}] ${bossName}`);
                return false;
            }
            return true;
        }

        if (!getBossEnabledStatus(bossIndex)) {
            if (logReason) console.log(`⏭️ [출동 스킵: 월보 OFF] [${bossIndex}] ${bossName}`);
            return false;
        }
        if (!isBossHuntingEnabled) {
            if (logReason) console.log(`⏭️ [출동 스킵: 보스 자동 사냥 OFF] [${bossIndex}] ${bossName}`);
            return false;
        }
        if (!isCurrentTimeInBossRange()) {
            if (logReason) console.log(`⏰ [출동 스킵: 사냥 시간대 밖] [${bossIndex}] ${bossName} (현재 ${new Date().getHours()}시 / 설정 ${bossHuntStartHour}~${bossHuntEndHour}시)`);
            return false;
        }
        return true;
    }

    // 💡 [표준 키보드 이벤트 발생기]
    function fireKey(type, keyChar) {
        let init;
        if (keyChar.toLowerCase() === 'escape') {
            init = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27 };
        } else {
            const k = keyChar.toLowerCase();
            const up = k.toUpperCase();
            init = {
                key: k,
                code: 'Key' + up,
                keyCode: up.charCodeAt(0),
                which: up.charCodeAt(0)
            };
        }
        document.dispatchEvent(new KeyboardEvent(type, { ...init, bubbles: true }));
    }

    function simulateKey(keyChar, duration = 100) {
        fireKey('keydown', keyChar);
        setTimeout(() => fireKey('keyup', keyChar), duration);
    }

    function forceClickElement(el) {
        if (!el) return;
        try {
            if (window.focus) window.focus();
            el.focus?.();
            const opts = { bubbles: true, cancelable: true, view: window };
            el.dispatchEvent(new PointerEvent('pointerdown', opts));
            el.dispatchEvent(new MouseEvent('mousedown', opts));
            el.dispatchEvent(new PointerEvent('pointerup', opts));
            el.dispatchEvent(new MouseEvent('mouseup', opts));
            el.click();
        } catch (e) {
            el.click();
        }
    }

    // 💡 [전리품 채팅 로그 판별기] 일반 필드 드롭과 분리
    function isBossLootFeedItem(node) {
        if (!node?.classList?.contains('is-loot')) return false;
        const textEl = node.querySelector('.chat-msg-text');
        if (!textEl) return false;
        return /^전리품\b/.test((textEl.textContent || '').trim());
    }

    function getAutoHuntButton() {
        return document.querySelector('button.quick-action-slot[aria-label="자동 사냥"]');
    }
    function isAutoHuntingActive() {
        const btn = getAutoHuntButton();
        if (!btn) return false;
        return btn.getAttribute('aria-pressed') === 'true' || btn.classList.contains('is-active');
    }
    async function setAutoHunting(enable) {
        if (isAutoHuntingActive() === enable) return;
        const btn = getAutoHuntButton();
        if (btn) forceClickElement(btn);
        else simulateKey('z');

        const start = Date.now();
        while (Date.now() - start < 1500) {
            await sleep(100);
            if (isAutoHuntingActive() === enable) return;
        }
    }

    async function ensureAutoHuntingAfterRally(contextLabel = "") {
        if (isFishingEnabled && contextLabel === "돌아가기") {
            await setAutoHunting(false);
            return;
        }
        if (!isMasterBotEnabled || isHandlingDeath || isDead()) return;
        if (!isAutoHuntingActive()) {
            console.log(`⚔️ [자동 사냥 ON] ${contextLabel ? `${contextLabel} 후 ` : ''}자동 사냥이 꺼져 있어 활성화합니다.`);
            await setAutoHunting(true);
        }
    }

    // 💡 [월드 랠리(전투 참여 / 돌아가기) 버튼 제어기]
    function getRallyCards() {
        if (!document.querySelector('.world-rally-slot button.world-rally-card')) return [];
        return Array.from(document.querySelectorAll('.world-rally-slot button.world-rally-card')).filter(
            card => !card.disabled && !card.hasAttribute('disabled') && card.getAttribute('aria-disabled') !== 'true'
        );
    }

    function getWorldRallyReturnButton() {
        if (isDead()) return null;

        const cards = getRallyCards();
        for (let i = 0; i < cards.length; i++) {
            const card = cards[i];
            const caption = (card.querySelector('.world-rally-caption strong')?.textContent || "").trim();
            if (caption.includes("돌아가기")) {
                return card;
            }
        }
        return null;
    }

    function getWorldRallyJoinButton(bossName = "") {
        const cards = getRallyCards();
        if (cards.length === 0) return null;
        for (let i = 0; i < cards.length; i++) {
            const card = cards[i];
            const joinLabel = card.querySelector('.world-rally-join-label');
            const labelText = (joinLabel ? joinLabel.textContent : card.textContent || "").trim();
            const caption = (card.querySelector('.world-rally-caption strong')?.textContent || "").trim();
            if (caption.includes("돌아가기")) continue;

            const isJoinCard = card.classList.contains('is-join') || labelText.includes("전투 참여") || labelText.includes("전투 합류");
            if (!isJoinCard) continue;

            if (!bossName || caption.includes(bossName)) {
                return { button: card, bossName: caption };
            }
        }
        return null;
    }

    // 💡 출현 예고(60초 전) 이후 56초(출현 약 4초 전)가 될 때까지 대기
    async function waitUntilRallyJoinWindow(bossIndex, token = runToken) {
        const noticeAt = bossSpawnNoticeAt.get(Number(bossIndex));
        if (!noticeAt) return true;

        const targetJoinTime = noticeAt + RALLY_JOIN_WAIT_AFTER_NOTICE_MS;
        const remainMs = targetJoinTime - Date.now();
        if (remainMs <= 0) return true;

        console.log(`⏳ [합류 대기] '${BOSS_TARGETS[bossIndex]?.name || "대상"}' 출현 약 4초 전(${(remainMs / 1000).toFixed(1)}초 후)에 전투 합류를 실행합니다.`);
        let lastLogSec = Math.ceil(remainMs / 1000);

        while (Date.now() < targetJoinTime) {
            if (isAborted(token, bossIndex)) return false;
            const leftMs = targetJoinTime - Date.now();
            const leftSec = Math.max(0, Math.ceil(leftMs / 1000));
            if (leftSec > 0 && leftSec !== lastLogSec && leftSec % 10 === 0) {
                lastLogSec = leftSec;
                console.log(`  -> [합류 카운트다운] '${BOSS_TARGETS[bossIndex]?.name || "대상"}' 합류까지 약 ${leftSec}초 남음...`);
            }
            await sleep(Math.min(250, Math.max(50, leftMs)));
        }
        return true;
    }

    // 1. 전투 참여(예고 시 56초 대기 후) -> 해당 맵 도착 및 돌아가기 카드 전환 확인 -> 자동 사냥 ON
    async function tryJoinBossViaRally(bossIndex, token = runToken) {
        const targetInfo = BOSS_TARGETS[bossIndex];
        if (!targetInfo) return false;
        if (isBossOnCooldown(bossIndex) || defeatedBosses.has(bossIndex)) return false;

        const hasNotice = bossSpawnNoticeAt.has(Number(bossIndex));
        let rally = getWorldRallyJoinButton(targetInfo.name);

        if (hasNotice) {
            const windowOk = await waitUntilRallyJoinWindow(bossIndex, token);
            if (!windowOk || isAborted(token, bossIndex)) return false;

            const appearWaitStart = Date.now();
            while (!rally && Date.now() - appearWaitStart < 8000) {
                if (isAborted(token, bossIndex)) return false;
                rally = getWorldRallyJoinButton(targetInfo.name);
                if (rally) break;
                await sleep(200);
            }
        }

        if (!rally) return false;

        await setAutoHunting(false);

        for (let attempt = 1; attempt <= 3; attempt++) {
            if (isAborted(token, bossIndex)) return false;
            rally = getWorldRallyJoinButton(targetInfo.name);
            if (!rally) return false;

            const beforePos = getCoords();
            console.log(`⚡ [월드 랠리 합류] '${targetInfo.name}' 전투 참여 버튼 클릭 (${attempt}/3)`);
            await closeStorageAndWrongPanels();
            forceClickElement(rally.button);

            const waitStart = Date.now();
            while (Date.now() - waitStart < 6000) {
                if (isAborted(token, bossIndex)) return false;
                const curMap = getCurrentMapName();
                const curPos = getCoords();
                const movedDist = (beforePos && curPos) ? Math.hypot(curPos.x - beforePos.x, curPos.y - beforePos.y) : 0;
                const hasReturnCard = !!getWorldRallyReturnButton();

                if (curMap.includes(targetInfo.map) && (movedDist > 8 || hasReturnCard || !getWorldRallyJoinButton(targetInfo.name))) {
                    await randomSleep(250, 400);
                    joinedRallyBosses.add(bossIndex);
                    bossSpawnNoticeAt.delete(Number(bossIndex));
                    console.log(`🎯 [맵 도착 확인] '${targetInfo.map}' 진입 완료 — 자동 사냥을 점검합니다.`);
                    await ensureAutoHuntingAfterRally(`'${targetInfo.name}' 전투 참여`);
                    return true;
                }
                await sleep(150);
            }
            await sleep(300);
        }
        return false;
    }

    // 2. 사냥 중에는 처치 확정('공략 성공!' 소식 또는 '전리품 ') 시까지 자동 사냥 유지
    async function huntBossAndLoot(token = runToken, timeoutSec = 300) {
        await setAutoHunting(true);
        const startTime = Date.now();

        while (Date.now() - startTime < timeoutSec * 1000) {
            await sleep(500);
            if (!isMasterBotEnabled || token !== runToken || isHandlingDeath || isDead()) return;

            if (defeatedBosses.has(currentBossIndex)) {
                await randomSleep(300, 500);
                return;
            }
        }

        setBossCooldown(currentBossIndex);
    }

    async function tryReturnViaRally() {
        if (!isMasterBotEnabled || isReturningViaRally) return false;
        isReturningViaRally = true;
        try {
            const returnBtn = getWorldRallyReturnButton();
            if (!returnBtn) {
                return false;
            }

            const prevMap = getCurrentMapName();
            const prevPos = getCoords();
            console.log(`↩️ [월드 랠리 복귀] '돌아가기' 버튼 감지 — 직전 위치로 복귀를 실행합니다.`);
            await closeStorageAndWrongPanels();

            for (let attempt = 1; attempt <= 3; attempt++) {
                if (!isMasterBotEnabled || isHandlingDeath) return false;
                const btn = getWorldRallyReturnButton();
                if (!btn) break;

                forceClickElement(btn);
                const waitStart = Date.now();
                while (Date.now() - waitStart < 4000) {
                    if (!isMasterBotEnabled || isHandlingDeath) return false;
                    const curMap = getCurrentMapName();
                    const curPos = getCoords();
                    const movedDist = (prevPos && curPos) ? Math.hypot(curPos.x - prevPos.x, curPos.y - prevPos.y) : 0;

                    // 클릭 직후에는 버튼이 잠시 비활성화되므로, 사라짐 판정은 2초 뒤부터 인정
                    if ((curMap && curMap !== prevMap) || movedDist > 12 || (!getWorldRallyReturnButton() && Date.now() - waitStart > 2000)) {
                        await randomSleep(300, 500);
                        console.log(`✅ [월드 랠리 복귀 완료] 현재 위치: '${curMap}'`);
                        await ensureAutoHuntingAfterRally("돌아가기");
                        return true;
                    }
                    await sleep(150);
                }
            }
            return false;
        } finally {
            isReturningViaRally = false;
        }
    }

    function scheduleRallyReturn() {
        if (!isMasterBotEnabled || isHandlingDeath || isReturningViaRally) return;
        setTimeout(async () => {
            if (!isMasterBotEnabled || isHandlingDeath || isReturningViaRally) return;
            if (getWorldRallyReturnButton()) {
                await tryReturnViaRally();
            }
        }, 1500);
    }

    let lastMinimapExpandClick = 0;
    let cachedMinimapSvg = null;
    let cachedPlayerDot = null;

    function getCoords(useCache = false) {
        const minimapBtn = document.getElementById('hud-minimap-row');
        if (minimapBtn && minimapBtn.getAttribute('aria-expanded') === 'false') {
            cachedMinimapSvg = null;
            cachedPlayerDot = null;
            if (Date.now() - lastMinimapExpandClick > 800) {
                lastMinimapExpandClick = Date.now();
                console.log("🗺️ [미니맵 자동 펼침] 미니맵이 접혀 있어 자동으로 엽니다.");
                forceClickElement(minimapBtn);
            }
            return null;
        }

        if (!useCache || !cachedMinimapSvg?.isConnected) {
            cachedMinimapSvg = document.querySelector('svg.hud-minimap-image');
            cachedPlayerDot = cachedMinimapSvg?.querySelector('circle.map-player-dot') || null;
        } else if (cachedPlayerDot && !cachedPlayerDot.isConnected) {
            cachedPlayerDot = cachedMinimapSvg.querySelector('circle.map-player-dot') || null;
        }

        const svg = cachedMinimapSvg;
        if (!svg) return null;

        if (cachedPlayerDot) {
            const cx = parseFloat(cachedPlayerDot.getAttribute('cx'));
            const cy = parseFloat(cachedPlayerDot.getAttribute('cy'));
            if (!Number.isNaN(cx) && !Number.isNaN(cy)) {
                return { x: cx, y: cy };
            }
        }

        const viewBox = svg.getAttribute('viewBox');
        if (!viewBox) return null;
        const [vx, vy, vw, vh] = viewBox.split(' ').map(Number);

        const calibratedX = vx + (vw - 150) / 2;
        const calibratedY = vy + (vh - 112.5) / 2;

        return { x: calibratedX, y: calibratedY };
    }

    function getCurrentMapName() {
        const mapNameEl = document.getElementsByClassName("panel-list-name")[0];
        if (!mapNameEl) return "";
        return (mapNameEl.textContent || "").replace(/\(.*?\)/g, '').trim();
    }

    function isAtSelectedHuntingGround(target) {
        if (!target) return true;
        const curMap = getCurrentMapName();
        if (!curMap || curMap !== target.map) return false;
        const pos = getCoords();
        if (!pos) return true;
        const dist = Math.hypot(pos.x - target.x, pos.y - target.y);
        return dist <= 35.0;
    }

    async function waitForMap(expectedName, timeoutSec = 15, token = runToken, ignoreDeath = false) {
        console.log(`  -> [맵 전환 대기] '${expectedName}' 확인 중 (최대 ${timeoutSec}초)`);
        const startTime = Date.now();
        while (Date.now() - startTime < timeoutSec * 1000) {
            if (!isMasterBotEnabled || token !== runToken || (!ignoreDeath && isHandlingDeath)) return false;
            const cur = getCurrentMapName();
            if (cur.includes(expectedName)) {
                await randomSleep(250, 400);
                return true;
            }
            await sleep(150);
        }
        return false;
    }

    async function closeStorageAndWrongPanels() {
        if (document.querySelector('section.storage-panel')) {
            const closeBtn = document.querySelector('button[aria-label="보관함 닫기"]');
            if (closeBtn) forceClickElement(closeBtn);
            else simulateKey('Escape');
            await sleep(200);
            return;
        }
        const wrong = document.querySelector(`${WRONG_PANEL_SELECTOR}, button[aria-label="강화소 닫기"]`);
        if (wrong) {
            const closeBtn = wrong.matches?.('button')
                ? wrong
                : wrong.querySelector('button[data-gamepad-close], button[aria-label*="닫기"]');
            if (closeBtn) forceClickElement(closeBtn);
            else simulateKey('Escape');
            await sleep(200);
        }
    }

    async function closePanelBySelector(closeBtnSelector) {
        const closeBtn = document.querySelector(closeBtnSelector);
        if (closeBtn) forceClickElement(closeBtn);
        else simulateKey('Escape');
        await sleep(250);
        await closeStorageAndWrongPanels();
    }

    // 💡 연속 글라이딩 + 관성 예측 조기 브레이크 + 이동 중 랠리 버튼 즉시 전환 + 벽 막힘 안전장치
    async function glideToTarget(targetX, targetY, radiusX = 3.5, radiusY = 2.8, maxTimeoutSec = 20, token = runToken, watchBossIdx = -1) {
        console.log(`🧭 [글라이딩] (${targetX.toFixed(2)}, ${targetY.toFixed(2)}) 이동 시작`);
        const startTime = Date.now();
        let activeKeys = new Set();

        const updateKeys = (desiredKeys) => {
            const nextSet = new Set(desiredKeys);
            for (const k of activeKeys) {
                if (!nextSet.has(k)) fireKey('keyup', k);
            }
            for (const k of nextSet) {
                if (!activeKeys.has(k)) fireKey('keydown', k);
            }
            activeKeys = nextSet;
        };

        const stopAll = () => {
            for (const k of activeKeys) fireKey('keyup', k);
            activeKeys.clear();
        };

        let prevPos = null;
        let lastMoveProgressTime = Date.now();
        let minDist = Infinity;
        let lastDistImproveTime = Date.now();
        let lastRallyCheckTime = 0;

        try {
            while (Date.now() - startTime < maxTimeoutSec * 1000) {
                if (!isMasterBotEnabled || token !== runToken || isHandlingDeath) return false;
                if (watchBossIdx !== -1 && defeatedBosses.has(watchBossIdx)) {
                    console.log(`  -> [이동 중단] 목표 대상([${watchBossIdx}])이 이미 처치되어 이동을 멈춥니다.`);
                    return false;
                }
                if (watchBossIdx !== -1 && !joinedRallyBosses.has(watchBossIdx) && Date.now() - lastRallyCheckTime >= 350) {
                    lastRallyCheckTime = Date.now();
                    const lateRally = getWorldRallyJoinButton(BOSS_TARGETS[watchBossIdx]?.name || "");
                    if (lateRally) {
                        stopAll();
                        console.log(`⚡ [이동 중 랠리 버튼 활성화] 도보/워프 이동을 즉시 중단하고 '전투 참여'로 전환합니다!`);
                        return "rally_ready";
                    }
                }

                const cur = getCoords(true);
                if (!cur) { await sleep(45); continue; }

                const velX = prevPos ? (cur.x - prevPos.x) : 0;
                const velY = prevPos ? (cur.y - prevPos.y) : 0;

                const predictedX = cur.x + velX * 1.2;
                const predictedY = cur.y + velY * 1.2;

                const diffX = targetX - cur.x;
                const diffY = targetY - cur.y;
                const absX = Math.abs(diffX);
                const absY = Math.abs(diffY);
                const curDist = Math.hypot(diffX, diffY);

                if (absX <= radiusX && absY <= radiusY) {
                    stopAll();
                    await sleep(60);
                    return true;
                }

                if (curDist < minDist - 0.5) {
                    minDist = curDist;
                    lastDistImproveTime = Date.now();
                } else if (Date.now() - lastDistImproveTime > 4200) {
                    stopAll();
                    console.warn(`  -> [조기 중단] 목표(${targetX.toFixed(1)}, ${targetY.toFixed(1)}) 접근 불가 (벽 막힘 또는 좌표 오류 의심)`);
                    return false;
                }

                if (Math.abs(targetX - predictedX) <= radiusX && Math.abs(targetY - predictedY) <= radiusY && activeKeys.size > 0) {
                    stopAll();
                    await sleep(100);
                    prevPos = getCoords(true);
                    continue;
                }

                if (absX <= 4.5 && absY <= 4.5 && Math.hypot(velX, velY) < 0.15) {
                    const nudgeKeys = [];
                    if (diffX > radiusX) nudgeKeys.push('d');
                    else if (diffX < -radiusX) nudgeKeys.push('a');
                    if (diffY > radiusY) nudgeKeys.push('s');
                    else if (diffY < -radiusY) nudgeKeys.push('w');

                    if (nudgeKeys.length === 0) return true;

                    for (const k of nudgeKeys) fireKey('keydown', k);
                    await sleep(110);
                    for (const k of nudgeKeys) fireKey('keyup', k);
                    await sleep(85);
                    prevPos = getCoords(true);
                    continue;
                }

                if (absX > 4.5 || absY > 4.5) {
                    if (prevPos) {
                        const distMoved = Math.hypot(velX, velY);
                        if (distMoved > 0.35) {
                            lastMoveProgressTime = Date.now();
                        } else if (Date.now() - lastMoveProgressTime > 900) {
                            stopAll();
                            const unstickKey = diffX > 0 ? 's' : 'w';
                            fireKey('keydown', unstickKey);
                            await sleep(220);
                            fireKey('keyup', unstickKey);
                            lastMoveProgressTime = Date.now();
                            lastDistImproveTime += 800;
                            prevPos = getCoords(true);
                            continue;
                        }
                    }
                }

                const desired = [];
                if (diffX > radiusX) desired.push('d');
                else if (diffX < -radiusX) desired.push('a');

                if (diffY > radiusY) desired.push('s');
                else if (diffY < -radiusY) desired.push('w');

                updateKeys(desired);
                prevPos = cur;
                await sleep(45);
            }
        } finally {
            stopAll();
        }
        return false;
    }

    // 💡 경유지 배열을 순서대로 통과한 뒤 최종 좌표로 이동
    async function glideAlongPath({ entryPath = [], goalX, goalY, goalRadiusX = 3.2, goalRadiusY = 2.5, goalTimeoutSec = 20, token = runToken, watchBossIdx = -1, shouldAbort = null }) {
        for (let i = 0; i < entryPath.length; i++) {
            const wp = entryPath[i];
            if (isAborted(token, watchBossIdx) || shouldAbort?.()) return false;
            if (entryPath.length > 1) {
                console.log(`  -> [경유지 ${i + 1}/${entryPath.length}] (${wp.x}, ${wp.y}) 통과 중...`);
            }
            const wpRes = await glideToTarget(wp.x, wp.y, 2.8, 2.3, 15, token, watchBossIdx);
            if (wpRes === "rally_ready") return "rally_ready";
            if (!wpRes) return false;
        }

        if (isAborted(token, watchBossIdx) || shouldAbort?.()) return false;
        return await glideToTarget(goalX, goalY, goalRadiusX, goalRadiusY, goalTimeoutSec, token, watchBossIdx);
    }

    function getMountButton() {
        return document.querySelector('.quick-action-grid button.quick-action-slot[aria-label="탑승"], .quick-action-grid button.quick-action-slot[aria-label="내리기"]') ||
               document.querySelector('button.quick-action-slot[title*="탑승"], button.quick-action-slot[title*="내리기"]');
    }

    function isCurrentlyMounted() {
        const btn = getMountButton();
        if (!btn) return false;
        return btn.getAttribute('aria-pressed') === 'true' ||
               btn.classList.contains('is-active') ||
               btn.getAttribute('aria-label') === '내리기';
    }

    async function ensureMount(maxRetries = 3, token = runToken) {
        if (isCurrentlyMounted()) return;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            if (isAborted(token)) return;

            const mountBtn = getMountButton();
            if (!mountBtn) simulateKey('r', 80);
            else forceClickElement(mountBtn);

            const waitStart = Date.now();
            while (Date.now() - waitStart < 900) {
                await sleep(80);
                if (isCurrentlyMounted()) {
                    await sleep(80);
                    return;
                }
            }
            simulateKey('Escape');
            await sleep(120);
        }
    }

    async function checkWaypointMenu(timeoutMs = 2500) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            if (document.getElementsByClassName("waypoint-destination").length > 0) return "campfire";

            if (document.querySelector('section.storage-panel')) {
                console.log("  -> [오작동 감지] 캠프파이어 대신 보관함이 열려 닫습니다.");
                await closeStorageAndWrongPanels();
                return "wrong_npc";
            }

            const wrong = document.querySelector(WRONG_PANEL_SELECTOR);
            if (wrong) {
                await closeStorageAndWrongPanels();
                return "wrong_npc";
            }
            await sleep(100);
        }
        return "none";
    }

    // 💡 캠프파이어 상호작용 (미세 이동 재시도 + 실패 시 1회 추가 재시도)
    async function interactWithLocalCampfire(token = runToken) {
        if (isAborted(token)) return false;
        const curMap = getCurrentMapName();
        const camp = CAMPFIRES[curMap];
        if (!camp) return false;

        console.log(`🔥 [캠프파이어 접근] ${curMap} 모닥불로 글라이딩...`);
        await setAutoHunting(false);
        await closeStorageAndWrongPanels();
        await ensureMount(3, token);

        const fireOffsets = [
            { dx: 0, dy: 0 },
            { dx: 1.2, dy: 0 },
            { dx: -1.2, dy: 0 },
            { dx: 0, dy: 1.2 },
            { dx: 0, dy: -1.2 },
            { dx: 1.5, dy: 1.2 }
        ];

        for (let round = 1; round <= 2; round++) {
            for (let attempt = 1; attempt <= 5; attempt++) {
                if (isAborted(token)) return false;

                const off = fireOffsets[(attempt - 1 + (round - 1) * 2) % fireOffsets.length];
                const goalX = camp.x + off.dx;
                const goalY = camp.y + off.dy;
                const rx = attempt === 1 && round === 1 ? 2.2 : 1.1;
                const ry = attempt === 1 && round === 1 ? 1.8 : 1.0;

                const arrived = await glideToTarget(goalX, goalY, rx, ry, 12, token);
                if (isAborted(token)) return false;
                if (!arrived) {
                    console.warn(`  -> [모닥불 근접 확인] ${curMap} 모닥불 주변에서 F키 메뉴 확인을 시도합니다.`);
                }
                await sleep(120);

                simulateKey('f');
                const res = await checkWaypointMenu(2000);

                if (res === "campfire") {
                    console.log(`🎉 [모닥불 열림] ${curMap} 웨이포인트 메뉴 오픈 성공`);
                    return true;
                } else if (res === "wrong_npc") {
                    console.log(`  -> [모닥불 재시도 ${round}-${attempt}] 미세 이동 (${off.dx >= 0 ? '+' : ''}${off.dx}, ${off.dy >= 0 ? '+' : ''}${off.dy}) 후 재시도합니다.`);
                    await sleep(150);
                } else {
                    await closeStorageAndWrongPanels();
                    simulateKey('Escape');
                    await sleep(220);
                    console.log(`  -> [모닥불 미세 재시도 ${round}-${attempt}] (${off.dx >= 0 ? '+' : ''}${off.dx}, ${off.dy >= 0 ? '+' : ''}${off.dy}) 위치에서 F키 재시도`);
                }
            }

            if (round === 1) {
                console.warn(`  -> [모닥불 1차 실패] ${curMap} 창 정리 후 캠프파이어 상호작용을 1회 추가 재시도합니다.`);
                await closeStorageAndWrongPanels();
                simulateKey('Escape');
                await sleep(300);
            }
        }

        console.warn(`  -> [모닥불 중단] ${curMap} 캠프파이어 상호작용에 최종 실패했습니다.`);
        return false;
    }

    const PATH_CACHE = new Map();
    function findPathBetweenMaps(startMap, targetMap) {
        if (startMap === targetMap) return [];
        const cacheKey = `${startMap}->${targetMap}`;
        if (PATH_CACHE.has(cacheKey)) return PATH_CACHE.get(cacheKey);

        const queue = [[startMap, []]];
        const visited = new Set([startMap]);

        while (queue.length > 0) {
            const [current, path] = queue.shift();
            const edges = MAP_EDGES[current] || [];

            for (const edge of edges) {
                if (edge.to === targetMap) {
                    const result = [...path, edge];
                    PATH_CACHE.set(cacheKey, result);
                    return result;
                }
                if (!visited.has(edge.to)) {
                    visited.add(edge.to);
                    queue.push([edge.to, [...path, edge]]);
                }
            }
        }
        PATH_CACHE.set(cacheKey, null);
        return null;
    }

    function findNearestCampRoute(mapName, direction = "from") {
        if (CAMPFIRES[mapName]) return { camp: mapName, path: [] };
        let bestCamp = null;
        let bestPath = null;
        for (const campMap of CAMP_ORDER) {
            const p = direction === "to"
                ? findPathBetweenMaps(mapName, campMap)
                : findPathBetweenMaps(campMap, mapName);
            if (p && (!bestPath || p.length < bestPath.length)) {
                bestPath = p;
                bestCamp = campMap;
            }
        }
        return bestPath ? { camp: bestCamp, path: bestPath } : null;
    }

    // 💡 포탈 이동 (경유지 선행 통과 후 X축 이동+F -> Y축 이동+F 순차 미세 보정)
    async function traversePortalStep(step, token = runToken, watchBossIdx = -1) {
        if (isAborted(token, watchBossIdx)) return false;

        await ensureMount(3, token);

        if (step.waypoints) {
            for (const wp of step.waypoints) {
                const wpOk = await glideToTarget(wp.x, wp.y, 2.5, 2.0, 15, token, watchBossIdx);
                if (wpOk === "rally_ready") return "rally_ready";
                if (!wpOk) return false;
            }
        }

        const axisMicroSteps = [
            { dx: 0, dy: 0 },
            { dx: 1.2, dy: 0 },
            { dx: 0, dy: 1.2 },
            { dx: -1.2, dy: 0 },
            { dx: 0, dy: -1.2 },
            { dx: 1.6, dy: 0 },
            { dx: 0, dy: 1.6 },
            { dx: -1.6, dy: 0 },
            { dx: 0, dy: -1.6 }
        ];

        const tryPressPortalKey = async () => {
            if (isAborted(token, watchBossIdx)) return false;
            if (getCurrentMapName().includes(step.to)) return true;

            simulateKey('f', 110);

            const waitStart = Date.now();
            while (Date.now() - waitStart < 1500) {
                if (isAborted(token, watchBossIdx)) return false;
                if (getCurrentMapName().includes(step.to)) {
                    await sleep(250);
                    return true;
                }
                await sleep(100);
            }
            return false;
        };

        let unreachableStreak = 0;

        for (let attempt = 1; attempt <= axisMicroSteps.length; attempt++) {
            if (isAborted(token, watchBossIdx)) return false;
            if (getCurrentMapName().includes(step.to)) return true;

            const off = axisMicroSteps[attempt - 1];
            const rx = attempt === 1 ? 1.8 : 1.1;
            const ry = attempt === 1 ? 1.6 : 1.0;

            const goalX = step.portal.x + off.dx;
            const goalY = step.portal.y + off.dy;

            // 1. X축 오프셋 이동 후 F 시도 (dx가 0인 단계는 중복 이동 생략)
            if (attempt === 1 || off.dx !== 0) {
                await ensureMount(3, token);
                const movedX = await glideToTarget(goalX, step.portal.y, rx, ry, 10, token, watchBossIdx);
                if (isAborted(token, watchBossIdx)) return false;
                if (movedX === "rally_ready") return "rally_ready";

                if (!movedX) {
                    unreachableStreak++;
                    if (unreachableStreak >= 2) {
                        console.warn(`  -> [포탈 중단] '${step.to}' 포탈 X축 좌표에 도달할 수 없어 이동을 중단합니다.`);
                        return false;
                    }
                } else {
                    unreachableStreak = 0;
                    await sleep(70);
                    if (await tryPressPortalKey()) return true;
                }
            }

            // 2. Y축 오프셋 적용 후 F 재시도 (dy가 0인 단계는 중복 이동 생략)
            if (off.dy !== 0) {
                await ensureMount(3, token);
                const movedY = await glideToTarget(goalX, goalY, rx, ry, 10, token, watchBossIdx);
                if (isAborted(token, watchBossIdx)) return false;
                if (movedY === "rally_ready") return "rally_ready";

                if (!movedY) {
                    unreachableStreak++;
                    if (unreachableStreak >= 2) {
                        console.warn(`  -> [포탈 중단] '${step.to}' 포탈 Y축 좌표에 도달할 수 없어 이동을 중단합니다.`);
                        return false;
                    }
                    continue;
                }

                unreachableStreak = 0;
                await sleep(70);
                if (await tryPressPortalKey()) return true;
            }

            console.log(`  -> [포탈 축 보정 ${attempt}/${axisMicroSteps.length}] '${step.to}' (dx:${off.dx}, dy:${off.dy}) X->Y 순차 F키 재시도 완료`);
        }

        return false;
    }

    async function walkSteps(steps, token, watchBossIdx) {
        for (const step of steps) {
            const ok = await traversePortalStep(step, token, watchBossIdx);
            if (ok === "rally_ready") return "rally_ready";
            if (!ok) return false;
        }
        return true;
    }

    // 💡 [스마트 라우팅 엔진 - 포탈 직행(2회 이하) vs 캠프파이어 워프 비용 비교]
    async function navigateToMap(targetMap, token = runToken, watchBossIdx = -1) {
        if (isAborted(token, watchBossIdx)) return false;

        await setAutoHunting(false);
        await closeStorageAndWrongPanels();

        if (isAborted(token, watchBossIdx)) return false;

        let curMap = getCurrentMapName();
        if (curMap === targetMap) return true;

        console.log(`🗺️ [스마트 라우팅 시작] '${curMap}' ➔ '${targetMap}'`);

        const walkPath = findPathBetweenMaps(curMap, targetMap);
        const startCampRoute = findNearestCampRoute(curMap, "to");
        const targetCampRoute = findNearestCampRoute(targetMap, "from");

        const walkCost = walkPath ? walkPath.length : Infinity;
        const warpCost = (startCampRoute && targetCampRoute)
            ? (startCampRoute.path.length + 1.2 + targetCampRoute.path.length)
            : Infinity;

        if (walkPath && (walkPath.length <= 2 || walkCost <= warpCost)) {
            console.log(`  -> [포탈 직행] 캠프파이어 없이 포탈 ${walkPath.length}회 경유로 최단 이동합니다.`);
            const walkOk = await walkSteps(walkPath, token, watchBossIdx);
            if (walkOk === "rally_ready" || walkOk) return walkOk;
            if (targetMap === "모닥마을") {
                console.log("  -> [포탈 직행 실패] 비상 마을 귀환(B)으로 전환합니다.");
                return await smartReturnTown(token);
            }
            return false;
        }

        console.log(`  -> [캠프파이어 워프] 원거리 이동 (도보 ${walkCost}회 vs 워프 경로)`);
        if (startCampRoute) {
            const campWalkOk = await walkSteps(startCampRoute.path, token, watchBossIdx);
            if (campWalkOk === "rally_ready") return "rally_ready";
            if (!campWalkOk) {
                if (targetMap === "모닥마을") {
                    console.log("  -> [캠프파이어 이동 실패] 비상 마을 귀환(B)으로 전환합니다.");
                    return await smartReturnTown(token);
                }
                return false;
            }
            curMap = getCurrentMapName();
        } else {
            console.log("  -> 캠프파이어 보유 맵 연결 실패. 비상 마을 귀환(B) 실행");
            const returned = await smartReturnTown(token);
            if (!returned) return false;
            curMap = getCurrentMapName();
        }

        if (isAborted(token, watchBossIdx)) return false;

        if (targetCampRoute) {
            const bestTargetCamp = targetCampRoute.camp;
            if (curMap !== bestTargetCamp) {
                const ok = await interactWithLocalCampfire(token);
                if (!ok) return false;

                const dests = Array.from(document.getElementsByClassName("waypoint-destination"));
                const matchedDest = dests.find(d => (d.textContent || "").replace(/\s+/g, "").includes(bestTargetCamp.replace(/\s+/g, "")));

                if (matchedDest) {
                    forceClickElement(matchedDest);
                    const transOk = await waitForMap(bestTargetCamp, 15, token);
                    if (!transOk) return false;
                } else {
                    return false;
                }
            }

            return await walkSteps(targetCampRoute.path, token, watchBossIdx);
        }

        return false;
    }

    // 💡 마을 NPC 공통 오픈 루프 (이동 -> F키 -> 패널/조건 확인 -> 오작동 창 닫고 재시도)
    async function openNpcPanel({ pos, label, closeSelector, checkReady, token, wrongSelector = ALL_WRONG_NPC_SELECTORS }) {
        await ensureMount(3, token);

        for (let attempt = 1; attempt <= 4; attempt++) {
            if (isAborted(token)) return null;

            const rx = attempt === 1 ? 2.0 : 1.2;
            const ry = attempt === 1 ? 1.6 : 1.1;

            await glideToTarget(pos.x, pos.y, rx, ry, 10.0, token);
            if (isAborted(token)) return null;
            await sleep(180);

            simulateKey('f');

            const openStart = Date.now();
            while (Date.now() - openStart < 2500) {
                const ready = checkReady();
                if (ready) {
                    console.log(`✅ [${label} 열림] (${attempt}차 시도 성공)`);
                    return ready;
                }

                if (document.querySelector(wrongSelector) ||
                    document.getElementsByClassName("waypoint-destination").length > 0) {
                    console.log(`  -> [${label} 오인식 ${attempt}/4] 다른 창이 열려 닫고 재시도합니다.`);
                    await closeStorageAndWrongPanels();
                    simulateKey('Escape');
                    break;
                }
                await sleep(150);
            }

            console.log(`  -> [${label} 재시도 ${attempt}/4] ${label} 좌표로 재접근합니다.`);
            await closePanelBySelector(closeSelector);
            await sleep(150);
        }

        console.log(`  -> [${label} 실패] 4회 시도 후에도 창을 열지 못했습니다.`);
        await closePanelBySelector(closeSelector);
        return null;
    }

    async function prepareTownNpcVisit(label, token) {
        const inTown = await navigateToMap("모닥마을", token);
        if (!inTown || inTown === "rally_ready") {
            console.log(`  -> [${label} 건너뜀] 모닥마을 이동 중단/실패`);
            return false;
        }
        return !isAborted(token);
    }

    async function toggleInventoryState(wantOpen, maxAttempts = 3) {
        const isInventoryOpen = () =>
            Boolean(document.querySelector('.equipment-inventory[aria-label*="가방"], .inventory-heading-count'));

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            if (isInventoryOpen() === wantOpen) return true;

            if (wantOpen) {
                if (window.focus) window.focus();
                document.body.focus?.();
                await sleep(150);
            }

            simulateKey('i', 120);

            const waitStart = Date.now();
            while (Date.now() - waitStart < (wantOpen ? 1000 : 900)) {
                if (isInventoryOpen() === wantOpen) return true;
                await sleep(100);
            }

            if (wantOpen) {
                console.log(`⚠️ [인벤토리 미반응] 재시도 중... (${attempt}/${maxAttempts})`);
            }
        }
        return isInventoryOpen() === wantOpen;
    }

    async function checkInventorySlotCount() {
        await closeStorageAndWrongPanels();

        if (!await toggleInventoryState(true, 3)) {
            console.log("❌ [인벤토리 오픈 실패] 슬롯 확인 건너뜀");
            return null;
        }
        console.log("🎒 [인벤토리 열림 확인]");
        await sleep(250);

        let count = null;
        const gridEl = document.querySelector('.equipment-inventory[aria-label*="가방"]');
        if (gridEl) {
            const match = (gridEl.getAttribute('aria-label') || '').match(/가방\s*(\d+)\s*\/\s*\d+/);
            if (match) count = parseInt(match[1], 10);
        }
        if (count === null) {
            const countSpan = document.querySelector('.inventory-heading-count');
            if (countSpan && countSpan.textContent) {
                const match = countSpan.textContent.match(/(\d+)\s*\/\s*\d+/);
                if (match) count = parseInt(match[1], 10);
            }
        }

        if (await toggleInventoryState(false, 3)) {
            console.log("🎒 [인벤토리 닫힘 확인 완료]");
        }

        lastInventoryCheckTime = Date.now();
        return count;
    }

    // 💡 [툴팁 옵션 및 베이스 스탯 판독기]
    function getSlotItemName(slot) {
        return (slot.querySelector('.item-icon')?.getAttribute('aria-label') || slot.getAttribute('aria-label') || '')
            .split(',')[0]
            .trim();
    }

    function getActiveItemDetails() {
        return document.querySelector('.inventory-tooltip-overlay .inventory-tooltip-column.is-selected .item-details') ||
               document.querySelector('.inventory-tooltip-overlay > .item-details');
    }

    function detectBaseStatQuality(detailsEl) {
        const baseEl = detailsEl?.querySelector('.item-stat-base');
        if (!baseEl) return null;
        const markEl = baseEl.querySelector('.item-stat-quality-mark');
        if (!markEl) return "일반";
        const markMeta = `${markEl.getAttribute('aria-label') || ''} ${markEl.getAttribute('title') || ''} ${markEl.textContent || ''}`;
        if (markMeta.includes("상급")) return "상급";
        if (markMeta.includes("하급")) return "하급";
        return "일반";
    }

    function dispatchHoverEvent(el, type, bubbles = true) {
        const r = el.getBoundingClientRect();
        const init = {
            bubbles,
            cancelable: true,
            view: window,
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2
        };
        el.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, init) : new MouseEvent(type, init));
    }

    async function clearSlotHover(slot) {
        if (!slot) return;
        const icon = slot.querySelector('.item-icon');
        for (const t of [icon, slot].filter(Boolean)) {
            dispatchHoverEvent(t, 'pointerout', true);
            dispatchHoverEvent(t, 'pointerleave', false);
            dispatchHoverEvent(t, 'mouseout', true);
            dispatchHoverEvent(t, 'mouseleave', false);
        }
        await sleep(140);
    }

    async function readSlotDetailsFromTooltip(slot, prevSig = '') {
        slot.scrollIntoView({ block: 'nearest' });
        await sleep(100);

        const expected = getSlotItemName(slot);
        const icon = slot.querySelector('.item-icon');
        for (const t of [slot, icon].filter(Boolean)) {
            dispatchHoverEvent(t, 'pointerover', true);
            dispatchHoverEvent(t, 'pointerenter', false);
            dispatchHoverEvent(t, 'mousemove', true);
            dispatchHoverEvent(t, 'mouseover', true);
            dispatchHoverEvent(t, 'mouseenter', false);
        }

        const deadline = Date.now() + 2200;
        const settleMs = 150;

        let lastHeading = '';
        let lastOptText = '';
        let lastQuality = null;
        let lastSig = '';
        let candidateSig = '';
        let candidateSince = 0;

        while (Date.now() < deadline) {
            const details = getActiveItemDetails();
            if (details) {
                lastHeading = (details.querySelector('.item-details-heading')?.textContent || '').replace(/\s+/g, ' ').trim();
                const statListText = details.querySelector('.item-stat-list')?.textContent || '';
                const effectText = details.querySelector('.item-tool-effect')?.textContent || '';
                lastOptText = `${statListText} ${effectText}`.replace(/\s+/g, ' ').trim();
                lastQuality = detectBaseStatQuality(details);
                lastSig = `${lastHeading} || ${lastQuality || ''} || ${lastOptText}`;

                const hasContent = Boolean(lastOptText) || Boolean(lastQuality);
                const isNewItem = lastSig && lastSig !== ' ||  || ' && lastSig !== prevSig;
                const nameMatches = !expected || lastHeading.includes(expected);

                if (isNewItem && nameMatches && hasContent) {
                    if (lastSig !== candidateSig) {
                        candidateSig = lastSig;
                        candidateSince = Date.now();
                    } else if (Date.now() - candidateSince >= settleMs) {
                        return { ok: true, heading: lastHeading, optText: lastOptText, quality: lastQuality, sig: lastSig };
                    }
                } else {
                    candidateSig = '';
                    candidateSince = 0;
                }
            }
            await sleep(40);
        }

        return { ok: false, heading: lastHeading, optText: lastOptText, quality: lastQuality, sig: candidateSig || prevSig };
    }

    async function clickConfirmSaleButton() {
        let selectSellBtn = null;
        const selectStart = Date.now();
        while (Date.now() - selectStart < 3500) {
            const found = Array.from(document.querySelectorAll('section.shop-panel button')).find(
                b => (b.textContent || "").includes("선택 판매")
            );
            if (found && !found.disabled && !found.hasAttribute('disabled')) {
                selectSellBtn = found;
                break;
            }
            await sleep(200);
        }

        if (!selectSellBtn) return false;

        forceClickElement(selectSellBtn);
        await randomSleep(700, 1000);

        const confirmBtn = Array.from(document.querySelectorAll('button')).find(
            b => b !== selectSellBtn &&
                 (b.textContent || "").trim() === "판매하기" &&
                 !b.disabled &&
                 !b.hasAttribute('disabled')
        );
        if (confirmBtn) {
            forceClickElement(confirmBtn);
            await randomSleep(1500, 2000);
            return true;
        }

        console.log("  -> [상점 경고] '판매하기' 최종 확인 버튼을 찾지 못했습니다.");
        return false;
    }

    // 💡 모닥마을 상점 판매 루틴 (등급 일괄 판매 + 옵션/베이스 스탯 OR 선택 판매)
    async function visitShopAndSellItems(token = runToken) {
        const activeOptionDefs = SELL_OPTION_DEFS.filter(def => shopSellOptions.includes(def.key));
        const hasGradeSell = isShopSellEnabled && shopSellGrades.length > 0;
        const hasOptionOrQualitySell = isOptionSellEnabled && (activeOptionDefs.length > 0 || shopSellBaseQualities.length > 0);

        if (!hasGradeSell && !hasOptionOrQualitySell) {
            console.log("\n🏪 [상점 건너뜀] 활성화된 등급/옵션 판매 조건이 없습니다.");
            return;
        }

        console.log(`\n🏪 [상점 방문] 등급(${hasGradeSell ? shopSellGrades.join(', ') : 'OFF'}) / 옵션별 판매(${hasOptionOrQualitySell ? 'ON' : 'OFF'})를 위해 상점으로 이동합니다.`);
        if (!await prepareTownNpcVisit("상점", token)) return;

        const shopCloseSelector = 'section.shop-panel button[aria-label="상점 닫기"], button[aria-label="상점 닫기"]';
        const closeShopPanel = () => closePanelBySelector(shopCloseSelector);

        const shopPanel = await openNpcPanel({
            pos: TOWN_SHOP,
            label: "상점",
            closeSelector: shopCloseSelector,
            checkReady: () => document.querySelector('section.shop-panel'),
            token
        });
        if (!shopPanel) return;

        const sellTabBtn = Array.from(shopPanel.querySelectorAll('button[role="tab"]')).find(
            t => (t.textContent || "").includes("판매")
        );
        if (sellTabBtn && sellTabBtn.getAttribute('aria-selected') !== 'true') {
            forceClickElement(sellTabBtn);
            await randomSleep(500, 800);
        }

        if (hasGradeSell) {
            const rarityWaitStart = Date.now();
            while (Date.now() - rarityWaitStart < 2000) {
                if (document.querySelectorAll('.shop-rarity-select label.shop-selection-toggle, section.shop-panel label.shop-selection-toggle').length > 0) {
                    break;
                }
                await sleep(100);
            }

            const rarityLabels = Array.from(
                document.querySelectorAll('.shop-rarity-select label.shop-selection-toggle, section.shop-panel label.shop-selection-toggle')
            );
            let clickedCount = 0;

            for (const name of shopSellGrades) {
                if (isAborted(token)) {
                    await closeShopPanel();
                    return;
                }

                const matchedLabel = rarityLabels.find(lbl => {
                    const span = lbl.querySelector('span');
                    return ((span ? span.textContent : lbl.textContent) || "").trim() === name;
                });

                if (matchedLabel) {
                    const chk = matchedLabel.querySelector('input[type="checkbox"]');
                    if (chk && !chk.disabled) {
                        for (let tryCheck = 1; tryCheck <= 3 && !chk.checked; tryCheck++) {
                            forceClickElement(chk);
                            await sleep(100);
                            if (!chk.checked) {
                                forceClickElement(matchedLabel);
                                await sleep(100);
                            }
                        }
                        if (chk.checked) {
                            clickedCount++;
                            console.log(`  -> [등급 체크] '${name}' 체크박스 선택 완료`);
                        } else {
                            console.warn(`  -> [등급 체크 누락] '${name}' 체크 상태 반영 실패`);
                        }
                        await randomSleep(220, 350);
                    }
                }
            }

            if (clickedCount > 0) {
                await clickConfirmSaleButton();
                await randomSleep(300, 500);
            }
        }

        if (hasOptionOrQualitySell && !isAborted(token)) {
            const slots = Array.from(document.querySelectorAll('section.shop-panel button.inventory-slot.has-item'));
            console.log(`  -> [옵션/베이스 스캔] 잔여 슬롯 ${slots.length}개 검사 시작 (OR 조건)`);

            let prevSlot = null;
            let prevSig = '';
            let matchedSlotCount = 0;

            for (let i = 0; i < slots.length; i++) {
                if (isAborted(token)) {
                    await clearSlotHover(prevSlot);
                    await closeShopPanel();
                    return;
                }

                await clearSlotHover(prevSlot);
                const slot = slots[i];
                prevSlot = slot;
                if (!slot.isConnected) continue;

                const slotName = getSlotItemName(slot);
                if (isShopSellExcludedItem(slot)) {
                    console.log(`  -> [옵션 판매 예외] ${slotName} (판매 제외 목록 보호)`);
                    continue;
                }

                const res = await readSlotDetailsFromTooltip(slot, prevSig);
                if (res.sig) prevSig = res.sig;

                if (isShopSellExcludedItem(slot, res.heading)) {
                    console.log(`  -> [옵션 판매 예외] ${res.heading || slotName} (판매 제외 목록 보호)`);
                    continue;
                }

                const optionHit = activeOptionDefs.some(def => def.regex.test(res.optText));
                const qualityHit = Boolean(res.quality) && shopSellBaseQualities.includes(res.quality);

                if (optionHit || qualityHit) {
                    if (slot.getAttribute('aria-checked') !== 'true') {
                        forceClickElement(slot);
                        await sleep(90);
                    }
                    matchedSlotCount++;
                    const reasons = [
                        optionHit ? activeOptionDefs.filter(d => d.regex.test(res.optText)).map(d => d.label).join(', ') : '',
                        qualityHit ? `베이스:${res.quality}` : ''
                    ].filter(Boolean).join(' | ');
                    console.log(`  -> [옵션 판매 선택] ${slotName} (${reasons})`);
                }
            }

            await clearSlotHover(prevSlot);

            if (matchedSlotCount > 0 && !isAborted(token)) {
                console.log(`🛒 [옵션 판매 실행] 대상 ${matchedSlotCount}개 선택 판매 진행`);
                await clickConfirmSaleButton();
            } else {
                console.log("  -> [옵션 판매 건너뜀] 조건에 맞는 아이템이 없습니다.");
            }
        }

        await closeShopPanel();
    }

    // 💡 모닥마을 대장장이 +1~+9 선택형 자동 강화 루틴
    async function visitBlacksmithAndEnhance(token = runToken) {
        const targetLabel = `+${autoEnhanceTargetLevel}`;
        console.log(`\n🔨 [대장장이 방문] ${targetLabel} 자동 강화를 위해 대장장이로 이동합니다.`);
        if (!await prepareTownNpcVisit("대장장이", token)) return;

        const reforgeCloseSelector = 'button[aria-label="강화소 닫기"]';
        const closeReforgePanel = () => closePanelBySelector(reforgeCloseSelector);

        const autoTabBtn = await openNpcPanel({
            pos: TOWN_BLACKSMITH,
            label: "대장장이",
            closeSelector: reforgeCloseSelector,
            checkReady: () => Array.from(document.querySelectorAll('button[role="tab"]')).find(t => (t.textContent || "").includes("자동 강화")) || null,
            token,
            wrongSelector: NON_REFORGE_WRONG_SELECTORS
        });
        if (!autoTabBtn) return;

        if (autoTabBtn.getAttribute('aria-selected') !== 'true') {
            forceClickElement(autoTabBtn);
            await randomSleep(400, 600);
        }

        if (isAborted(token)) {
            await closeReforgePanel();
            return;
        }

        let targetPlusBtn = null;
        const plusWaitStart = Date.now();
        while (Date.now() - plusWaitStart < 2000) {
            targetPlusBtn = Array.from(document.querySelectorAll('.reforge-targets button')).find(
                b => (b.textContent || '').replace(/\s+/g, '') === targetLabel
            );
            if (targetPlusBtn) break;
            await sleep(150);
        }

        if (!targetPlusBtn) {
            console.log(`  -> [자동 강화 오류] .reforge-targets 내에서 ${targetLabel} 버튼을 찾지 못했습니다.`);
            await closeReforgePanel();
            return;
        }

        const isTargetLevelApplied = () => {
            const actionBtn = document.querySelector('button.reforge-action.reforge-primary-action');
            if (actionBtn && (actionBtn.textContent || "").includes(targetLabel)) return true;
            return targetPlusBtn.getAttribute('aria-pressed') === 'true' ||
                   targetPlusBtn.getAttribute('aria-selected') === 'true' ||
                   targetPlusBtn.classList.contains('is-active');
        };

        for (let tryClick = 1; tryClick <= 3; tryClick++) {
            if (isTargetLevelApplied()) break;
            console.log(`  -> [목표 단계 선택] ${targetLabel} 버튼 클릭 (${tryClick}/3)`);
            forceClickElement(targetPlusBtn);
            await randomSleep(300, 450);
        }

        if (!isTargetLevelApplied()) {
            console.log(`  -> [자동 강화 중단] ${targetLabel} 단계가 적용되지 않아 안전을 위해 강화를 중단합니다.`);
            await closeReforgePanel();
            return;
        }
        console.log(`  -> [목표 단계 검증 완료] ${targetLabel} 적용 확인`);

        const selectAllBtn = Array.from(document.querySelectorAll('.reforge-selection-controls button')).find(
            b => (b.textContent || "").includes("전체 선택")
        );

        if (!selectAllBtn || selectAllBtn.disabled || selectAllBtn.hasAttribute('disabled')) {
            console.log(`  -> [자동 강화 건너뜀] ${targetLabel} 강화 가능한 대상 아이템이 없습니다.`);
            await closeReforgePanel();
            return;
        }

        forceClickElement(selectAllBtn);
        await randomSleep(400, 600);

        if (isAborted(token)) {
            await closeReforgePanel();
            return;
        }

        const getActionBtn = () => document.querySelector('button.reforge-action.reforge-primary-action');
        const startBtn = getActionBtn();

        if (!startBtn || startBtn.disabled || startBtn.hasAttribute('disabled')) {
            console.log("  -> [자동 강화 건너뜀] 시작 버튼 비활성 상태");
            await closeReforgePanel();
            return;
        }

        console.log(`🔥 [자동 강화 시작] ${targetLabel} 자동 강화를 진행합니다...`);
        forceClickElement(startBtn);
        await sleep(500);

        const enhanceStart = Date.now();
        let sawRunningState = false;
        let idleSince = 0;

        while (Date.now() - enhanceStart < 90000) {
            await sleep(200);
            const actionBtn = getActionBtn();
            if (!actionBtn) break;

            const btnText = (actionBtn.textContent || "").trim();
            const isEnhancing = btnText.includes("중지");

            if (isEnhancing) {
                sawRunningState = true;
                idleSince = 0;
            }

            if (isAborted(token)) {
                console.log("🚨 [긴급 탈출] 출동/중단 신호 발생! 자동 강화를 즉시 중지합니다.");
                if (isEnhancing) {
                    forceClickElement(actionBtn);
                    await sleep(300);
                }
                await closeReforgePanel();
                return;
            }

            if (!isEnhancing && btnText.includes("자동 강화 시작")) {
                if (sawRunningState) {
                    if (!idleSince) idleSince = Date.now();
                    if (Date.now() - idleSince >= 600) {
                        console.log(`✅ [자동 강화 완료] 모든 대상 아이템의 ${targetLabel} 강화가 종료되었습니다.`);
                        break;
                    }
                } else if (Date.now() - enhanceStart > 3500) {
                    console.log(`✅ [자동 강화 종료] ${targetLabel} 강화 대상이 없거나 완료되었습니다.`);
                    break;
                }
            }
        }

        const finalBtn = getActionBtn();
        if (finalBtn && (finalBtn.textContent || "").includes("중지")) {
            forceClickElement(finalBtn);
            await sleep(300);
        }

        await randomSleep(400, 600);
        await closeReforgePanel();
    }

    // 💡 보관함 남은 빈칸 개수 파싱 (.storage-transfer-summary > span 우선, 미발견 시 전체 span fallback)
    function getStorageFreeSlots(storagePanel) {
        const root = storagePanel || document.querySelector('section.storage-panel') || document;
        const matchIn = (spans) => {
            for (const sp of spans) {
                const txt = (sp.textContent || '').trim();
                const m = txt.match(/보관함\s*빈칸\s*(\d+)/);
                if (m) return parseInt(m[1], 10);
            }
            return null;
        };

        const summarySpans = Array.from(root.querySelectorAll('.storage-transfer-summary span'));
        const summaryMatch = matchIn(summarySpans);
        if (summaryMatch !== null) return summaryMatch;

        return matchIn(Array.from(root.querySelectorAll('span')));
    }

    // 💡 [보관함 자동 예치 루틴 — 남은 빈칸만큼만 선택]
    async function visitStorageAndDeposit(token = runToken) {
        console.log("\n📦 [보관함 방문] 가방에 남은 아이템을 보관하기 위해 모닥마을 보관함으로 이동합니다.");
        if (!await prepareTownNpcVisit("보관함", token)) return;

        const storageCloseSelector = 'button[aria-label="보관함 닫기"]';
        const closeStoragePanel = () => closePanelBySelector(storageCloseSelector);

        const storagePanel = await openNpcPanel({
            pos: TOWN_STORAGE,
            label: "보관함",
            closeSelector: storageCloseSelector,
            checkReady: () => document.querySelector('section.storage-panel'),
            token
        });
        if (!storagePanel) return;

        const bagTabBtn = Array.from(storagePanel.querySelectorAll('button.storage-tab-button[role="tab"], button[role="tab"]')).find(
            b => (b.textContent || "").includes("가방")
        );
        if (bagTabBtn) {
            if (bagTabBtn.getAttribute('aria-selected') !== 'true') {
                forceClickElement(bagTabBtn);
                await randomSleep(400, 650);
            }
        } else {
            console.log("  -> [보관함 오류] 가방 탭을 찾지 못했습니다.");
            await closeStoragePanel();
            return;
        }

        if (isAborted(token)) {
            await closeStoragePanel();
            return;
        }

        const selectMoveBtn = Array.from(storagePanel.querySelectorAll('button')).find(
            b => (b.textContent || "").replace(/\s+/g, '').includes("선택이동")
        );
        if (selectMoveBtn && selectMoveBtn.getAttribute('aria-pressed') !== 'true' && !selectMoveBtn.classList.contains('is-active')) {
            forceClickElement(selectMoveBtn);
            await randomSleep(350, 550);
        }

        const itemSlots = Array.from(
            storagePanel.querySelectorAll('.storage-inventory button.inventory-slot.has-item, button.inventory-slot.has-item[role="checkbox"]')
        );

        if (itemSlots.length === 0) {
            console.log("  -> [보관함 건너뜀] 가방에 보관할 아이템이 없습니다.");
            await closeStoragePanel();
            return;
        }

        const freeSlots = getStorageFreeSlots(storagePanel);
        if (freeSlots !== null) {
            console.log(`  -> [보관함 용량 확인] 남은 빈칸: ${freeSlots}칸 / 가방 아이템: ${itemSlots.length}개`);
            if (freeSlots <= 0) {
                console.log("  -> [보관함 건너뜀] 보관함 빈칸이 0칸이므로 예치를 건너뜁니다.");
                await closeStoragePanel();
                return;
            }
        }

        const maxSelectCount = freeSlots !== null ? Math.min(itemSlots.length, freeSlots) : itemSlots.length;
        let selectedTotal = itemSlots.filter(s => s.getAttribute('aria-checked') === 'true').length;
        let checkedCount = 0;

        for (const slot of itemSlots) {
            if (isAborted(token)) {
                await closeStoragePanel();
                return;
            }
            if (selectedTotal >= maxSelectCount) break;

            if (slot.getAttribute('aria-checked') !== 'true') {
                forceClickElement(slot);
                selectedTotal++;
                checkedCount++;
                await randomSleep(70, 140);
            }
        }
        console.log(`  -> [아이템 선택] 빈칸 한도(${maxSelectCount}개) 내 ${selectedTotal}개 선택 완료 (신규 ${checkedCount}개)`);
        await randomSleep(350, 550);

        if (selectedTotal <= 0) {
            console.log("  -> [보관함 건너뜀] 선택된 아이템이 없습니다.");
            await closeStoragePanel();
            return;
        }

        let depositBtn = null;
        const depositWaitStart = Date.now();
        while (Date.now() - depositWaitStart < 2500) {
            const candidates = Array.from(
                document.querySelectorAll('.storage-transfer-footer button, section.storage-panel button[type="button"]')
            );
            depositBtn = candidates.find(
                b => (b.textContent || "").includes("보관") &&
                     !(b.textContent || "").includes("보관함") &&
                     !b.disabled &&
                     !b.hasAttribute('disabled')
            );
            if (depositBtn) break;
            await sleep(150);
        }

        if (depositBtn) {
            console.log(`📥 [보관 실행] '${(depositBtn.textContent || "").trim()}' 버튼 클릭`);
            forceClickElement(depositBtn);
            await randomSleep(1000, 1400);
        } else {
            console.log("  -> [보관 실패] 활성화된 '보관' 버튼을 찾지 못했습니다.");
        }

        await closeStoragePanel();
    }

    function getTownPortalButton() {
        return document.querySelector('.quick-action-grid button.quick-action-slot[aria-label="마을 귀환"], .quick-action-grid button.quick-action-slot[aria-label="귀환 취소"]');
    }
    function isTownPortalActive() {
        const btn = getTownPortalButton();
        if (!btn) return false;
        return btn.classList.contains('is-active') || btn.getAttribute('aria-label') === '귀환 취소';
    }
    async function smartReturnTown(token = runToken) {
        if (getCurrentMapName() === "모닥마을") return true;
        await closeStorageAndWrongPanels();
        simulateKey('Escape');
        await sleep(200);
        await setAutoHunting(false);
        await sleep(300);

        for (let attempt = 1; attempt <= 10; attempt++) {
            if (isAborted(token)) return false;
            if (getCurrentMapName() === "모닥마을") return true;

            const portalBtn = getTownPortalButton();
            if (portalBtn && !isTownPortalActive()) forceClickElement(portalBtn);
            else if (!portalBtn && !isTownPortalActive()) simulateKey('b');

            const castStart = Date.now();
            let isInterrupted = false;

            while (Date.now() - castStart < 3800) {
                await sleep(200);
                if (isAborted(token)) return false;
                if (getCurrentMapName() === "모닥마을") return true;
                if (!isTownPortalActive() && Date.now() - castStart > 1200) {
                    isInterrupted = true;
                    break;
                }
            }

            if (isInterrupted) {
                fireKey('keydown', 's');
                await sleep(1500);
                fireKey('keyup', 's');
                await sleep(400);
            }
        }
        return false;
    }

    // 💡 [기본 사냥터 복귀 및 인벤토리 정비(판매 -> 강화 -> 보관) 실행]
    async function moveToSelectedHuntingGround(token = runToken) {
        if (!isMasterBotEnabled) return;
        if (isAborted(token)) return;

        const customs = loadCustomHuntingGrounds();
        const target = customs.find(g => g.id === selectedHuntingGround) || customs[0];
        console.log(`\n🎯 [복귀 및 정비 체크] 기본 사냥터 대상: ${target ? `'${target.name}' (${target.map})` : '미등록'}`);

        await closeStorageAndWrongPanels();
        if (isAborted(token)) return;

        let returnedViaRally = false;
        if (getWorldRallyReturnButton()) {
            returnedViaRally = await tryReturnViaRally();
            if (isAborted(token)) return;
        }

        const forceFullBagRun = isBagFullPending;
        isBagFullPending = false;

        const isAnyMaintenanceEnabled = isShopSellEnabled || isOptionSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;
        const isPaused = Date.now() < maintenancePauseUntil;
        let didTownMaintenance = false;

        if ((isAnyMaintenanceEnabled || forceFullBagRun) && !isPaused) {
            if (isAborted(token)) return;
            const slots = await checkInventorySlotCount();
            if (isAborted(token)) return;
            if (slots !== null) {
                console.log(`🎒 [인벤토리 검사] 현재 슬롯 사용량: ${slots}/100 (기준: ${shopSellSlotThreshold}칸 이상)`);
            }

            const shouldRunMaintenance = forceFullBagRun || (slots !== null && slots >= shopSellSlotThreshold);

            if (shouldRunMaintenance) {
                didTownMaintenance = true;
                await setAutoHunting(false);
                const beforeSlots = slots ?? 100;
                console.log(`⚠️ [마을 정비 시작] 상점 판매 ➔ 대장장이 강화 ➔ 보관함 예치 루틴을 진행합니다.`);

                if ((isShopSellEnabled || isOptionSellEnabled) && !isAborted(token)) {
                    await visitShopAndSellItems(token);
                }

                if (isAutoEnhanceEnabled && !isAborted(token)) {
                    await visitBlacksmithAndEnhance(token);
                }

                if (isStorageDepositEnabled && !isAborted(token)) {
                    await visitStorageAndDeposit(token);
                }

                if (!isAborted(token)) {
                    if (getCurrentMapName() === "모닥마을") {
                        const afterSlots = await checkInventorySlotCount();
                        if (afterSlots !== null && afterSlots >= shopSellSlotThreshold && (beforeSlots - afterSlots) < 5) {
                            maintenancePauseUntil = Date.now() + 10 * 60 * 1000;
                            console.log(`🛑 [정비 일시 유예] 정비 후 가방 감소폭이 미미하여(${beforeSlots}칸 ➔ ${afterSlots}칸) 무한 왕복 방지를 위해 10분간 정비를 중지합니다.`);
                        }
                    } else {
                        console.log("⚠️ [정비 미완료] 모닥마을 이동 실패로 정비가 수행되지 않았습니다. (유예 미적용)");
                    }
                }
            } else if (slots !== null) {
                console.log("✨ [가방 여유] 마을 방문 없이 사냥을 이어갑니다.");
            }
        } else if (isPaused && forceFullBagRun) {
            console.log("⏳ [정비 유예 중] 보관함/가방 포화 유예 상태이므로 사냥터로 바로 복귀합니다.");
        }

        if (isAborted(token)) return;

        if (hasActiveBoss()) {
            console.log("⚔️ [출동 대상 감지] 레이드/월보 출동으로 즉시 전환합니다.");
            return;
        }

        if (isFishingEnabled && fishingSpot) {
            await setAutoHunting(false);
            if (!isAtFishingSpot()) {
                if (getCurrentMapName() !== fishingSpot.map && !await navigateToMap(fishingSpot.map, token)) return;
                if (isAborted(token) || hasActiveBoss()) return;
                await ensureMount(3, token);
                await glideToTarget(fishingSpot.x, fishingSpot.y, 3, 2.4, 20, token);
            }
            console.log("--- [낚시 위치 복귀] ---");
            lastRallyScanBoss = "";
            scanWorldRallyJoinSlot();
            return;
        }

        if (returnedViaRally && !didTownMaintenance) {
            if (isAtSelectedHuntingGround(target)) {
                await setAutoHunting(true);
                console.log("--- [월드 랠리 복귀 안착] 기본 사냥터 위치 일치 및 자동 사냥 활성화 확인 ---");
                lastRallyScanBoss = "";
                scanWorldRallyJoinSlot();
                return;
            } else {
                console.log(`⚠️ [위치 불일치 감지] '돌아가기' 복귀 위치('${getCurrentMapName()}')가 기본 사냥터('${target?.map || '미등록'}')가 아니므로 기본 사냥터로 이동합니다.`);
            }
        }

        if (!target) {
            console.log("⚠️ [사냥터 미지정] 저장된 기본 사냥터가 없습니다. '+ 현재 위치' 버튼으로 사냥터를 먼저 추가해 주세요.");
            return;
        }

        await setAutoHunting(false);

        const wasAlreadyInTargetMap = getCurrentMapName() === target.map;
        let mapOk = await navigateToMap(target.map, token);
        if (!mapOk) {
            if (isAborted(token)) return;
            if (hasActiveBoss()) return;
            console.log("  -> [사냥터 이동 실패] 마을 귀환 후 기본 사냥터 이동을 1회 재시도합니다.");
            await smartReturnTown(token);

            if (isAborted(token)) return;
            if (hasActiveBoss()) return;
            mapOk = await navigateToMap(target.map, token);
        }

        if (!mapOk || isAborted(token)) {
            if (!isAborted(token)) console.warn("  -> [실패] 사냥터 맵 최종 진입 실패");
            return;
        }

        if (hasActiveBoss()) {
            console.log("⚔️ [출동 대상 감지] 사냥터 도착 직후 출동으로 전환합니다.");
            return;
        }

        await ensureMount(3, token);

        const entryPath = (!wasAlreadyInTargetMap && target.entryPath) ? target.entryPath : [];
        await glideAlongPath({
            entryPath,
            goalX: target.x,
            goalY: target.y,
            goalRadiusX: 3.2,
            goalRadiusY: 2.5,
            goalTimeoutSec: 20,
            token,
            shouldAbort: hasActiveBoss
        });

        if (!isAborted(token) && !hasActiveBoss()) {
            await setAutoHunting(true);
            await sleep(250);
            if (!isAutoHuntingActive()) {
                await setAutoHunting(true);
            }
            console.log("--- [기본 사냥터 안착] 자동 사냥 활성화 ---");
            lastRallyScanBoss = "";
            scanWorldRallyJoinSlot();
        }
    }

    async function returnToDefaultHuntingGround() {
        if (!isMasterBotEnabled) return;
        if (isBossActive(currentBossIndex)) {
            console.log(`⚔️ [복귀 보류] [${currentBossIndex}] ${BOSS_TARGETS[currentBossIndex]?.name || "대상"} 미처치 상태이므로 기본 사냥터 복귀를 보류합니다.`);
            return;
        }
        if (isReturning) return;
        isReturning = true;
        const myToken = ++runToken;
        try {
            await moveToSelectedHuntingGround(myToken);
        } finally {
            isReturning = false;
            if (!isEngagingBoss && !isHandlingDeath && hasActiveBoss()) {
                console.log("🚀 [출동 실행] 예약된 대상 출동을 시작합니다.");
                runBossEngagement(currentBossIndex);
            }
        }
    }

    // 💡 [정기 인벤토리 체크 백그라운드 타이머]
    setInterval(async () => {
        if (!isMasterBotEnabled) return;
        if (isBossActive(currentBossIndex)) return;
        const isAnyMaintenanceEnabled = isShopSellEnabled || isOptionSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;
        if (!isAnyMaintenanceEnabled || shopCheckIntervalMin <= 0) return;
        if (Date.now() < maintenancePauseUntil) return;
        if (isEngagingBoss || isReturning || isHandlingDeath) return;

        const elapsedMs = Date.now() - lastInventoryCheckTime;
        if (elapsedMs < shopCheckIntervalMin * 60 * 1000) return;

        lastInventoryCheckTime = Date.now();
        console.log(`\n⏰ [정기 인벤토리 점검] ${shopCheckIntervalMin}분 경과! 가방 상태를 확인합니다.`);
        await returnToDefaultHuntingGround();
    }, 15000);

    // 💡 [월드 랠리 '전투 참여' 버튼 실시간 스캔 + 비정상 정지 복구 워치독]
    function scanWorldRallyJoinSlot() {
        if (!isMasterBotEnabled) return;
        const rally = getWorldRallyJoinButton();
        if (!rally || !rally.bossName) return;

        const matched = BOSS_ENTRIES.find(([_, b]) => rally.bossName.includes(b.name));
        if (!matched) return;

        const [bIdx, bInfo] = matched;
        const bName = bInfo.name;

        if (defeatedBosses.has(bIdx) || isBossOnCooldown(bIdx)) return;
        if (joinedRallyBosses.has(bIdx) || currentBossIndex === bIdx) return;
        if (lastRallyScanBoss === bName) return;

        lastRallyScanBoss = bName;

        if (!shouldEngageBoss(bIdx)) {
            console.log(`⏭️ [랠리 스킵: 조건 미충족] [${bIdx}] ${bName}`);
            return;
        }

        console.log(`📢 [월드 랠리 버튼 감지] [${bIdx}] ${bName} (전투 참여 / 합류 준비)`);
        const reactionDelay = Math.floor(Math.random() * 251) + 600;
        setTimeout(() => startBossEngagement(bIdx, bName), reactionDelay);
    }

    setInterval(async () => {
        scanWorldRallyJoinSlot();

        if (isHandlingDeath && !isDead()) {
            console.warn("🩺 [워치독 복구] 잔류된 isHandlingDeath 플래그를 초기화합니다.");
            isHandlingDeath = false;
        }

        if (isDead() && !isHandlingDeath) {
            console.log("🩺 [워치독 감지] 방치된 사망 창을 발견하여 부활 루틴을 실행합니다.");
            checkAndHandleDeath();
            return;
        }
        if (!isMasterBotEnabled) return;
        if (isEngagingBoss || isReturning || isHandlingDeath || isReturningViaRally) return;

        if (getWorldRallyReturnButton()) {
            console.log("🩺 [워치독 감지] 월드 랠리 '돌아가기' 버튼이 남아 있어 복귀를 실행합니다.");
            await returnToDefaultHuntingGround();
        }
    }, 5000);

    // 💡 [단일 출동 실행 엔진]
    function markBossDefeated(bossIdx, reason = "") {
        if (bossIdx === -1 || bossIdx === undefined || bossIdx === null) return;
        const idx = Number(bossIdx);
        if (!defeatedBosses.has(idx)) {
            console.log(`🏆 [처치 확정] [${idx}] ${BOSS_TARGETS[idx]?.name || "대상"} ${reason ? `(${reason})` : ""}`);
        }
        defeatedBosses.add(idx);
            onBossKilledForTimer(idx);
        setBossCooldown(idx);
    }

    async function runBossEngagement(bossIndex, { skipMoveToSpawn = false } = {}) {
        if (!isMasterBotEnabled || isEngagingBoss || isReturning || isHandlingDeath) return;
        const targetInfo = BOSS_TARGETS[bossIndex];
        if (!targetInfo) {
            currentBossIndex = -1;
            return;
        }

        isEngagingBoss = true;
        currentBossIndex = bossIndex;
        const myToken = ++runToken;
        const label = targetInfo.kind === "raid" ? "레이드 출동" : "월보 출동";

        console.log(`\n=== [${label}] [${bossIndex}] ${targetInfo.name}${skipMoveToSpawn ? " (현장 부활 전투 복귀)" : ""} ===`);

        try {
            await closeStorageAndWrongPanels();
            if (isAborted(myToken, bossIndex)) return;

            let arrivedBoss = skipMoveToSpawn;

            if (!skipMoveToSpawn) {
                let joinedViaRally = await tryJoinBossViaRally(bossIndex, myToken);
                if (isAborted(myToken, bossIndex)) return;

                let mapOk = joinedViaRally ? true : await navigateToMap(targetInfo.map, myToken, bossIndex);
                if (isAborted(myToken, bossIndex)) return;

                if (mapOk === "rally_ready") {
                    joinedViaRally = await tryJoinBossViaRally(bossIndex, myToken);
                    if (isAborted(myToken, bossIndex)) return;
                    mapOk = joinedViaRally ? true : await navigateToMap(targetInfo.map, myToken, bossIndex);
                    if (isAborted(myToken, bossIndex)) return;
                }

                if (!mapOk || defeatedBosses.has(bossIndex) || isBossOnCooldown(bossIndex)) return;

                arrivedBoss = true;
                if (!joinedViaRally) {
                    await ensureMount(3, myToken);
                    if (isAborted(myToken, bossIndex)) return;

                    arrivedBoss = await glideAlongPath({
                        entryPath: targetInfo.entryPath || [],
                        goalX: targetInfo.x,
                        goalY: targetInfo.y,
                        goalRadiusX: 3.2,
                        goalRadiusY: 2.5,
                        goalTimeoutSec: 20,
                        token: myToken,
                        watchBossIdx: bossIndex
                    });
                    if (arrivedBoss === "rally_ready") {
                        joinedViaRally = await tryJoinBossViaRally(bossIndex, myToken);
                        arrivedBoss = joinedViaRally;
                    }
                    if (isAborted(myToken, bossIndex)) return;
                }
            }

            if (arrivedBoss && !defeatedBosses.has(bossIndex) && !isBossOnCooldown(bossIndex)) {
                await huntBossAndLoot(myToken);
            }
        } catch (e) {
            console.log("  -> [출동 오류]", e);
        } finally {
            isEngagingBoss = false;
            if (!isHandlingDeath && myToken === runToken) {
                currentBossIndex = -1;
                if (isMasterBotEnabled && getWorldRallyReturnButton()) {
                    await tryReturnViaRally();
                    await randomSleep(400, 700);
                }
                if (isMasterBotEnabled && !isHandlingDeath && !isEngagingBoss && !isReturning) {
                    console.log("  -> [출동 종료] 사냥터 복귀 및 정비 루틴을 시작합니다.");
                    await returnToDefaultHuntingGround();
                }
            }
        }
    }

    function startBossEngagement(bossIndex, bossName) {
        if (!isMasterBotEnabled) return;
        const target = BOSS_TARGETS[bossIndex];
        if (!target) return;

        if (defeatedBosses.has(bossIndex)) {
            console.log(`⏭️ [출동 스킵: 처치 완료] [${bossIndex}] ${bossName}`);
            return;
        }
        if (isBossOnCooldown(bossIndex)) {
            console.log(`⏭️ [출동 스킵: 쿨다운] [${bossIndex}] ${bossName}`);
            return;
        }
        if (!shouldEngageBoss(bossIndex, true)) return;
        if (currentBossIndex === bossIndex && isEngagingBoss) return;

        currentBossIndex = bossIndex;
        console.log(`📥 [출동 대상 지정] [${bossIndex}] ${bossName} (${target.kind === "raid" ? "레이드" : "월보"})`);

        if (isHandlingDeath && !isDead()) {
            console.warn("⚠️ [상태 복구] 사망 창이 없는데 사망 처리 플래그가 남아 있어 해제합니다.");
            isHandlingDeath = false;
        }

        if (isReturning) {
            console.log(`⚡ [복귀 즉시 중단] [${bossIndex}] ${bossName} 출현으로 사냥터 복귀를 중단하고 출동으로 전환합니다.`);
            runToken++;
        } else if (!isHandlingDeath && !isEngagingBoss) {
            runBossEngagement(bossIndex);
        }
    }

    async function checkAndHandleDeath() {
        if (!isMasterBotEnabled && currentBossIndex === -1) return;
        if (isHandlingDeath || !isDead()) return;

        isHandlingDeath = true;
        resetRunState();
        simulateKey('Escape');

        try {
            const deadBoss = currentBossIndex;
            const deadBossInfo = deadBoss !== -1 ? BOSS_TARGETS[deadBoss] : null;
            const isOnBossMap = deadBossInfo?.map && getCurrentMapName().includes(deadBossInfo.map);
            let revivedInPlace = false;

            if (deadBoss !== -1 && isOnBossMap && !defeatedBosses.has(deadBoss)) {
                console.log(`💀 [전투 중 사망] '${deadBossInfo.name}' 처치/전리품('공략 성공!' 또는 '전리품 ' 메시지) 시까지 최대 180초 대기합니다.`);
                const start = Date.now();
                while (Date.now() - start < 180000) {
                    await sleep(1000);
                    if (defeatedBosses.has(deadBoss)) {
                        await sleep(1000);
                        break;
                    }
                    if (!isDead()) {
                        revivedInPlace = true;
                        break;
                    }
                }
            } else if (deadBoss !== -1) {
                console.log(`💀 [이동 중 사망] 대상 맵 도착 전 사망 확인 — 부활을 진행합니다.`);
            }

            if (revivedInPlace && !defeatedBosses.has(deadBoss)) {
                console.log(`✨ [현장 부활 감지] '${deadBossInfo.name}' 미처치 상태이므로 이동 없이 제자리에서 전투를 이어갑니다.`);
                isHandlingDeath = false;
                runBossEngagement(deadBoss, { skipMoveToSpawn: true });
                return;
            }

            const beforeMap = getCurrentMapName();
            for (let i = 0; i < 8; i++) {
                if (!isDead()) break;
                const btn = document.querySelector('.death-overlay button');
                if (btn && !btn.disabled && !btn.hasAttribute('disabled')) {
                    console.log(`⛪ [부활 버튼 클릭 ${i + 1}/8] (클릭 전 맵: ${getCurrentMapName()})`);
                    btn.click();
                }
                await sleep(800);
            }

            const customs = loadCustomHuntingGrounds();
            const defaultTarget = customs.find(g => g.id === selectedHuntingGround) || customs[0];
            const settleStart = Date.now();
            while (Date.now() - settleStart < 5000) {
                const curMap = getCurrentMapName();
                if (!isDead() && curMap && (curMap === "모닥마을" || (defaultTarget && curMap === defaultTarget.map) || curMap !== beforeMap)) {
                    if (getCoords()) break;
                }
                await sleep(200);
            }
            await sleep(500);
            await closeStorageAndWrongPanels();
            simulateKey('Escape');

            const revivedMap = getCurrentMapName();
            console.log(`🧭 [사망 창 해제 직후 맵] '${beforeMap}' ➔ '${revivedMap}'`);

            isHandlingDeath = false;
            currentBossIndex = -1;

            if (isMasterBotEnabled) {
                if (!isReturning && !isEngagingBoss) {
                    console.log("  -> [부활 완료] 기본 사냥터 복귀 및 자동 사냥 점검을 진행합니다.");
                    await returnToDefaultHuntingGround();
                }
            } else {
                console.log("  -> [부활 완료] 전체 기능 OFF 상태이므로 대기합니다.");
            }
        } finally {
            isHandlingDeath = false;
        }
    }

    // 💡 [낚시 자동화] F로 던지기 → 입질(data-bite) 시 F → 결과창에서 F (다시 던지기)
    // 낚시 위치를 벗어나면(보스 출동·정비) 멈추고, 돌아오면 이어서 낚시한다.
    function isAtFishingSpot() {
        if (!fishingSpot || getCurrentMapName() !== fishingSpot.map) return false;
        const pos = getCoords();
        return Boolean(pos) && Math.hypot(pos.x - fishingSpot.x, pos.y - fishingSpot.y) <= 8;
    }

    async function runFishingLoop(token, onStop) {
        console.log(`🎣 [낚시 자동] 시작합니다. (${fishingSpot.map} ${fishingSpot.x.toFixed(1)}, ${fishingSpot.y.toFixed(1)})`);
        let failedCasts = 0;
        let awaySince = 0;

        while (token === fishingRunToken) {
            const isBusy = isReturning || isReturningViaRally || isHandlingDeath || isDead();

            if (isBusy || !isAtFishingSpot()) {
                failedCasts = 0;
                // 출동·정비 중이 아닌데 자리를 벗어난 채 15초가 지나면 스스로 복귀
                if (isBusy || isEngagingBoss || getWorldRallyReturnButton()) {
                    awaySince = 0;
                } else if (!awaySince) {
                    awaySince = Date.now();
                } else if (Date.now() - awaySince > 15000) {
                    awaySince = 0;
                    console.log("🎣 [낚시 복귀] 낚시 위치를 벗어나 있어 돌아갑니다.");
                    await returnToDefaultHuntingGround();
                }
                await sleep(500);
                continue;
            }
            awaySince = 0;

            if (isCurrentlyMounted()) {
                forceClickElement(getMountButton());
                await sleep(600);
                continue;
            }

            const notice = document.querySelector('.fishing-notice');

            if (!notice) {
                if (failedCasts >= 3) {
                    console.warn("🎣 [낚시 중단] 3번 던졌지만 낚시가 시작되지 않았습니다. 낚시터에서 다시 켜 주세요.");
                    break;
                }
                failedCasts++;
                await setAutoHunting(false);
                simulateKey('f');
                await sleep(2000);
                continue;
            }

            failedCasts = 0;
            const isBite = notice.dataset.bite === 'true';
            if (isBite || notice.classList.contains('fishing-result')) {
                await randomSleep(isBite ? 200 : 700, isBite ? 450 : 1300);
                if (token !== fishingRunToken || !isAtFishingSpot()) continue;
                simulateKey('f');
                await sleep(600);
                continue;
            }
            await sleep(100);
        }

        if (token === fishingRunToken) onStop();
    }

    // 💡 공통 선택 모달 생성기 (레이드 / 월보 / 옵션별 판매 모달 껍데기 통합)
    function createFilterModal({ id, title, titleColor, bodyHTML, syncInputs, bindEvents }) {
        let modal = document.getElementById(id);
        if (modal) {
            syncInputs(modal);
            modal.style.display = 'flex';
            return;
        }

        modal = document.createElement('div');
        modal.id = id;
        modal.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.6);z-index:100000;display:flex;align-items:center;justify-content:center;font-family:sans-serif;user-select:none;';

        modal.innerHTML = `
            <div style="background:#202020;border:1px solid rgba(255,255,255,0.2);border-radius:8px;width:360px;box-shadow:0 8px 25px rgba(0,0,0,0.8);overflow:hidden;">
                <div style="background:#2b2b2b;padding:10px 14px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #444;">
                    <span style="font-weight:bold;color:${titleColor};font-size:13px;">${title}</span>
                    <button class="modal-x-btn" style="background:none;border:none;color:#aaa;cursor:pointer;font-size:16px;">✕</button>
                </div>
                <div style="padding:12px 14px;max-height:440px;overflow-y:auto;">
                    ${bodyHTML}
                </div>
                <div style="padding:10px 14px;background:#282828;text-align:right;border-top:1px solid #444;">
                    <button class="modal-ok-btn" style="background:#2e7d32;color:#fff;border:none;padding:6px 14px;border-radius:4px;cursor:pointer;font-weight:bold;font-size:12px;">확인 및 저장</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const close = () => { modal.style.display = 'none'; };
        modal.querySelector('.modal-x-btn').onclick = close;
        modal.querySelector('.modal-ok-btn').onclick = close;
        bindEvents(modal);
    }

    // 💡 레이드 선택 모달 UI (출현 시간 체크박스 전용)
    function openRaidFilterModal() {
        const raidListHTML = RAID_ENTRIES.map(([idx, b]) => {
            const schedHours = SCHEDULED_BOSS_HOURS[idx] || [];
            return `
                <div style="padding:8px 10px;margin-bottom:6px;background:rgba(255,255,255,0.05);border-radius:5px;font-size:13px;">
                    <div style="font-weight:bold;color:#ffe082;margin-bottom:6px;">
                        ${b.name} <span style="color:#888;font-size:11px;font-weight:normal;">(${b.map})</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:12px;font-size:12px;color:#eee;">
                        ${schedHours.map(h => {
                            const label = `${String(h).padStart(2, '0')}:00`;
                            const checked = getBossScheduleEnabled(idx, h) ? 'checked' : '';
                            return `
                                <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                                    <input type="checkbox" class="raid-sched-chk" data-idx="${idx}" data-hour="${h}" ${checked} style="margin:0;cursor:pointer;width:14px;height:14px;">
                                    <span>${label}</span>
                                </label>
                            `;
                        }).join('')}
                    </div>
                </div>
            `;
        }).join('');

        createFilterModal({
            id: 'modak-raid-modal',
            title: '⚔️ 레이드 출현 시간 선택',
            titleColor: '#ffca28',
            bodyHTML: `
                <div style="display:flex;justify-content:space-between;margin-bottom:10px;">
                    <button class="modal-all-on" style="background:#333;color:#88f;border:1px solid #555;padding:3px 8px;border-radius:4px;font-size:11px;cursor:pointer;">전체 선택</button>
                    <button class="modal-all-off" style="background:#333;color:#f88;border:1px solid #555;padding:3px 8px;border-radius:4px;font-size:11px;cursor:pointer;">전체 해제</button>
                </div>
                ${raidListHTML}
            `,
            syncInputs: (modal) => {
                modal.querySelectorAll('.raid-sched-chk').forEach(chk => {
                    chk.checked = getBossScheduleEnabled(chk.dataset.idx, chk.dataset.hour);
                });
            },
            bindEvents: (modal) => {
                modal.querySelectorAll('.raid-sched-chk').forEach(chk => {
                    chk.onchange = (e) => {
                        setBossScheduleEnabled(e.target.dataset.idx, e.target.dataset.hour, e.target.checked);
                        console.log(`[레이드 시간 설정] [${e.target.dataset.idx}] ${BOSS_TARGETS[e.target.dataset.idx]?.name} ${String(e.target.dataset.hour).padStart(2, '0')}:00 ➔ ${e.target.checked ? '출동' : '제외'}`);
                    };
                });
                const setAll = (val) => {
                    modal.querySelectorAll('.raid-sched-chk').forEach(c => {
                        c.checked = val;
                        setBossScheduleEnabled(c.dataset.idx, c.dataset.hour, val);
                    });
                };
                modal.querySelector('.modal-all-on').onclick = () => setAll(true);
                modal.querySelector('.modal-all-off').onclick = () => setAll(false);
            }
        });
    }

    // 💡 월보 선택 모달 UI
    function openBossFilterModal() {
        const bossListHTML = WORLD_BOSS_ENTRIES.map(([idx, b]) => `
            <div style="padding:6px 8px;margin-bottom:4px;background:rgba(255,255,255,0.05);border-radius:4px;font-size:13px;">
                <label style="display:flex;align-items:center;cursor:pointer;width:100%;">
                    <input type="checkbox" class="boss-chk" data-idx="${idx}" ${getBossEnabledStatus(idx) ? 'checked' : ''} style="margin-right:8px;cursor:pointer;width:15px;height:15px;flex-shrink:0;">
                    <span style="color:#eee;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${b.name} <span style="color:#888;font-size:11px;">(${b.map})</span></span>
                </label>
            </div>
        `).join('');

        createFilterModal({
            id: 'modak-boss-modal',
            title: '🐉 월드보스 선택',
            titleColor: '#90caf9',
            bodyHTML: `
                <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
                    <button class="modal-all-on" style="background:#333;color:#88f;border:1px solid #555;padding:3px 8px;border-radius:4px;font-size:11px;cursor:pointer;">전체 선택</button>
                    <button class="modal-all-off" style="background:#333;color:#f88;border:1px solid #555;padding:3px 8px;border-radius:4px;font-size:11px;cursor:pointer;">전체 해제</button>
                </div>
                ${bossListHTML}
            `,
            syncInputs: (modal) => {
                modal.querySelectorAll('.boss-chk').forEach(chk => {
                    chk.checked = getBossEnabledStatus(chk.dataset.idx);
                });
            },
            bindEvents: (modal) => {
                modal.querySelectorAll('.boss-chk').forEach(c => {
                    c.onchange = (e) => setBossEnabledStatus(e.target.dataset.idx, e.target.checked);
                });
                const setAll = (val) => {
                    modal.querySelectorAll('.boss-chk').forEach(c => {
                        c.checked = val;
                        setBossEnabledStatus(c.dataset.idx, val);
                    });
                };
                modal.querySelector('.modal-all-on').onclick = () => setAll(true);
                modal.querySelector('.modal-all-off').onclick = () => setAll(false);
            }
        });
    }

    // 💡 아이템 옵션별 판매 선택 모달 UI (베이스 스탯 OR 조건 + 옵션 11종)
    function openOptionSellModal() {
        const qualityLabels = {
            "하급": "하급",
            "일반": "일반(표시없음)",
            "상급": "상급"
        };

        const qualityHTML = ALL_BASE_QUALITIES.map(q => {
            const checked = shopSellBaseQualities.includes(q) ? 'checked' : '';
            return `
                <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:#eee;cursor:pointer;">
                    <input type="checkbox" class="opt-quality-chk" value="${q}" ${checked} style="margin:0;cursor:pointer;width:14px;height:14px;">
                    <span>${qualityLabels[q]}</span>
                </label>
            `;
        }).join('');

        const optionListHTML = SELL_OPTION_DEFS.map(def => {
            const checked = shopSellOptions.includes(def.key) ? 'checked' : '';
            return `
                <div style="padding:5px 8px;margin-bottom:4px;background:rgba(255,255,255,0.05);border-radius:4px;font-size:12px;">
                    <label style="display:flex;align-items:center;cursor:pointer;width:100%;">
                        <input type="checkbox" class="opt-sell-chk" value="${def.key}" ${checked} style="margin-right:8px;cursor:pointer;width:14px;height:14px;flex-shrink:0;">
                        <span style="color:#eee;">${def.label}</span>
                    </label>
                </div>
            `;
        }).join('');

        createFilterModal({
            id: 'modak-option-sell-modal',
            title: '🎯 아이템 옵션별 판매 선택 (OR 조건)',
            titleColor: '#ffcc80',
            bodyHTML: `
                <div style="font-size:11px;color:#bbb;margin-bottom:8px;line-height:1.4;">
                    체크된 <b>베이스 스탯</b> 또는 <b>옵션</b> 중 하나라도 해당하면 판매 대상으로 선택합니다. (베이스 기본값: 미체크)
                </div>
                <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:5px;padding:7px 9px;margin-bottom:10px;">
                    <div style="font-size:11px;font-weight:bold;color:#ffd54f;margin-bottom:5px;">베이스 스탯 분류</div>
                    <div style="display:flex;flex-wrap:wrap;gap:10px;">
                        ${qualityHTML}
                    </div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                    <span style="font-size:11px;font-weight:bold;color:#90caf9;">옵션 목록 (11종)</span>
                    <div style="display:flex;gap:4px;">
                        <button class="modal-all-on" style="background:#333;color:#88f;border:1px solid #555;padding:2px 7px;border-radius:4px;font-size:11px;cursor:pointer;">옵션 전체 선택</button>
                        <button class="modal-all-off" style="background:#333;color:#f88;border:1px solid #555;padding:2px 7px;border-radius:4px;font-size:11px;cursor:pointer;">옵션 전체 해제</button>
                    </div>
                </div>
                ${optionListHTML}
            `,
            syncInputs: (modal) => {
                modal.querySelectorAll('.opt-quality-chk').forEach(chk => {
                    chk.checked = shopSellBaseQualities.includes(chk.value);
                });
                modal.querySelectorAll('.opt-sell-chk').forEach(chk => {
                    chk.checked = shopSellOptions.includes(chk.value);
                });
            },
            bindEvents: (modal) => {
                const saveQualities = () => {
                    shopSellBaseQualities = Array.from(modal.querySelectorAll('.opt-quality-chk:checked')).map(el => el.value);
                    localStorage.setItem('modak_shop_base_qualities', JSON.stringify(shopSellBaseQualities));
                    maintenancePauseUntil = 0;
                    console.log(`[옵션 판매 베이스 설정] [${shopSellBaseQualities.join(', ') || '없음'}]`);
                };
                const saveOptions = () => {
                    shopSellOptions = Array.from(modal.querySelectorAll('.opt-sell-chk:checked')).map(el => el.value);
                    localStorage.setItem('modak_shop_sell_options', JSON.stringify(shopSellOptions));
                    maintenancePauseUntil = 0;
                    console.log(`[옵션 판매 목록 설정] ${shopSellOptions.length}개 선택`);
                };

                modal.querySelectorAll('.opt-quality-chk').forEach(chk => {
                    chk.onchange = saveQualities;
                });
                modal.querySelectorAll('.opt-sell-chk').forEach(chk => {
                    chk.onchange = saveOptions;
                });
                modal.querySelector('.modal-all-on').onclick = () => {
                    modal.querySelectorAll('.opt-sell-chk').forEach(c => { c.checked = true; });
                    saveOptions();
                };
                modal.querySelector('.modal-all-off').onclick = () => {
                    modal.querySelectorAll('.opt-sell-chk').forEach(c => { c.checked = false; });
                    saveOptions();
                };
            }
        });
    }

    function buildRangeOptions(start, end, step, selectedVal, formatter) {
        let html = '';
        for (let v = start; v <= end; v += step) {
            html += `<option value="${v}" ${selectedVal === v ? 'selected' : ''}>${formatter(v)}</option>`;
        }
        return html;
    }

    // 💡 가장 빨리 출현하는 보스 1마리를 패널 하단에 표시 (게임의 월드 타이머 API 사용)
    const ZONE_BOSS_INDEX = {
        forgotten_castle_archive: 0, forgotten_castle_arsenal: 1, forgotten_castle_central: 2, graveyard: 3,
        meadow: 4, wasteland: 5, mistwood: 6, shadefront: 7, eldergrove: 8, crimson_refuge: 9,
        twin_grove: 10, shipwreck_cavern: 11, pirate_hideout: 12, mainland_coast: 13, mainland_harbor: 14
    };

    function startBossTimerUI(panel) {
        const nameEl = panel.querySelector('#boss-timer-name');
        const timeEl = panel.querySelector('#boss-timer-time');
        let timers = [];
        let clockOffset = 0; // 서버 시각 - PC 시각
        let lastFetchAt = 0;

        // 처치(전리품/공략 성공) 확인된 보스: 서버 응답이 '출현 중'으로 남아 있어도 목록에서 제외
        const killedAt = new Map();

        const fetchTimers = async () => {
            lastFetchAt = Date.now();
            try {
                const res = await fetch('https://api.modakmmo.com/api/v1/world-timers', {
                    credentials: 'include',
                    cache: 'no-store',
                    headers: { 'X-Modak-Client-Id': localStorage.getItem('modak.identity.client-id.v1') || '' }
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                clockOffset = data.server_time - Date.now();
                timers = data.timers.filter(t => ZONE_BOSS_INDEX[t.zone_id] !== undefined);
                // 서버가 다음 출현 대기로 바뀌면 제외 표시 해제
                for (const t of timers) {
                    if (!t.active && t.next_spawn_at > data.server_time) killedAt.delete(ZONE_BOSS_INDEX[t.zone_id]);
                }
            } catch (e) {
                console.warn('보스 시간 조회 실패:', e.message);
            }
        };

        const render = () => {
            const now = Date.now() + clockOffset;
            // 1분마다 갱신, 출현 중이거나 출현 시각이 지난 항목이 있으면 5초 간격으로 다시 확인
            const pending = timers.some(t => t.active || t.next_spawn_at <= now);
            if (Date.now() - lastFetchAt > (pending ? 5000 : 60000)) fetchTimers();

            const isKilled = t => Date.now() - (killedAt.get(ZONE_BOSS_INDEX[t.zone_id]) || 0) < 10 * 60 * 1000;
            const next = timers.find(t => t.active && !isKilled(t)) || timers
                .filter(t => !t.active && t.next_spawn_at > now)
                .sort((a, b) => a.next_spawn_at - b.next_spawn_at)[0];
            if (!next) return;

            const boss = BOSS_TARGETS[ZONE_BOSS_INDEX[next.zone_id]];
            nameEl.textContent = `👹 ${boss.name} (${boss.map})`;
            nameEl.title = nameEl.textContent;
            if (next.active) {
                timeEl.textContent = '출현 중';
                timeEl.style.color = '#ff8a80';
                return;
            }
            const sec = Math.ceil((next.next_spawn_at - now) / 1000);
            const h = Math.floor(sec / 3600);
            const mm = String(Math.floor(sec / 60) % 60).padStart(2, '0');
            const ss = String(sec % 60).padStart(2, '0');
            timeEl.textContent = h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
            timeEl.style.color = '#ffd54f';
        };

        onBossKilledForTimer = idx => {
            killedAt.set(Number(idx), Date.now());
            fetchTimers().then(render);
        };

        fetchTimers();
        setInterval(render, 1000);
    }

    // 💡 설정 UI (헤더 1번 레이아웃: 전체 ON/OFF + 접기)
    function createSettingsUI() {
        if (document.getElementById('modak-bot-settings-ui')) return;
        const panel = document.createElement('div');
        panel.id = 'modak-bot-settings-ui';
        panel.tabIndex = -1;

        const savedX = localStorage.getItem('modak_ui_pos_x');
        const savedY = localStorage.getItem('modak_ui_pos_y');

        let posStyle = 'bottom: 20px; right: 20px;';
        if (savedX !== null && savedY !== null) {
            posStyle = `left: ${savedX}px; top: ${savedY}px;`;
        }

        panel.style.cssText = `
            position: fixed;
            z-index: 99999;
            background: rgba(20, 20, 20, 0.92);
            color: #fff;
            width: 320px;
            border-radius: 8px;
            box-shadow: 0 4px 15px rgba(0,0,0,0.6);
            font-family: sans-serif;
            font-size: 13px;
            border: 1px solid rgba(255,255,255,0.2);
            user-select: none;
            ${posStyle}
        `;

        const hourFmt = (h) => `${String(h).padStart(2, '0')}:00`;
        const startH = buildRangeOptions(0, 24, 1, bossHuntStartHour, hourFmt);
        const endH = buildRangeOptions(0, 24, 1, bossHuntEndHour, hourFmt);
        const enhanceOptionsHTML = buildRangeOptions(1, 9, 1, autoEnhanceTargetLevel, (lv) => `+${lv}`);
        const slotOptionsHTML = buildRangeOptions(30, 90, 10, shopSellSlotThreshold, (s) => `${s}칸↑`);

        const intervalChoices = [
            { val: 0, label: "사용안함" },
            { val: 5, label: "5분" },
            { val: 10, label: "10분" },
            { val: 20, label: "20분" },
            { val: 30, label: "30분" },
            { val: 60, label: "60분" }
        ];
        const intervalOptionsHTML = intervalChoices.map(c =>
            `<option value="${c.val}" ${shopCheckIntervalMin === c.val ? 'selected' : ''}>${c.label}</option>`
        ).join('');

        const gradeCheckboxesHTML = ALL_SELL_GRADES.map(g => {
            const checked = shopSellGrades.includes(g) ? 'checked' : '';
            return `
                <label style="display:inline-flex;align-items:center;gap:3px;font-size:11px;color:#ddd;cursor:pointer;">
                    <input type="checkbox" class="sell-grade-chk" value="${g}" ${checked} style="margin:0;cursor:pointer;">
                    <span>${g}</span>
                </label>
            `;
        }).join('');

        const isAnyMaintOn = isShopSellEnabled || isOptionSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;

        panel.innerHTML = `
            <div id="bot-header" style="background:rgba(40,40,40,0.95);padding:9px 10px;border-top-left-radius:7px;border-top-right-radius:7px;font-weight:bold;display:flex;justify-content:space-between;align-items:center;cursor:move;border-bottom:1px solid #444;gap:4px;">
                <span style="pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12px;">🛠️ 모닥 v${BOT_VERSION}</span>
                <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
                    <button id="toggle-master-btn" title="전체 자동화 ON/OFF" style="padding:2px 6px;font-size:10px;font-weight:bold;border-radius:4px;border:none;cursor:pointer;background:${isMasterBotEnabled ? '#1565c0' : '#616161'};color:#fff;">
                        ${isMasterBotEnabled ? '전체 ON' : '전체 OFF'}
                    </button>
                    <button id="toggle-fishing-btn" title="낚시 자동 ON/OFF (보스 출동 후 낚시 위치로 복귀)" style="padding:2px 6px;font-size:10px;font-weight:bold;border-radius:4px;border:none;cursor:pointer;background:#546e7a;color:#fff;">낚시 OFF</button>
                    <span id="bot-toggle" style="cursor:pointer;font-size:11px;color:#aaa;padding:2px 2px;">[접기]</span>
                </div>
            </div>
            <div id="bot-content" style="padding:12px 14px;">
                <div id="bot-sub-controls" style="opacity:${isMasterBotEnabled ? '1' : '0.45'};pointer-events:${isMasterBotEnabled ? 'auto' : 'none'};">
                    <!-- ⚔️ 레이드 자동 사냥 -->
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                        <span style="font-size:12px;font-weight:bold;">레이드 자동 사냥:</span>
                        <div style="display:flex;align-items:center;gap:4px;">
                            <button id="toggle-raid-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:none;cursor:pointer;background:${isRaidHuntingEnabled ? '#2e7d32' : '#c62828'};color:#fff;">
                                ${isRaidHuntingEnabled ? 'ON' : 'OFF'}
                            </button>
                            <button id="open-raid-filter-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:1px solid #555;cursor:pointer;background:#3b4252;color:#fff;">
                                선택
                            </button>
                        </div>
                    </div>

                    <!-- 🐉 보스 자동 사냥 + 귀속 사냥 시간대 -->
                    <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:5px;padding:7px 8px;padding-bottom:10px;margin-bottom:10px;border-bottom:1px solid rgba(255,255,255,0.12);">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                            <span style="font-size:12px;font-weight:bold;">보스 자동 사냥:</span>
                            <div style="display:flex;align-items:center;gap:4px;">
                                <button id="toggle-boss-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:none;cursor:pointer;background:${isBossHuntingEnabled ? '#2e7d32' : '#c62828'};color:#fff;">
                                    ${isBossHuntingEnabled ? 'ON' : 'OFF'}
                                </button>
                                <button id="open-boss-filter-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:1px solid #555;cursor:pointer;background:#3b4252;color:#fff;">
                                    선택
                                </button>
                            </div>
                        </div>
                        <div id="boss-time-area" style="display:flex;justify-content:space-between;align-items:center;padding-top:5px;border-top:1px dashed rgba(255,255,255,0.1);opacity:${isBossHuntingEnabled ? '1' : '0.45'};">
                            <span style="font-size:11px;color:#bbb;">↳ 사냥 시간대:</span>
                            <div style="display:flex;align-items:center;gap:3px;">
                                <select id="start-h" style="padding:2px;background:#333;color:#fff;border:1px solid #555;border-radius:3px;font-size:11px;">${startH}</select>
                                <span style="font-size:11px;">~</span>
                                <select id="end-h" style="padding:2px;background:#333;color:#fff;border:1px solid #555;border-radius:3px;font-size:11px;">${endH}</select>
                            </div>
                        </div>
                    </div>

                    <!-- 📦 공통 마을 정비 조건 -->
                    <div id="maint-common-box" style="background:rgba(144,202,249,0.06);border:1px solid rgba(144,202,249,0.2);border-radius:5px;padding:6px 8px;margin-bottom:8px;opacity:${isAnyMaintOn ? '1' : '0.45'};">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                            <span style="font-size:11px;font-weight:bold;color:#90caf9;">📦 마을 정비 공통 조건</span>
                            <span id="maint-timer-display" style="font-size:11px;font-family:monospace;color:#ffd54f;background:rgba(0,0,0,0.35);padding:1px 6px;border-radius:3px;border:1px solid rgba(255,213,79,0.25);">--:--</span>
                        </div>
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                            <div style="display:flex;align-items:center;gap:4px;">
                                <span style="font-size:11px;color:#bbb;">기준:</span>
                                <select id="shop-slot-select" title="정비 시작 가방 칸수 기준" style="padding:2px 4px;background:#333;color:#fff;border:1px solid #555;border-radius:4px;font-size:11px;cursor:pointer;">
                                    ${slotOptionsHTML}
                                </select>
                            </div>
                            <div style="display:flex;align-items:center;gap:4px;">
                                <span style="font-size:11px;color:#bbb;">주기:</span>
                                <select id="shop-interval-select" title="일반 사냥 중 주기적 가방 확인 시간" style="padding:2px 5px;background:#333;color:#fff;border:1px solid #555;border-radius:4px;font-size:11px;cursor:pointer;">
                                    ${intervalOptionsHTML}
                                </select>
                            </div>
                        </div>
                    </div>

                    <!-- 🏪 상점 자동 판매 + 옵션별 판매 -->
                    <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:5px;padding:6px 8px;margin-bottom:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                            <span style="font-size:12px;font-weight:bold;">상점 자동 판매:</span>
                            <button id="toggle-shop-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:none;cursor:pointer;background:${isShopSellEnabled ? '#2e7d32' : '#c62828'};color:#fff;">
                                ${isShopSellEnabled ? 'ON' : 'OFF'}
                            </button>
                        </div>
                        <div id="shop-options-area" style="opacity:${isShopSellEnabled ? '1' : '0.45'};margin-bottom:6px;padding-bottom:6px;border-bottom:1px dashed rgba(255,255,255,0.1);">
                            <div style="display:flex;justify-content:space-between;align-items:center;">
                                <span style="font-size:11px;color:#aaa;">판매 등급:</span>
                                <div style="display:flex;align-items:center;gap:8px;">
                                    ${gradeCheckboxesHTML}
                                </div>
                            </div>
                        </div>
                        <div style="display:flex;justify-content:space-between;align-items:center;">
                            <span style="font-size:12px;font-weight:bold;">옵션별 판매:</span>
                            <div style="display:flex;align-items:center;gap:4px;">
                                <button id="toggle-option-sell-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:none;cursor:pointer;background:${isOptionSellEnabled ? '#2e7d32' : '#c62828'};color:#fff;">
                                    ${isOptionSellEnabled ? 'ON' : 'OFF'}
                                </button>
                                <button id="open-option-sell-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:1px solid #555;cursor:pointer;background:#3b4252;color:#fff;">
                                    선택
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- 🔨 자동 강화 목표 -->
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                        <span style="font-size:12px;font-weight:bold;">자동 강화 목표:</span>
                        <div style="display:flex;align-items:center;gap:4px;">
                            <select id="enhance-level-select" style="padding:2px 4px;background:#333;color:#fff;border:1px solid #555;border-radius:4px;font-size:11px;cursor:pointer;">
                                ${enhanceOptionsHTML}
                            </select>
                            <button id="toggle-enhance-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:none;cursor:pointer;background:${isAutoEnhanceEnabled ? '#2e7d32' : '#c62828'};color:#fff;">
                                ${isAutoEnhanceEnabled ? 'ON' : 'OFF'}
                            </button>
                        </div>
                    </div>

                    <!-- 📥 보관함 자동 보관 -->
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                        <span style="font-size:12px;font-weight:bold;">보관함 자동 보관:</span>
                        <button id="toggle-storage-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:none;cursor:pointer;background:${isStorageDepositEnabled ? '#2e7d32' : '#c62828'};color:#fff;">
                            ${isStorageDepositEnabled ? 'ON' : 'OFF'}
                        </button>
                    </div>

                    <!-- 🗺️ 기본 사냥터 선택 및 경유지 설정 -->
                    <div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                            <span style="font-size:12px;font-weight:bold;">기본 사냥터 선택:</span>
                            <button id="add-ground-btn" style="padding:2px 7px;font-size:11px;border-radius:4px;border:1px solid #4caf50;cursor:pointer;background:#1b5e20;color:#fff;" title="현재 서 있는 맵과 좌표를 기본 사냥터로 추가">
                                + 현재 위치
                            </button>
                        </div>
                        <select id="ground-select" style="width:100%;padding:5px;background:#333;color:#fff;border:1px solid #555;border-radius:4px;font-size:12px;cursor:pointer;margin-bottom:6px;">
                        </select>
                        <div id="custom-ground-controls" style="display:none;flex-direction:column;gap:5px;">
                            <div id="ground-waypoint-info" style="font-size:11px;color:#ffd54f;background:rgba(255,213,79,0.08);border:1px solid rgba(255,213,79,0.2);border-radius:4px;padding:3px 6px;">
                                경유지: 없음
                            </div>
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                                <div style="display:flex;gap:4px;">
                                    <button id="add-waypoint-btn" style="padding:2px 7px;font-size:11px;border-radius:4px;border:1px solid #ffb300;cursor:pointer;background:#4e342e;color:#ffe082;" title="선택된 사냥터 맵 내에서 성벽을 돌아갈 경유 좌표를 순서대로 추가">
                                        + 경유지
                                    </button>
                                    <button id="clear-waypoint-btn" style="display:none;padding:2px 6px;font-size:11px;border-radius:4px;border:1px solid #666;cursor:pointer;background:#333;color:#bbb;" title="등록된 경유지 모두 삭제">
                                        초기화
                                    </button>
                                </div>
                                <div style="display:flex;gap:4px;">
                                    <button id="rename-ground-btn" style="padding:2px 7px;font-size:11px;border-radius:4px;border:1px solid #666;cursor:pointer;background:#37474f;color:#eee;">
                                        이름 수정
                                    </button>
                                    <button id="delete-ground-btn" style="padding:2px 7px;font-size:11px;border-radius:4px;border:1px solid #8e2424;cursor:pointer;background:#5c1a1a;color:#ffcdd2;">
                                        삭제
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            <div id="boss-timer-row" style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:7px 14px;border-top:1px solid #444;font-size:11px;">
                <span id="boss-timer-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">보스 시간 확인 중</span>
                <span id="boss-timer-time" style="font-weight:bold;color:#ffd54f;white-space:nowrap;"></span>
            </div>
        `;
        document.body.appendChild(panel);
        startBossTimerUI(panel);

        const maintCommonBoxEl = panel.querySelector('#maint-common-box');
        const shopOptionsAreaEl = panel.querySelector('#shop-options-area');
        const bossTimeAreaEl = panel.querySelector('#boss-time-area');
        const updateMaintBoxOpacity = () => {
            const anyOn = isShopSellEnabled || isOptionSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;
            maintCommonBoxEl.style.opacity = anyOn ? '1' : '0.45';
            shopOptionsAreaEl.style.opacity = isShopSellEnabled ? '1' : '0.45';
        };

        const bindToggle = (selector, getVal, setVal, storageKey, afterChange = null) => {
            const btn = panel.querySelector(selector);
            btn.onclick = () => {
                const next = !getVal();
                setVal(next);
                localStorage.setItem(storageKey, next);
                btn.style.background = next ? '#2e7d32' : '#c62828';
                btn.textContent = next ? 'ON' : 'OFF';
                afterChange?.(next);
            };
        };

        const bindSelect = (selector, storageKey, onChanged) => {
            const sel = panel.querySelector(selector);
            sel.addEventListener('click', () => window.focus());
            sel.onchange = (e) => {
                const val = parseInt(e.target.value, 10);
                localStorage.setItem(storageKey, val);
                onChanged(val);
                sel.blur();
            };
        };

        const masterBtn = panel.querySelector('#toggle-master-btn');
        const subControlsEl = panel.querySelector('#bot-sub-controls');
        const fishingBtn = panel.querySelector('#toggle-fishing-btn');

        const syncModeButtonsUI = () => {
            fishingBtn.style.background = isFishingEnabled ? '#00897b' : '#546e7a';
            fishingBtn.textContent = isFishingEnabled ? '낚시 ON' : '낚시 OFF';
            masterBtn.style.background = isMasterBotEnabled ? '#1565c0' : '#616161';
            masterBtn.textContent = isMasterBotEnabled ? '전체 ON' : '전체 OFF';
            subControlsEl.style.opacity = isMasterBotEnabled ? '1' : '0.45';
            subControlsEl.style.pointerEvents = isMasterBotEnabled ? 'auto' : 'none';
        };

        const applyAutomationMode = async (masterOn) => {
            isMasterBotEnabled = Boolean(masterOn);
            if (!isMasterBotEnabled) {
                isFishingEnabled = false;
                fishingRunToken++;
            }
            localStorage.setItem('modak_master_bot_enabled', String(isMasterBotEnabled));
            syncModeButtonsUI();

            if (isMasterBotEnabled) {
                console.log("✅ [모드 전환] 전체 자동화 ON");
                lastInventoryCheckTime = Date.now();
            } else {
                console.log("🛑 [전체 기능 OFF] 모든 자동화 출동·정비·복귀를 중지합니다.");
                resetRunState();
                currentBossIndex = -1;
                await setAutoHunting(false);
            }
        };

        const setFishing = async (on) => {
            if (on) {
                const pos = getCoords();
                if (!pos) return;
                fishingSpot = { map: getCurrentMapName(), x: pos.x, y: pos.y };
            }
            isFishingEnabled = on;
            const token = ++fishingRunToken;
            if (on && !isMasterBotEnabled) await applyAutomationMode(true);
            syncModeButtonsUI();
            if (on && token === fishingRunToken) {
                await setAutoHunting(false);
                runFishingLoop(token, () => setFishing(false));
            }
        };
        fishingBtn.addEventListener('mousedown', (e) => e.stopPropagation());
        fishingBtn.onclick = (e) => {
            e.stopPropagation();
            setFishing(!isFishingEnabled);
        };

        masterBtn.addEventListener('mousedown', (e) => e.stopPropagation());
        masterBtn.onclick = async (e) => {
            e.stopPropagation();
            const nextMaster = !isMasterBotEnabled;
            await applyAutomationMode(nextMaster);
        };

        const groundSelectEl = panel.querySelector('#ground-select');
        const customControlsEl = panel.querySelector('#custom-ground-controls');
        const waypointInfoEl = panel.querySelector('#ground-waypoint-info');
        const clearWaypointBtnEl = panel.querySelector('#clear-waypoint-btn');

        const renderGroundOptions = () => {
            const customs = loadCustomHuntingGrounds();

            if (customs.length === 0) {
                groundSelectEl.innerHTML = `<option value="">(저장된 사냥터 없음 — '+ 현재 위치'로 추가)</option>`;
                selectedHuntingGround = "";
                localStorage.removeItem('modak_default_ground');
                customControlsEl.style.display = 'none';
                return;
            }

            groundSelectEl.innerHTML = customs.map(g => {
                const wpTag = (g.entryPath && g.entryPath.length > 0) ? ` [경유${g.entryPath.length}]` : '';
                return `<option value="${g.id}" ${selectedHuntingGround === g.id ? 'selected' : ''}>${g.name}${wpTag}</option>`;
            }).join('');

            if (!customs.some(g => g.id === selectedHuntingGround)) {
                selectedHuntingGround = customs[0].id;
                localStorage.setItem('modak_default_ground', selectedHuntingGround);
                groundSelectEl.value = selectedHuntingGround;
            }

            const activeTarget = customs.find(g => g.id === selectedHuntingGround);
            const wps = activeTarget?.entryPath || [];
            if (wps.length > 0) {
                const wpText = wps.map((p, idx) => `${idx + 1}차(${p.x}, ${p.y})`).join(' ➔ ');
                waypointInfoEl.textContent = `경유지(${wps.length}개): ${wpText}`;
                waypointInfoEl.style.color = '#ffd54f';
                clearWaypointBtnEl.style.display = 'inline-block';
            } else {
                waypointInfoEl.textContent = `경유지: 없음 (직선 이동)`;
                waypointInfoEl.style.color = '#aaa';
                clearWaypointBtnEl.style.display = 'none';
            }

            customControlsEl.style.display = 'flex';
        };

        const updateActiveGround = (mutator, logPrefix = "") => {
            const customs = loadCustomHuntingGrounds();
            const target = customs.find(g => g.id === selectedHuntingGround);
            if (!target) return;
            const nextList = mutator(customs, target);
            if (!nextList) return;
            saveCustomHuntingGrounds(nextList);
            renderGroundOptions();
            if (logPrefix) console.log(`${logPrefix} '${target.name}'`);
        };

        renderGroundOptions();

        panel.querySelector('#add-ground-btn').onclick = () => {
            const mapName = getCurrentMapName();
            const pos = getCoords();
            if (!mapName || !pos) {
                alert("현재 맵 또는 좌표를 읽을 수 없습니다.");
                return;
            }

            const rx = Number(pos.x.toFixed(2));
            const ry = Number(pos.y.toFixed(2));
            const defaultLabel = `${mapName} (${rx}, ${ry})`;
            const inputName = prompt(`현재 위치를 기본 사냥터에 추가합니다.\n맵: ${mapName} / 좌표: (${rx}, ${ry})\n\n저장할 사냥터 이름을 입력하세요:`, defaultLabel);

            if (inputName === null) return;
            const finalName = inputName.trim() || defaultLabel;

            const newId = `custom_${Date.now()}`;
            const customs = loadCustomHuntingGrounds();
            customs.push({
                id: newId,
                name: finalName,
                map: mapName,
                x: rx,
                y: ry,
                entryPath: []
            });
            saveCustomHuntingGrounds(customs);

            selectedHuntingGround = newId;
            localStorage.setItem('modak_default_ground', selectedHuntingGround);
            renderGroundOptions();
            console.log(`✅ [커스텀 사냥터 추가] '${finalName}' (${mapName}: ${rx}, ${ry})`);
        };

        panel.querySelector('#add-waypoint-btn').onclick = () => {
            const mapName = getCurrentMapName();
            const pos = getCoords();
            if (!mapName || !pos) {
                alert("현재 맵 또는 좌표를 읽을 수 없습니다.");
                return;
            }

            const rx = Number(pos.x.toFixed(2));
            const ry = Number(pos.y.toFixed(2));

            updateActiveGround((customs, target) => {
                if (mapName !== target.map) {
                    alert(`현재 맵('${mapName}')이 선택한 사냥터의 맵('${target.map}')과 다릅니다.\n'${target.map}' 맵 안의 꺾이는 지점으로 이동한 뒤 눌러주세요.`);
                    return null;
                }
                if (!Array.isArray(target.entryPath)) target.entryPath = [];
                const nextStep = target.entryPath.length + 1;
                if (!confirm(`'${target.name}'의 ${nextStep}차 경유지로 현재 좌표를 추가할까요?\n좌표: (${rx}, ${ry})\n\n(이동 순서: 경유지 1 ➔ 2 ... ➔ 최종 사냥터)`)) return null;
                target.entryPath.push({ x: rx, y: ry });
                console.log(`🚩 [경유지 추가] '${target.name}' ${nextStep}차 경유지: (${rx}, ${ry})`);
                return customs;
            });
        };

        panel.querySelector('#clear-waypoint-btn').onclick = () => {
            updateActiveGround((customs, target) => {
                if (!target.entryPath || target.entryPath.length === 0) return null;
                if (!confirm(`'${target.name}'에 등록된 경유지 ${target.entryPath.length}개를 모두 초기화할까요?`)) return null;
                target.entryPath = [];
                return customs;
            }, "🧹 [경유지 초기화]");
        };

        panel.querySelector('#rename-ground-btn').onclick = () => {
            updateActiveGround((customs, target) => {
                const newName = prompt(`사냥터 이름을 수정합니다.\n(${target.map}: ${target.x}, ${target.y})`, target.name);
                if (newName === null) return null;
                const trimmed = newName.trim();
                if (!trimmed) return null;
                target.name = trimmed;
                return customs;
            }, "✏️ [사냥터 이름 수정]");
        };

        panel.querySelector('#delete-ground-btn').onclick = () => {
            updateActiveGround((customs, target) => {
                if (!confirm(`저장된 사냥터 '${target.name}'을(를) 삭제하시겠습니까?`)) return null;
                const updated = customs.filter(g => g.id !== selectedHuntingGround);
                selectedHuntingGround = updated.length > 0 ? updated[0].id : "";
                if (selectedHuntingGround) localStorage.setItem('modak_default_ground', selectedHuntingGround);
                else localStorage.removeItem('modak_default_ground');
                return updated;
            }, "🗑️ [커스텀 사냥터 삭제]");
        };

        const header = panel.querySelector('#bot-header');
        let isDragging = false;
        let startX, startY, initialLeft, initialTop;

        header.addEventListener('mousedown', (e) => {
            isDragging = true;
            startX = e.clientX;
            startY = e.clientY;

            const rect = panel.getBoundingClientRect();
            initialLeft = rect.left;
            initialTop = rect.top;

            panel.style.bottom = 'auto';
            panel.style.right = 'auto';
            panel.style.left = initialLeft + 'px';
            panel.style.top = initialTop + 'px';

            const onMouseMove = (moveEvt) => {
                if (!isDragging) return;
                const dx = moveEvt.clientX - startX;
                const dy = moveEvt.clientY - startY;
                panel.style.left = (initialLeft + dx) + 'px';
                panel.style.top = (initialTop + dy) + 'px';
            };

            const onMouseUp = () => {
                if (isDragging) {
                    isDragging = false;
                    document.removeEventListener('mousemove', onMouseMove);
                    document.removeEventListener('mouseup', onMouseUp);

                    const finalRect = panel.getBoundingClientRect();
                    localStorage.setItem('modak_ui_pos_x', finalRect.left);
                    localStorage.setItem('modak_ui_pos_y', finalRect.top);
                }
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });

        bindToggle('#toggle-raid-btn', () => isRaidHuntingEnabled, (v) => { isRaidHuntingEnabled = v; }, 'modak_raid_hunt_enabled');
        panel.querySelector('#open-raid-filter-btn').onclick = openRaidFilterModal;

        bindToggle('#toggle-boss-btn', () => isBossHuntingEnabled, (v) => { isBossHuntingEnabled = v; }, 'modak_boss_hunt_enabled', (next) => {
            if (bossTimeAreaEl) bossTimeAreaEl.style.opacity = next ? '1' : '0.45';
        });
        panel.querySelector('#open-boss-filter-btn').onclick = openBossFilterModal;

        bindSelect('#shop-slot-select', 'modak_shop_slot_threshold', (val) => {
            shopSellSlotThreshold = val;
            maintenancePauseUntil = 0;
            console.log(`[정비 설정] 정비 시작 슬롯 기준 '${shopSellSlotThreshold}칸 이상'으로 변경 완료`);
        });

        bindSelect('#shop-interval-select', 'modak_shop_check_interval', (val) => {
            shopCheckIntervalMin = val;
            lastInventoryCheckTime = Date.now();
            console.log(`[정비 설정] 정기 인벤토리 체크 주기 '${shopCheckIntervalMin > 0 ? shopCheckIntervalMin + '분' : '사용안함'}'(으)로 변경 완료`);
        });

        panel.querySelectorAll('.sell-grade-chk').forEach(chk => {
            chk.onchange = () => {
                shopSellGrades = Array.from(panel.querySelectorAll('.sell-grade-chk:checked')).map(el => el.value);
                localStorage.setItem('modak_shop_sell_grades', JSON.stringify(shopSellGrades));
                maintenancePauseUntil = 0;
                console.log(`[상점 설정] 판매 등급: [${shopSellGrades.join(', ') || '없음'}]`);
            };
        });

        bindToggle('#toggle-shop-btn', () => isShopSellEnabled, (v) => { isShopSellEnabled = v; }, 'modak_shop_sell_enabled', () => {
            maintenancePauseUntil = 0;
            updateMaintBoxOpacity();
        });
        bindToggle('#toggle-option-sell-btn', () => isOptionSellEnabled, (v) => { isOptionSellEnabled = v; }, 'modak_shop_option_sell_enabled', () => {
            maintenancePauseUntil = 0;
            updateMaintBoxOpacity();
        });
        panel.querySelector('#open-option-sell-btn').onclick = openOptionSellModal;

        bindSelect('#enhance-level-select', 'modak_auto_enhance_level', (val) => {
            autoEnhanceTargetLevel = val;
            console.log(`[자동 강화 설정] 목표 수치 '+${autoEnhanceTargetLevel}'(으)로 변경 완료`);
        });
        bindToggle('#toggle-enhance-btn', () => isAutoEnhanceEnabled, (v) => { isAutoEnhanceEnabled = v; }, 'modak_auto_enhance_enabled', updateMaintBoxOpacity);
        bindToggle('#toggle-storage-btn', () => isStorageDepositEnabled, (v) => { isStorageDepositEnabled = v; }, 'modak_storage_deposit_enabled', () => {
            maintenancePauseUntil = 0;
            updateMaintBoxOpacity();
        });
        panel.querySelector('#start-h').onchange = (e) => {
            bossHuntStartHour = parseInt(e.target.value, 10);
            localStorage.setItem('modak_boss_start_hour', bossHuntStartHour);
        };
        panel.querySelector('#end-h').onchange = (e) => {
            bossHuntEndHour = parseInt(e.target.value, 10);
            localStorage.setItem('modak_boss_end_hour', bossHuntEndHour);
        };

        groundSelectEl.addEventListener('click', () => window.focus());
        groundSelectEl.onchange = (e) => {
            selectedHuntingGround = e.target.value;
            localStorage.setItem('modak_default_ground', selectedHuntingGround);
            renderGroundOptions();
            console.log(`[사냥터 설정] '${selectedHuntingGround}'(으)로 변경 완료`);
            groundSelectEl.blur();
        };

        const toggleBtn = panel.querySelector('#bot-toggle');
        const content = panel.querySelector('#bot-content');
        toggleBtn.addEventListener('mousedown', (e) => e.stopPropagation());
        toggleBtn.onclick = () => {
            isUiCollapsed = !isUiCollapsed;
            content.style.display = isUiCollapsed ? 'none' : 'block';
            toggleBtn.textContent = isUiCollapsed ? '[펼치기]' : '[접기]';
        };

        const maintTimerEl = panel.querySelector('#maint-timer-display');
        const updateMaintTimerUI = () => {
            if (!maintTimerEl || isUiCollapsed) return;
            const anyMaint = isShopSellEnabled || isOptionSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;
            if (!isMasterBotEnabled || !anyMaint || shopCheckIntervalMin <= 0) {
                maintTimerEl.textContent = '--:--';
                maintTimerEl.style.color = '#888';
                return;
            }
            const now = Date.now();
            if (now < maintenancePauseUntil) {
                const pauseRemainSec = Math.max(0, Math.ceil((maintenancePauseUntil - now) / 1000));
                const pm = String(Math.floor(pauseRemainSec / 60)).padStart(2, '0');
                const ps = String(pauseRemainSec % 60).padStart(2, '0');
                maintTimerEl.textContent = `유예 ${pm}:${ps}`;
                maintTimerEl.style.color = '#ff8a80';
                return;
            }
            const targetTime = lastInventoryCheckTime + shopCheckIntervalMin * 60 * 1000;
            const remainMs = targetTime - now;
            if (remainMs <= 0) {
                maintTimerEl.textContent = '곧 점검';
                maintTimerEl.style.color = '#81c784';
            } else {
                const totalSec = Math.ceil(remainMs / 1000);
                const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
                const s = String(totalSec % 60).padStart(2, '0');
                maintTimerEl.textContent = `⏱ ${m}:${s}`;
                maintTimerEl.style.color = '#ffd54f';
            }
        };
        updateMaintTimerUI();
        setInterval(updateMaintTimerUI, 1000);
    }

    // 💡 채팅 감시 (월드 이벤트 출현 예고 + [소식] 공략 성공 + '전리품 ' 로그 + 가방 가득 참 시스템 메시지 감지)
    const processedMessages = new Set();
    function markAndReturnIfCurrent(bossIdx, reason) {
        markBossDefeated(bossIdx, reason);
        if (bossIdx === currentBossIndex) {
            scheduleRallyReturn();
        }
    }

    function handleChatFeedItem(node) {
        const textEl = node.querySelector('.chat-msg-text');
        const timeEl = node.querySelector('.chat-msg-time');
        if (!textEl) return;

        const text = (textEl.textContent || "").trim();
        const dt = timeEl ? timeEl.getAttribute('datetime') : '';
        const id = `${dt}_${text}`;
        if (processedMessages.has(id)) return;
        processedMessages.add(id);

        if (processedMessages.size > 500) {
            const firstKey = processedMessages.values().next().value;
            processedMessages.delete(firstKey);
        }

        // 1. 채팅에서 '전리품 ' 확인 시 처치 확정 + 딜레이 후 돌아가기 실행
        if (isBossLootFeedItem(node)) {
            if (currentBossIndex !== -1 || isHandlingDeath) {
                console.log(`🎁 [전리품 감지] "${text}" — 잠시 후 돌아가기 버튼을 실행합니다.`);
                if (currentBossIndex !== -1) {
                    markAndReturnIfCurrent(currentBossIndex, "채팅 '전리품 ' 메시지 감지");
                } else {
                    scheduleRallyReturn();
                }
            }
            return;
        }

        // 2. 채팅에서 '[소식] ... 공략 성공!' 확인 시 처치 확정 및 딜레이 후 복귀 시도
        if (text.includes("공략 성공!")) {
            const matchedSuccess = BOSS_ENTRIES.find(([_, b]) => text.includes(b.name));
            if (matchedSuccess) {
                markAndReturnIfCurrent(matchedSuccess[0], "채팅 '공략 성공!' 소식 감지");
            }
            return;
        }

        if (node.classList.contains('is-system') && text.includes("보관 공간이 부족해 아이템을 획득하지 못했습니다")) {
            if (!isMasterBotEnabled) return;
            if (isBossActive(currentBossIndex)) return;
            if (Date.now() < maintenancePauseUntil) return;
            const now = Date.now();
            if (now - lastBagFullTriggerTime > 60000) {
                lastBagFullTriggerTime = now;
                isBagFullPending = true;
                console.log("🚨 [가방 포화 감지] 시스템 메시지 확인! 즉시 상점·강화·보관함 정비 루틴을 시작합니다.");
                if (!isEngagingBoss && !isReturning && !isHandlingDeath) {
                    returnToDefaultHuntingGround();
                }
            }
            return;
        }

        if (!node.classList.contains('is-world_event')) return;

        const matchedEntry = BOSS_ENTRIES.find(([_, b]) => text.includes(b.name));
        if (!matchedEntry) return;

        const [bIdx, bInfo] = matchedEntry;
        const bName = bInfo.name;

        if (text.includes("출현")) {
            if (isBossOnCooldown(bIdx)) {
                console.log(`⏭️ [채팅 스킵: 쿨다운] [${bIdx}] ${bName}`);
                return;
            }
            if (currentBossIndex === bIdx && isEngagingBoss) {
                return;
            }
            if (bInfo.kind === "raid" && !isScheduledBossAllowedNow(bIdx)) {
                console.log(`⏰ [정시 레이드 시간 미체크] [${bIdx}] ${bName} (체크 해제된 출현 시간대이므로 건너뜁니다)`);
                return;
            }

            defeatedBosses.delete(bIdx);
            joinedRallyBosses.delete(bIdx);
            if (/60\s*초\s*후/.test(text)) {
                bossSpawnNoticeAt.set(bIdx, Date.now());
            }

            console.log(`[출현 감지] [${bIdx}] ${bName}`);
            if (!shouldEngageBoss(bIdx, true)) return;

            const reactionDelay = Math.floor(Math.random() * 251) + 900;
            setTimeout(() => startBossEngagement(bIdx, bName), reactionDelay);
        }
    }

    let rafScheduled = false;
    let pendingCheckDeath = false;
    let pendingScanRally = false;
    const pendingChatNodes = new Set();

    function flushMutations() {
        rafScheduled = false;
        const shouldCheckDeath = pendingCheckDeath;
        const shouldScanRally = pendingScanRally;
        const nodes = Array.from(pendingChatNodes);
        pendingCheckDeath = false;
        pendingScanRally = false;
        pendingChatNodes.clear();

        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            if (node.isConnected) handleChatFeedItem(node);
        }
        if (shouldCheckDeath) checkAndHandleDeath();
        if (shouldScanRally) scanWorldRallyJoinSlot();
    }

    const observer = new MutationObserver((mutations) => {
        for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (m.type === 'attributes') {
                const target = m.target;
                if (target && target.nodeType === 1) {
                    if (!pendingScanRally && target.closest?.('.world-rally-slot')) {
                        pendingScanRally = true;
                    } else if (!pendingCheckDeath && target.closest?.('.death-overlay')) {
                        pendingCheckDeath = true;
                    }
                }
                continue;
            }

            for (let j = 0; j < m.addedNodes.length; j++) {
                const n = m.addedNodes[j];
                if (!n) continue;

                if (n.nodeType === 3) {
                    const parentFeed = n.parentElement?.closest?.('.chat-feed-item');
                    if (parentFeed) pendingChatNodes.add(parentFeed);
                    continue;
                }

                if (n.nodeType !== 1) continue;

                if (!pendingCheckDeath && (n.classList?.contains('death-overlay') || n.querySelector?.('div.death-overlay'))) {
                    pendingCheckDeath = true;
                }
                if (!pendingScanRally && (n.closest?.('.world-rally-slot') || n.querySelector?.('.world-rally-slot'))) {
                    pendingScanRally = true;
                }

                if (n.classList?.contains('chat-feed-item')) {
                    pendingChatNodes.add(n);
                } else {
                    const parentFeed = n.closest?.('.chat-feed-item');
                    if (parentFeed) pendingChatNodes.add(parentFeed);
                    n.querySelectorAll?.('.chat-feed-item').forEach(item => pendingChatNodes.add(item));
                }
            }
        }

        if (!rafScheduled && (pendingCheckDeath || pendingScanRally || pendingChatNodes.size > 0)) {
            rafScheduled = true;
            requestAnimationFrame(flushMutations);
        }
    });
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'disabled', 'aria-disabled']
    });

    window.addEventListener('load', createSettingsUI);
    if (document.readyState === 'complete' || document.readyState === 'interactive') createSettingsUI();

    if (DEBUG_HELPERS) {
        // 💡 [테스트 전용 강제 중단 및 이동 검증 헬퍼]
        window.testStop = async () => {
            console.log("🛑 [테스트 강제 중단] 모든 이동/출동 상태 및 쿨다운 목록을 즉시 초기화합니다.");
            resetRunState();
            BOSS_COOLDOWN_UNTIL.clear();
            joinedRallyBosses.clear();
            bossSpawnNoticeAt.clear();
            isReturningViaRally = false;
            currentBossIndex = -1;
            await setAutoHunting(false);
        };

        window.testBossMove = async (bossIndex) => {
            const targetInfo = BOSS_TARGETS[bossIndex];
            if (!targetInfo) {
                console.log(`❌ 존재하지 않는 번호입니다: ${bossIndex}`);
                return;
            }
            await window.testStop();
            const myToken = ++runToken;
            console.log(`🧪 [이동 전용 테스트] [${bossIndex}] ${targetInfo.name} (${targetInfo.map}) 이동 시작...`);

            const joined = await tryJoinBossViaRally(bossIndex, myToken);
            const mapOk = joined ? true : await navigateToMap(targetInfo.map, myToken);
            if (!mapOk || myToken !== runToken) {
                console.log(`❌ [테스트 실패/중단] 맵 이동 실패 (${targetInfo.map})`);
                return false;
            }

            if (!joined) {
                await ensureMount(3, myToken);
                const arrived = await glideAlongPath({
                    entryPath: targetInfo.entryPath || [],
                    goalX: targetInfo.x,
                    goalY: targetInfo.y,
                    goalRadiusX: 3.2,
                    goalRadiusY: 2.5,
                    goalTimeoutSec: 20,
                    token: myToken
                });
                console.log(`${arrived ? '✅ [이동 테스트 성공]' : '⚠️ [이동 타임아웃]'} [${bossIndex}] ${targetInfo.name} 도착 완료 (전투 대기 생략)`);
                return arrived;
            }

            console.log(`✅ [월드 랠리 텔레포트 테스트 성공] [${bossIndex}] ${targetInfo.name} 도착 완료`);
            return true;
        };

        window.testCoords = getCoords;
        window.testGlide = glideToTarget;
        window.testNavigate = navigateToMap;
        window.testBossTask = startBossEngagement;
        window.testMoveHuntingGround = returnToDefaultHuntingGround;
        window.testCheckBag = checkInventorySlotCount;
        window.testShop = visitShopAndSellItems;
        window.testBlacksmith = visitBlacksmithAndEnhance;
        window.testStorage = visitStorageAndDeposit;
        window.testRallyJoin = tryJoinBossViaRally;
        window.testRallyReturn = tryReturnViaRally;
        window.testMarkDefeated = markBossDefeated;
    }

    console.log(`모닥 온라인 자동화 v${BOT_VERSION} 로딩 완료!`);
})();
