// ==UserScript==
// @name         모닥 온라인 자동화 v4.53
// @namespace    http://tampermonkey.net/
// @version      4.53
// @description  모닥 온라인 랠리 출현 50초 대기 후 전투 참여·맵 도착 확인·자동 사냥 ON·채팅 감시 복귀·포탈 축 순차 보정·보관함 빈칸 한도 예치
// @match        https://modakmmo.com/*
// @updateURL    https://raw.githubusercontent.com/corestandard/mo/refs/heads/main/mo.js
// @downloadURL  https://raw.githubusercontent.com/corestandard/mo/refs/heads/main/mo.js
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // 💡 [전체 캠프파이어 좌표 - 최신 맵 기준 갱신]
    const CAMPFIRES = {
        "모닥 마을": { x: 167.81, y: 256.69, wpIndex: 0 },
        "망자의 묘지": { x: 579.00, y: 338.75, wpIndex: 1 },
        "잊혀진 고성 중앙부": { x: 819.00, y: 171.25, wpIndex: 2 },
        "뼈바람 협곡": { x: 126.50, y: 472.42, wpIndex: 3 },
        "붉은숲 피난처": { x: 64.00, y: 646.25, wpIndex: 4 },
        "고요한 숲길": { x: 251.50, y: 710.00, wpIndex: 5 },
        "난파선 해변": { x: 829.00, y: 645.00, wpIndex: 6 },
        "해안 마을": { x: 1051.50, y: 731.25, wpIndex: 7 },
        "왕성": { x: 1366.50, y: 726.25, wpIndex: 8 }
    };

    const TOWN_SHOP = { x: 121.51, y: 243.05 };
    const TOWN_BLACKSMITH = { x: 133.39, y: 268.21 };
    const TOWN_STORAGE = { x: 156.55, y: 263.31 };

    // 💡 [보스 목록 및 출현 맵 - 최신 좌표 반영]
    const BOSS_TARGETS = {
        0: { map: "망국의 기록보관소", x: 720.63, y: 120.37, name: "악몽의 집합체" },
        1: { map: "망국의 병기창", entryPath: [{ x: 842.97, y: 248.57 }], x: 927.39, y: 254.21, name: "망국의 마도병기" },
        2: { map: "잊혀진 고성 입구", x: 697.85, y: 186.39, name: "망령 공성대장" },
        3: { map: "망자의 묘지", x: 578.88, y: 249.15, name: "공허의 해골마도사" },
        4: { map: "평원", x: 370.97, y: 318.19, name: "고대 점액군주" },
        5: { map: "황야", x: 459.12, y: 391.85, name: "태양가시 거수" },
        6: { map: "그늘숲", x: 89.69, y: 380.29, name: "스컬 워로드" },
        7: { map: "협곡 진입로", x: 74.74, y: 443.19, name: "뼈바람 포식자" },
        8: { map: "수호자의 안식처", x: 110.37, y: 605.32, name: "뒤틀린 태초목" },
        9: { map: "붉은숲 피난처", x: -0.09, y: 660.75, name: "붉은송곳니 우두머리" },
        10: { map: "고요한 숲길", x: 201.04, y: 715.99, name: "숲길의 두 사슴" },
        11: { map: "암초섬", x: 627.42, y: 702.69, name: "파도파괴자" },
        12: { map: "해적의 본거지", x: 561.87, y: 632.67, name: "선장 큐알" },
        13: { map: "잿빛 들판", x: 1140.05, y: 656.38, name: "철갑 채굴기" }
    };

    // 💡 [정시 월드레이드 출현 시간표 (KST)] — 체크박스별 개별 제어 대상
    const SCHEDULED_BOSS_HOURS = {
        1: [5, 11, 22],   // 망국의 마도병기: 05:00, 11:00, 22:00
        10: [4, 12, 21]   // 숲길의 두 사슴: 04:00, 12:00, 21:00
    };

    function getBossScheduleEnabled(bossIndex, hour) {
        const idx = Number(bossIndex);
        const h = Number(hour);
        const saved = localStorage.getItem(`modak_boss_sched_${idx}_${h}`);
        if (saved !== null) return saved === 'true';
        return h >= 8;
    }

    function setBossScheduleEnabled(bossIndex, hour, enabled) {
        localStorage.setItem(`modak_boss_sched_${Number(bossIndex)}_${Number(hour)}`, String(enabled));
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

    // 💡 [기본 보스 우선순위 초기값]
    const DEFAULT_TIER1_BOSSES = new Set([1, 10]);
    const DEFAULT_TIER2_BOSSES = new Set([11, 12, 13]);

    function getBossTier(bossIndex) {
        const idx = Number(bossIndex);
        const saved = localStorage.getItem(`modak_boss_tier_${idx}`);
        if (saved === '1' || saved === '2' || saved === '3') {
            return parseInt(saved, 10);
        }
        if (DEFAULT_TIER1_BOSSES.has(idx)) return 1;
        if (DEFAULT_TIER2_BOSSES.has(idx)) return 2;
        return 3;
    }

    function setBossTier(bossIndex, tier) {
        localStorage.setItem(`modak_boss_tier_${Number(bossIndex)}`, String(tier));
    }

    // 💡 [보스 재출동 방지 쿨다운] 처치/복귀 후 5분간 동일 보스 잔상 재출동 차단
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

    // 💡 [보스 전용 좌표 오류 맵 임시 격리(Circuit Breaker)]
    const BROKEN_BOSS_MAPS = new Map();
    const BROKEN_MAP_COOLDOWN_MS = 30 * 60 * 1000;

    function markBossMapBroken(mapName, reason = "") {
        if (!mapName) return;
        BROKEN_BOSS_MAPS.set(mapName, Date.now() + BROKEN_MAP_COOLDOWN_MS);
        console.warn(`🚨 [안전장치 작동] '${mapName}' 보스 이동 실패로 30분간 보스 출동에서 격리합니다. ${reason}`);
    }

    function isBossMapBroken(mapName) {
        const expire = BROKEN_BOSS_MAPS.get(mapName);
        if (!expire) return false;
        if (Date.now() > expire) {
            BROKEN_BOSS_MAPS.delete(mapName);
            return false;
        }
        return true;
    }

    // 💡 [기본 내장 사냥터 제거됨 — '+ 현재 위치'로 직접 추가한 사냥터만 사용]
    const DEFAULT_HUNTING_GROUNDS = [];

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

    function getAllHuntingGrounds() {
        return [...DEFAULT_HUNTING_GROUNDS, ...loadCustomHuntingGrounds()];
    }

    // 💡 [월드맵 맵 간 연결 그래프 데이터 - 최신 좌표 반영]
    const MAP_EDGES = {
        "모닥 마을": [
            { to: "평원", portal: { x: 144.55, y: 228.20 } }
        ],
        "평원": [
            { to: "모닥 마을", portal: { x: 157.80, y: 234.93 } },
            { to: "그늘숲", portal: { x: 127.35, y: 273.13 } },
            { to: "황야", portal: { x: 264.31, y: 287.81 } }
        ],
        "황야": [
            { to: "평원", portal: { x: 282.41, y: 295.00 } },
            { to: "망자의 묘지", portal: { x: 435.78, y: 268.04 } }
        ],
        "망자의 묘지": [
            { to: "황야", portal: { x: 524.75, y: 318.63 } },
            { to: "잊혀진 고성 입구", portal: { x: 632.02, y: 265.80 } }
        ],
        "잊혀진 고성 입구": [
            { to: "망자의 묘지", portal: { x: 647.86, y: 258.19 } },
            { to: "잊혀진 고성 중앙부", portal: { x: 751.02, y: 204.87 } }
        ],
        "잊혀진 고성 중앙부": [
            { to: "잊혀진 고성 입구", portal: { x: 767.75, y: 197.84 } },
            { to: "망국의 병기창", portal: { x: 868.50, y: 196.68 } },
            { to: "망국의 기록보관소", portal: { x: 765.57, y: 144.03 } }
        ],
        "망국의 병기창": [
            { to: "잊혀진 고성 중앙부", portal: { x: 881.69, y: 204.41 }, waypoints: [{ x: 842.97, y: 248.57 }] }
        ],
        "망국의 기록보관소": [
            { to: "잊혀진 고성 중앙부", portal: { x: 720.63, y: 120.37 } }
        ],
        "뼈바람 협곡": [
            { to: "협곡 진입로", portal: { x: 93.94, y: 474.95 } }
        ],
        "협곡 진입로": [
            { to: "뼈바람 협곡", portal: { x: 90.73, y: 468.81 } },
            { to: "그늘숲", portal: { x: 104.58, y: 410.18 } }
        ],
        "그늘숲": [
            { to: "평원", portal: { x: 189.58, y: 337.76 } },
            { to: "협곡 진입로", portal: { x: 110.15, y: 406.57 } }
        ],
        "붉은숲 피난처": [
            { to: "수호자의 안식처", portal: { x: 125.77, y: 635.33 } },
            { to: "고요한 숲길", portal: { x: 35.06, y: 660.16 } }
        ],
        "수호자의 안식처": [
            { to: "붉은숲 피난처", portal: { x: 136.93, y: 628.94 } }
        ],
        "고요한 숲길": [
            { to: "붉은숲 피난처", portal: { x: 51.72, y: 670.36 } }
        ],
        "난파선 해변": [
            { to: "암초섬", portal: { x: 728.41, y: 661.72 } }
        ],
        "암초섬": [
            { to: "난파선 해변", portal: { x: 714.20, y: 667.29 } },
            { to: "해적의 본거지", portal: { x: 608.95, y: 682.00 }, waypoints: [{ x: 630.83, y: 704.08 }] }
        ],
        "해적의 본거지": [
            { to: "암초섬", portal: { x: 596.47, y: 676.46 } }
        ],
        "해안 마을": [
            { to: "잿빛 들판", portal: { x: 1146.27, y: 719.16 } }
        ],
        "잿빛 들판": [
            { to: "해안 마을", portal: { x: 1153.94, y: 713.90 } },
            { to: "왕성", portal: { x: 1229.03, y: 701.41 } }
        ],
        "왕성": [
            { to: "잿빛 들판", portal: { x: 1238.94, y: 705.03 }, waypoints: [{ x: 1310.96, y: 746.26 }] }
        ]
    };

    const ALL_SELL_GRADES = ["노멀", "매직", "레어"];
    function loadSellGrades() {
        try {
            const raw = localStorage.getItem('modak_shop_sell_grades');
            if (!raw) return ["노멀", "매직", "레어"];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : ["노멀", "매직", "레어"];
        } catch (e) {
            return ["노멀", "매직", "레어"];
        }
    }

    let isMasterBotEnabled = localStorage.getItem('modak_master_bot_enabled') !== 'false';
    let selectedHuntingGround = localStorage.getItem('modak_default_ground') || "";
    let isBossHuntingEnabled = localStorage.getItem('modak_boss_hunt_enabled') !== 'false';
    let isShopSellEnabled = localStorage.getItem('modak_shop_sell_enabled') !== 'false';
    let shopSellSlotThreshold = parseInt(localStorage.getItem('modak_shop_slot_threshold') ?? '50', 10);
    let shopCheckIntervalMin = parseInt(localStorage.getItem('modak_shop_check_interval') ?? '30', 10);
    let shopSellGrades = loadSellGrades();
    let isStorageDepositEnabled = localStorage.getItem('modak_storage_deposit_enabled') !== 'false';
    let isAutoEnhanceEnabled = localStorage.getItem('modak_auto_enhance_enabled') !== 'false';
    let autoEnhanceTargetLevel = parseInt(localStorage.getItem('modak_auto_enhance_level') ?? '8', 10);
    let bossHuntStartHour = parseInt(localStorage.getItem('modak_boss_start_hour') ?? '0', 10);
    let bossHuntEndHour = parseInt(localStorage.getItem('modak_boss_end_hour') ?? '24', 10);

    let lastInventoryCheckTime = Date.now();
    let lastBagFullTriggerTime = 0;
    let isBagFullPending = false;
    let maintenancePauseUntil = 0;

    // 💡 월드 랠리 상태 추적 (중복 클릭 방지 & 연쇄 보스 점프 시 '돌아가기' 오복귀 차단)
    let isOnRallyTrip = false;
    let isChainedRallyJump = false;
    let isReturningViaRally = false;
    const joinedRallyBosses = new Set();
    // 💡 보스 출현 예고(60초 전) 감지 시각 기록 — 전투 합류 시 50초 경과 대기용
    const bossSpawnNoticeAt = new Map();
    const RALLY_JOIN_WAIT_AFTER_NOTICE_MS = 50000;

    let runToken = 0;
    let activeWorkerId = 0;

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const randomSleep = (minMs, maxMs) => new Promise(r => setTimeout(r, Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs));

    const isAborted = (token, bossIdx = -1) =>
        token !== runToken || isHandlingDeath || (bossIdx !== -1 && defeatedBosses.has(bossIdx));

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

    // 💡 [보스 전리품 채팅 로그 판별기] 일반 필드 드롭과 분리
    function isBossLootFeedItem(node) {
        if (!node || !node.classList || !node.classList.contains('is-loot')) return false;
        const textEl = node.querySelector('.chat-msg-text');
        if (!textEl) return false;

        const firstChild = textEl.firstElementChild;
        return (firstChild && firstChild.tagName === 'SPAN' && /^전리품\b/.test(firstChild.textContent.trim())) ||
               /^전리품\b/.test(textEl.textContent.trim());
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
        if (isHandlingDeath || document.querySelector('div.death-overlay')) return false;
        if (!isAutoHuntingActive()) {
            console.log(`⚔️ [자동 사냥 ON] ${contextLabel ? `${contextLabel} 후 ` : ''}자동 사냥이 꺼져 있어 활성화합니다.`);
            await setAutoHunting(true);
        }
        return isAutoHuntingActive();
    }

    // 💡 [월드 랠리(보스 전투 참여 / 돌아가기) 버튼 제어기]
    function isRallyJoinLabelText(text) {
        return text.includes("전투 참여") || text.includes("전투 합류");
    }

    function getWorldRallyReturnButton() {
        if (document.querySelector('div.death-overlay')) return null;

        const cards = document.querySelectorAll('.world-rally-slot button.world-rally-card');
        for (let i = 0; i < cards.length; i++) {
            const card = cards[i];
            if (card.disabled || card.hasAttribute('disabled')) continue;
            const caption = card.querySelector('.world-rally-caption strong')?.innerText.trim() || "";
            if (caption === "돌아가기" || caption.includes("돌아가기")) {
                return card;
            }
        }
        return null;
    }

    function getWorldRallyJoinButton(bossName = "") {
        const cards = document.querySelectorAll('.world-rally-slot button.world-rally-card');
        for (let i = 0; i < cards.length; i++) {
            const card = cards[i];
            if (card.disabled || card.hasAttribute('disabled') || card.getAttribute('aria-disabled') === 'true') continue;
            const joinLabel = card.querySelector('.world-rally-join-label');
            const labelText = (joinLabel ? joinLabel.innerText : card.innerText || "").trim();
            const caption = card.querySelector('.world-rally-caption strong')?.innerText.trim() || "";
            if (caption === "돌아가기" || caption.includes("돌아가기")) continue;

            const isJoinCard = card.classList.contains('is-join') || isRallyJoinLabelText(labelText);
            if (!isJoinCard) continue;

            if (!bossName || caption.includes(bossName)) {
                return { button: card, bossName: caption };
            }
        }
        return null;
    }

    // 💡 출현 예고(60초 전) 이후 50초(출현 약 10초 전)가 될 때까지 대기
    async function waitUntilRallyJoinWindow(bossIndex, token = runToken, immediateIfNoNotice = false) {
        const noticeAt = bossSpawnNoticeAt.get(Number(bossIndex));
        if (!noticeAt) {
            if (immediateIfNoNotice) return true;
            return true;
        }

        const targetJoinTime = noticeAt + RALLY_JOIN_WAIT_AFTER_NOTICE_MS;
        const remainMs = targetJoinTime - Date.now();
        if (remainMs <= 0) return true;

        console.log(`⏳ [합류 대기] '${BOSS_TARGETS[bossIndex]?.name || "보스"}' 출현 약 10초 전(${(remainMs / 1000).toFixed(1)}초 후)에 전투 합류를 실행합니다.`);
        let lastLogSec = Math.ceil(remainMs / 1000);

        while (Date.now() < targetJoinTime) {
            if (isAborted(token, bossIndex)) return false;
            const leftMs = targetJoinTime - Date.now();
            const leftSec = Math.max(0, Math.ceil(leftMs / 1000));
            if (leftSec > 0 && leftSec !== lastLogSec && leftSec % 10 === 0) {
                lastLogSec = leftSec;
                console.log(`  -> [합류 카운트다운] '${BOSS_TARGETS[bossIndex]?.name || "보스"}' 합류까지 약 ${leftSec}초 남음...`);
            }
            await sleep(Math.min(250, Math.max(50, leftMs)));
        }
        return true;
    }

    // 1. 전투 참여(50초 대기 후) -> 해당 보스 맵 도착 및 돌아가기 카드 전환 확인 -> 자동 사냥 ON
    async function tryJoinBossViaRally(bossIndex, token = runToken, immediateIfNoNotice = false) {
        const targetInfo = BOSS_TARGETS[bossIndex];
        if (!targetInfo) return false;
        if (isBossOnCooldown(bossIndex) || defeatedBosses.has(bossIndex)) return false;

        const windowOk = await waitUntilRallyJoinWindow(bossIndex, token, immediateIfNoNotice);
        if (!windowOk || isAborted(token, bossIndex)) return false;

        let rally = null;
        const appearWaitStart = Date.now();
        while (Date.now() - appearWaitStart < 8000) {
            if (isAborted(token, bossIndex)) return false;
            rally = getWorldRallyJoinButton(targetInfo.name);
            if (rally) break;
            await sleep(200);
        }
        if (!rally) return false;

        for (let attempt = 1; attempt <= 3; attempt++) {
            if (isAborted(token, bossIndex)) return false;
            rally = getWorldRallyJoinButton(targetInfo.name);
            if (!rally) return false;

            const beforePos = getCoords();
            console.log(`⚡ [월드 랠리 합류] '${targetInfo.name}' 전투 참여 버튼 클릭 (${attempt}/3)`);
            await ensureLootPanelClosed(1000);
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
                    if (isOnRallyTrip) {
                        isChainedRallyJump = true;
                    }
                    isOnRallyTrip = true;
                    console.log(`🎯 [보스 맵 도착 확인] '${targetInfo.map}' 진입 완료 — 자동 사냥을 점검합니다.`);
                    await ensureAutoHuntingAfterRally(`'${targetInfo.name}' 전투 참여`);
                    return true;
                }
                await sleep(150);
            }
            await sleep(300);
        }
        return false;
    }

    // 2. 사냥 중에는 처치 확정(defeatedBosses: '공략 성공!' 소식 또는 '전리품 ') 시까지 자동 사냥 유지
    async function huntBossAndLoot(timeoutSec = 300, token = runToken) {
        await setAutoHunting(true);
        const startTime = Date.now();

        while (Date.now() - startTime < timeoutSec * 1000) {
            await sleep(500);
            if (token !== runToken || isHandlingDeath || document.querySelector('div.death-overlay')) return "dead";

            if (defeatedBosses.has(currentBossIndex)) {
                await randomSleep(300, 500);
                return true;
            }

            const curTier = getBossTier(currentBossIndex);
            if (curTier > 1 &&
                bossQueue.some(b => getBossTier(b.index) < curTier && !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) {
                console.log(`  -> [긴급 탈출] 상위 우선순위 보스 출현으로 현재 보스(${curTier}순위) 취소`);
                return "urgent_switch";
            }
        }

        setBossCooldown(currentBossIndex, 5 * 60 * 1000);
        return false;
    }

    async function tryReturnViaRally(token = runToken) {
        if (isReturningViaRally) return false;
        isReturningViaRally = true;
        try {
            if (isChainedRallyJump) {
                console.log(`⚠️ [돌아가기 생략] 연쇄 텔레포트 상태이므로 직전 보스 지역 오복귀 방지를 위해 '돌아가기' 버튼을 건너뜁니다.`);
                isOnRallyTrip = false;
                isChainedRallyJump = false;
                return false;
            }

            const returnBtn = getWorldRallyReturnButton();
            if (!returnBtn) {
                isOnRallyTrip = false;
                return false;
            }

            const prevMap = getCurrentMapName();
            const prevPos = getCoords();
            console.log(`↩️ [월드 랠리 복귀] '돌아가기' 버튼 감지 — 직전 위치로 복귀를 실행합니다.`);
            await ensureLootPanelClosed(1200);
            await closeStorageAndWrongPanels();

            for (let attempt = 1; attempt <= 3; attempt++) {
                if (isHandlingDeath) return false;
                const btn = getWorldRallyReturnButton();
                if (!btn) break;

                forceClickElement(btn);
                const waitStart = Date.now();
                while (Date.now() - waitStart < 4000) {
                    if (isHandlingDeath) return false;
                    const curMap = getCurrentMapName();
                    const curPos = getCoords();
                    const movedDist = (prevPos && curPos) ? Math.hypot(curPos.x - prevPos.x, curPos.y - prevPos.y) : 0;

                    if ((curMap && curMap !== prevMap) || movedDist > 12 || !getWorldRallyReturnButton()) {
                        await randomSleep(300, 500);
                        isOnRallyTrip = false;
                        isChainedRallyJump = false;
                        console.log(`✅ [월드 랠리 복귀 완료] 현재 위치: '${curMap}'`);
                        await ensureAutoHuntingAfterRally("돌아가기");
                        return true;
                    }
                    await sleep(150);
                }
            }
            isOnRallyTrip = false;
            isChainedRallyJump = false;
            return false;
        } finally {
            isReturningViaRally = false;
        }
    }

    let lastMinimapExpandClick = 0;
    function getCoords() {
        const minimapBtn = document.getElementById('hud-minimap-row');
        if (minimapBtn && minimapBtn.getAttribute('aria-expanded') === 'false') {
            if (Date.now() - lastMinimapExpandClick > 800) {
                lastMinimapExpandClick = Date.now();
                console.log("🗺️ [미니맵 자동 펼침] 미니맵이 접혀 있어 자동으로 엽니다.");
                forceClickElement(minimapBtn);
            }
            return null;
        }

        const svg = document.querySelector('svg.hud-minimap-image');
        if (!svg) return null;

        const playerDot = svg.querySelector('circle.map-player-dot');
        if (playerDot) {
            const cx = parseFloat(playerDot.getAttribute('cx'));
            const cy = parseFloat(playerDot.getAttribute('cy'));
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
        return mapNameEl.innerText.replace(/\(.*?\)/g, '').trim();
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
            if (token !== runToken || (!ignoreDeath && isHandlingDeath)) return false;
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
        const storagePanel = document.querySelector('section.storage-panel');
        if (storagePanel) {
            const closeBtn = storagePanel.querySelector('button[aria-label="보관함 닫기"]') ||
                             document.querySelector('button[aria-label="보관함 닫기"]');
            if (closeBtn) forceClickElement(closeBtn);
            else simulateKey('Escape');
            await sleep(200);
            return true;
        }
        const wrong = document.querySelector('section.job-panel, [aria-labelledby="promotion-title"], section.shop-panel, .dialogue-box');
        if (wrong) {
            const closeBtn = wrong.querySelector('button[data-gamepad-close], button[aria-label*="닫기"]');
            if (closeBtn) forceClickElement(closeBtn);
            else simulateKey('Escape');
            await sleep(200);
            return true;
        }
        return false;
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

        try {
            while (Date.now() - startTime < maxTimeoutSec * 1000) {
                if (token !== runToken || isHandlingDeath) return false;
                if (watchBossIdx !== -1 && defeatedBosses.has(watchBossIdx)) {
                    console.log(`  -> [이동 중단] 목표 보스([${watchBossIdx}])가 이미 처치되어 이동을 멈춥니다.`);
                    return false;
                }
                if (watchBossIdx !== -1 && !joinedRallyBosses.has(watchBossIdx)) {
                    const lateRally = getWorldRallyJoinButton(BOSS_TARGETS[watchBossIdx]?.name || "");
                    if (lateRally) {
                        stopAll();
                        console.log(`⚡ [이동 중 랠리 버튼 활성화] 도보/워프 이동을 즉시 중단하고 '전투 참여'로 전환합니다!`);
                        return "rally_ready";
                    }
                }

                const cur = getCoords();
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
                    prevPos = getCoords();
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
                    prevPos = getCoords();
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
                            prevPos = getCoords();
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

    function getMountButton() {
        return document.querySelector('.hud-movement-actions button.quick-action-slot[aria-label="탑승"], .hud-movement-actions button.quick-action-slot[aria-label="내리기"]') ||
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
        if (isCurrentlyMounted()) return true;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            if (isAborted(token)) return false;
            if (document.querySelector('section.loot-panel')) {
                await ensureLootPanelClosed(600);
            }

            const mountBtn = getMountButton();
            if (!mountBtn) simulateKey('r', 80);
            else forceClickElement(mountBtn);

            const waitStart = Date.now();
            while (Date.now() - waitStart < 900) {
                await sleep(80);
                if (isCurrentlyMounted()) {
                    await sleep(80);
                    return true;
                }
            }
            simulateKey('Escape');
            await sleep(120);
        }
        return false;
    }

    async function ensureLootPanelClosed(timeoutMs = 3000) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const lootPanel = document.querySelector('section.loot-panel');
            const closeBtn = document.querySelector('button[aria-label="전리품 닫기"]') ||
                             (lootPanel && lootPanel.querySelector('button[aria-label="전리품 닫기"]'));

            if (!lootPanel && !closeBtn) return true;
            if (closeBtn) forceClickElement(closeBtn);
            else simulateKey('Escape');
            await sleep(250);
        }
        return false;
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

            const wrong = document.querySelector('section.job-panel, [aria-labelledby="promotion-title"], section.shop-panel, .dialogue-box');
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

    function findPathBetweenMaps(startMap, targetMap) {
        if (startMap === targetMap) return [];

        const queue = [[startMap, []]];
        const visited = new Set([startMap]);

        while (queue.length > 0) {
            const [current, path] = queue.shift();
            const edges = MAP_EDGES[current] || [];

            for (const edge of edges) {
                if (edge.to === targetMap) {
                    return [...path, edge];
                }
                if (!visited.has(edge.to)) {
                    visited.add(edge.to);
                    queue.push([edge.to, [...path, edge]]);
                }
            }
        }
        return null;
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

            if (document.querySelector('section.loot-panel')) {
                await ensureLootPanelClosed(600);
            }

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

            // 1. X축 기준 목표 이동 후 F 시도
            const goalX = step.portal.x + off.dx;
            const baseY = step.portal.y;
            await ensureMount(3, token);
            const movedX = await glideToTarget(goalX, baseY, rx, ry, 10, token, watchBossIdx);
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

            // 2. X축 시도로 안 넘어가면 Y축 오프셋 적용 후 F 재시도
            const goalY = step.portal.y + off.dy;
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

            console.log(`  -> [포탈 축 보정 ${attempt}/${axisMicroSteps.length}] '${step.to}' (dx:${off.dx}, dy:${off.dy}) X->Y 순차 F키 재시도 완료`);
        }

        return false;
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

        const campOrder = [
            "모닥 마을",
            "왕성",
            "해안 마을",
            "난파선 해변",
            "붉은숲 피난처",
            "고요한 숲길",
            "뼈바람 협곡",
            "잊혀진 고성 중앙부",
            "망자의 묘지"
        ];

        let bestStartCamp = null;
        let pathToStartCamp = null;
        if (CAMPFIRES[curMap]) {
            bestStartCamp = curMap;
            pathToStartCamp = [];
        } else {
            for (const campMap of campOrder) {
                const p = findPathBetweenMaps(curMap, campMap);
                if (p && (!pathToStartCamp || p.length < pathToStartCamp.length)) {
                    pathToStartCamp = p;
                    bestStartCamp = campMap;
                }
            }
        }

        let bestTargetCamp = null;
        let pathFromTargetCamp = null;
        if (CAMPFIRES[targetMap]) {
            bestTargetCamp = targetMap;
            pathFromTargetCamp = [];
        } else {
            for (const campMap of campOrder) {
                const p = findPathBetweenMaps(campMap, targetMap);
                if (p && (!pathFromTargetCamp || p.length < pathFromTargetCamp.length)) {
                    pathFromTargetCamp = p;
                    bestTargetCamp = campMap;
                }
            }
        }

        const walkCost = walkPath ? walkPath.length : Infinity;
        const warpCost = (pathToStartCamp && pathFromTargetCamp)
            ? (pathToStartCamp.length + 1.2 + pathFromTargetCamp.length)
            : Infinity;

        if (walkPath && (walkPath.length <= 2 || walkCost <= warpCost)) {
            console.log(`  -> [포탈 직행] 캠프파이어 없이 포탈 ${walkPath.length}회 경유로 최단 이동합니다.`);
            let walkOk = true;
            for (const step of walkPath) {
                const ok = await traversePortalStep(step, token, watchBossIdx);
                if (ok === "rally_ready") return "rally_ready";
                if (!ok) {
                    walkOk = false;
                    break;
                }
            }
            if (walkOk) return true;
            if (targetMap === "모닥 마을") {
                console.log("  -> [포탈 직행 실패] 비상 마을 귀환(B)으로 전환합니다.");
                return await smartReturnTown(token);
            }
            return false;
        }

        console.log(`  -> [캠프파이어 워프] 원거리 이동 (도보 ${walkCost}회 vs 워프 경로)`);
        if (pathToStartCamp) {
            let campWalkOk = true;
            for (const step of pathToStartCamp) {
                const ok = await traversePortalStep(step, token, watchBossIdx);
                if (ok === "rally_ready") return "rally_ready";
                if (!ok) {
                    campWalkOk = false;
                    break;
                }
            }
            if (!campWalkOk) {
                if (targetMap === "모닥 마을") {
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

        if (bestTargetCamp) {
            if (curMap !== bestTargetCamp) {
                const ok = await interactWithLocalCampfire(token);
                if (!ok) return false;

                const dests = Array.from(document.getElementsByClassName("waypoint-destination"));
                const wpIdx = CAMPFIRES[bestTargetCamp].wpIndex;
                const matchedDest = dests.find(d => d.innerText.includes(bestTargetCamp)) || dests[wpIdx];

                if (matchedDest) {
                    forceClickElement(matchedDest);
                    const transOk = await waitForMap(bestTargetCamp, 15, token);
                    if (!transOk) return false;
                } else {
                    return false;
                }
            }

            for (const step of pathFromTargetCamp) {
                const ok = await traversePortalStep(step, token, watchBossIdx);
                if (ok === "rally_ready") return "rally_ready";
                if (!ok) return false;
            }
            return true;
        }

        return false;
    }

    async function checkInventorySlotCount() {
        await ensureLootPanelClosed(1500);
        await closeStorageAndWrongPanels();

        const isInventoryOpen = () => {
            return !!document.querySelector('.equipment-inventory[aria-label*="가방"], .inventory-heading-count');
        };

        for (let attempt = 1; attempt <= 3; attempt++) {
            if (isInventoryOpen()) break;

            if (window.focus) window.focus();
            document.body.focus?.();
            await sleep(150);

            simulateKey('i', 120);

            const openWaitStart = Date.now();
            while (Date.now() - openWaitStart < 1000) {
                if (isInventoryOpen()) break;
                await sleep(100);
            }

            if (isInventoryOpen()) {
                console.log(`🎒 [인벤토리 열림 확인] (${attempt}차 시도 성공)`);
                break;
            } else {
                console.log(`⚠️ [인벤토리 미반응] 재시도 중... (${attempt}/3)`);
            }
        }

        if (!isInventoryOpen()) {
            console.log("❌ [인벤토리 오픈 실패] 슬롯 확인 건너뜀");
            return null;
        }

        await sleep(250);

        let count = null;
        const gridEl = document.querySelector('.equipment-inventory[aria-label*="가방"]');
        if (gridEl) {
            const match = (gridEl.getAttribute('aria-label') || '').match(/가방\s*(\d+)\s*\/\s*\d+/);
            if (match) count = parseInt(match[1], 10);
        }
        if (count === null) {
            const countSpan = document.querySelector('.inventory-heading-count');
            if (countSpan && countSpan.innerText) {
                const match = countSpan.innerText.match(/(\d+)\s*\/\s*\d+/);
                if (match) count = parseInt(match[1], 10);
            }
        }

        for (let closeAttempt = 1; closeAttempt <= 3; closeAttempt++) {
            if (!isInventoryOpen()) break;

            simulateKey('i', 120);

            const closeWaitStart = Date.now();
            while (Date.now() - closeWaitStart < 900) {
                if (!isInventoryOpen()) break;
                await sleep(100);
            }

            if (!isInventoryOpen()) {
                console.log("🎒 [인벤토리 닫힘 확인 완료]");
                break;
            }
        }

        lastInventoryCheckTime = Date.now();
        return count;
    }

    function hasHighPriorityBossInQueue() {
        return bossQueue.some(b => getBossTier(b.index) <= 2 && !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index));
    }

    // 💡 모닥 마을 상점 판매 루틴
    async function visitShopAndSellItems(token = runToken) {
        if (shopSellGrades.length === 0) {
            console.log("\n🏪 [상점 건너뜀] 선택된 판매 등급이 없습니다.");
            return;
        }

        const displayGrades = shopSellGrades.join(', ');

        console.log(`\n🏪 [상점 방문] 선택 등급(${displayGrades}) 판매를 위해 모닥 마을 상점으로 이동합니다.`);
        const inTown = await navigateToMap("모닥 마을", token);
        if (!inTown || inTown === "rally_ready") {
            console.log("  -> [상점 건너뜀] 모닥 마을 이동 중단/실패");
            return;
        }
        if (isAborted(token) || hasHighPriorityBossInQueue()) return;

        const closeShopPanel = async () => {
            const closeBtn = document.querySelector('section.shop-panel button[aria-label="상점 닫기"]') ||
                             document.querySelector('button[aria-label="상점 닫기"]');
            if (closeBtn) forceClickElement(closeBtn);
            else simulateKey('Escape');
            await sleep(250);
            await closeStorageAndWrongPanels();
        };

        await ensureMount(3, token);

        let shopPanel = null;
        for (let attempt = 1; attempt <= 4; attempt++) {
            if (isAborted(token) || hasHighPriorityBossInQueue()) return;

            const rx = attempt === 1 ? 2.2 : 1.3;
            const ry = attempt === 1 ? 1.8 : 1.1;

            await glideToTarget(TOWN_SHOP.x, TOWN_SHOP.y, rx, ry, 8.0, token);
            if (isAborted(token) || hasHighPriorityBossInQueue()) return;
            await sleep(180);

            simulateKey('f');

            const openStart = Date.now();
            while (Date.now() - openStart < 2500) {
                shopPanel = document.querySelector('section.shop-panel');
                if (shopPanel) break;

                if (document.querySelector('section.storage-panel, section.job-panel, .dialogue-box')) {
                    console.log(`  -> [상점 오인식 ${attempt}/4] 다른 창이 열려 닫고 재시도합니다.`);
                    await closeStorageAndWrongPanels();
                    break;
                }
                await sleep(150);
            }

            if (shopPanel) {
                console.log(`✅ [상점 열림] (${attempt}차 시도 성공)`);
                break;
            }
            console.log(`  -> [상점 재시도 ${attempt}/4] 상점 정중앙 좌표로 재접근합니다.`);
            await closeShopPanel();
        }

        if (!shopPanel) {
            console.log("  -> [상점 실패] 상점 창을 열지 못했습니다.");
            await closeShopPanel();
            return;
        }

        const sellTabBtn = Array.from(shopPanel.querySelectorAll('button[role="tab"]')).find(
            t => t.innerText.includes("판매")
        );
        if (sellTabBtn && sellTabBtn.getAttribute('aria-selected') !== 'true') {
            forceClickElement(sellTabBtn);
            await randomSleep(500, 800);
        }

        let clickedCount = 0;

        for (const name of shopSellGrades) {
            if (isAborted(token) || hasHighPriorityBossInQueue()) {
                await closeShopPanel();
                return;
            }

            const rarityLabels = Array.from(
                document.querySelectorAll('.shop-rarity-select label.shop-selection-toggle, section.shop-panel label.shop-selection-toggle')
            );
            const matchedLabel = rarityLabels.find(lbl => {
                const span = lbl.querySelector('span');
                return (span ? span.innerText.trim() : lbl.innerText.trim()) === name;
            });

            if (matchedLabel) {
                const chk = matchedLabel.querySelector('input[type="checkbox"]');
                if (chk && !chk.disabled) {
                    if (!chk.checked) {
                        forceClickElement(chk);
                        await sleep(100);
                        if (!chk.checked) forceClickElement(matchedLabel);
                    }
                    clickedCount++;
                    console.log(`  -> [등급 체크] '${name}' 체크박스 선택 완료`);
                    await randomSleep(250, 400);
                }
            } else {
                const currentShopButtons = Array.from(document.querySelectorAll('section.shop-panel button[type="button"]'));
                const btn = currentShopButtons.find(b => b.innerText.trim() === name);
                if (btn && !btn.disabled && !btn.hasAttribute('disabled')) {
                    forceClickElement(btn);
                    clickedCount++;
                    await randomSleep(300, 500);
                }
            }
        }

        if (clickedCount > 0) {
            let selectSellBtn = null;
            const selectStart = Date.now();
            while (Date.now() - selectStart < 3500) {
                const found = Array.from(document.querySelectorAll('section.shop-panel button')).find(
                    b => b.innerText.includes("선택 판매")
                );
                if (found && !found.disabled && !found.hasAttribute('disabled')) {
                    selectSellBtn = found;
                    break;
                }
                await sleep(200);
            }

            if (selectSellBtn) {
                forceClickElement(selectSellBtn);
                await randomSleep(700, 1000);

                const confirmBtn = Array.from(document.querySelectorAll('button')).find(
                    b => b !== selectSellBtn &&
                         b.innerText.trim() === "판매하기" &&
                         !b.disabled &&
                         !b.hasAttribute('disabled')
                );
                if (confirmBtn) {
                    forceClickElement(confirmBtn);
                    await randomSleep(1500, 2000);
                } else {
                    console.log("  -> [상점 경고] '판매하기' 최종 확인 버튼을 찾지 못했습니다.");
                }
            }
        }

        await closeShopPanel();
    }

    // 💡 모닥 마을 대장장이 +1~+9 선택형 자동 강화 루틴
    async function visitBlacksmithAndEnhance(token = runToken) {
        if (isAborted(token) || hasHighPriorityBossInQueue()) return;

        const targetLabel = `+${autoEnhanceTargetLevel}`;
        console.log(`\n🔨 [대장장이 방문] ${targetLabel} 자동 강화를 위해 대장장이로 이동합니다.`);
        const inTown = await navigateToMap("모닥 마을", token);
        if (!inTown || inTown === "rally_ready") {
            console.log("  -> [대장장이 건너뜀] 모닥 마을 이동 중단/실패");
            return;
        }
        if (isAborted(token) || hasHighPriorityBossInQueue()) return;

        const closeReforgePanel = async () => {
            const closeBtn = document.querySelector('button[aria-label="강화소 닫기"]');
            if (closeBtn) forceClickElement(closeBtn);
            else simulateKey('Escape');
            await sleep(250);
            await closeStorageAndWrongPanels();
        };

        await ensureMount(3, token);

        let autoTabBtn = null;

        for (let attempt = 1; attempt <= 4; attempt++) {
            if (isAborted(token) || hasHighPriorityBossInQueue()) return;

            const rx = attempt === 1 ? 1.8 : 1.2;
            const ry = attempt === 1 ? 1.5 : 1.1;

            await glideToTarget(TOWN_BLACKSMITH.x, TOWN_BLACKSMITH.y, rx, ry, 10.0, token);
            if (isAborted(token) || hasHighPriorityBossInQueue()) return;
            await sleep(180);

            simulateKey('f');

            const tabWaitStart = Date.now();
            while (Date.now() - tabWaitStart < 2500) {
                if (document.querySelector('section.storage-panel')) {
                    console.log(`  -> [대장장이 오인식 ${attempt}/4] 보관함이 열려 닫고 위치를 미세 조정합니다.`);
                    await closeStorageAndWrongPanels();
                    break;
                }
                if (document.querySelector('section.shop-panel, section.job-panel, .dialogue-box')) {
                    console.log(`  -> [대장장이 오인식 ${attempt}/4] 다른 NPC 창이 열려 닫고 재시도합니다.`);
                    await closeStorageAndWrongPanels();
                    break;
                }

                const tabs = document.querySelectorAll('button[role="tab"]');
                for (const t of tabs) {
                    if (t.innerText.includes("자동 강화")) {
                        autoTabBtn = t;
                        break;
                    }
                }
                if (autoTabBtn) break;
                await sleep(150);
            }

            if (autoTabBtn) {
                console.log(`✅ [대장장이 열림] (${attempt}차 시도 성공)`);
                break;
            }

            console.log(`  -> [대장장이 재시도 ${attempt}/4] 대장장이 정중앙 좌표로 재접근합니다.`);
            await closeReforgePanel();
            await sleep(200);
        }

        if (!autoTabBtn) {
            console.log("  -> [대장장이 최종 실패] 4회 시도 후에도 자동 강화 탭을 찾지 못했습니다.");
            await closeReforgePanel();
            return;
        }

        if (autoTabBtn.getAttribute('aria-selected') !== 'true') {
            forceClickElement(autoTabBtn);
            await randomSleep(400, 600);
        }

        if (isAborted(token) || hasHighPriorityBossInQueue()) {
            await closeReforgePanel();
            return;
        }

        let targetPlusBtn = null;
        const plusWaitStart = Date.now();
        while (Date.now() - plusWaitStart < 2000) {
            targetPlusBtn = Array.from(document.querySelectorAll('.reforge-targets button')).find(
                b => (b.innerText || b.textContent || '').replace(/\s+/g, '') === targetLabel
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
            if (actionBtn && actionBtn.innerText.includes(targetLabel)) return true;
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
            b => b.innerText.includes("전체 선택")
        );

        if (!selectAllBtn || selectAllBtn.disabled || selectAllBtn.hasAttribute('disabled')) {
            console.log(`  -> [자동 강화 건너뜀] ${targetLabel} 강화 가능한 대상 아이템이 없습니다.`);
            await closeReforgePanel();
            return;
        }

        forceClickElement(selectAllBtn);
        await randomSleep(400, 600);

        if (isAborted(token) || hasHighPriorityBossInQueue()) {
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

        while (Date.now() - enhanceStart < 90000) {
            await sleep(250);
            const actionBtn = getActionBtn();
            if (!actionBtn) break;

            const btnText = actionBtn.innerText.trim();
            const isEnhancing = btnText.includes("중지");

            if (isEnhancing) {
                sawRunningState = true;
            }

            if (isAborted(token) || hasHighPriorityBossInQueue()) {
                console.log("🚨 [긴급 탈출] 우선 작업 발생! 자동 강화를 즉시 중지하고 출동합니다.");
                if (isEnhancing) {
                    forceClickElement(actionBtn);
                    await sleep(300);
                }
                await closeReforgePanel();
                return;
            }

            if (!isEnhancing && btnText.includes("자동 강화 시작")) {
                if (sawRunningState || Date.now() - enhanceStart > 1200) {
                    console.log(`✅ [자동 강화 완료] 모든 대상 아이템의 ${targetLabel} 강화가 종료되었습니다.`);
                    break;
                }
            }
        }

        const finalBtn = getActionBtn();
        if (finalBtn && finalBtn.innerText.includes("중지")) {
            forceClickElement(finalBtn);
            await sleep(300);
        }

        await randomSleep(400, 600);
        await closeReforgePanel();
    }

    // 💡 보관함 남은 빈칸 개수 파싱 (.storage-transfer-summary > span "보관함 빈칸 N")[cite: 9]
    function getStorageFreeSlots(storagePanel) {
        const root = storagePanel || document.querySelector('section.storage-panel') || document;
        const spans = Array.from(root.querySelectorAll('.storage-transfer-summary span, span'));
        for (const sp of spans) {
            const txt = (sp.innerText || sp.textContent || '').trim();
            const m = txt.match(/보관함\s*빈칸\s*(\d+)/);
            if (m) {
                return parseInt(m[1], 10);
            }
        }
        return null;
    }

    // 💡 [보관함 자동 예치 루틴 — 남은 빈칸만큼만 선택]
    async function visitStorageAndDeposit(token = runToken) {
        if (isAborted(token) || hasHighPriorityBossInQueue()) return;

        console.log("\n📦 [보관함 방문] 가방에 남은 아이템을 보관하기 위해 모닥 마을 보관함으로 이동합니다.");
        const inTown = await navigateToMap("모닥 마을", token);
        if (!inTown || inTown === "rally_ready") {
            console.log("  -> [보관함 건너뜀] 모닥 마을 이동 중단/실패");
            return;
        }
        if (isAborted(token) || hasHighPriorityBossInQueue()) return;

        const closeStoragePanel = async () => {
            const closeBtn = document.querySelector('section.storage-panel button[aria-label="보관함 닫기"]') ||
                             document.querySelector('button[aria-label="보관함 닫기"]');
            if (closeBtn) forceClickElement(closeBtn);
            else simulateKey('Escape');
            await sleep(250);
            await closeStorageAndWrongPanels();
        };

        await ensureMount(3, token);

        let storagePanel = null;
        for (let attempt = 1; attempt <= 4; attempt++) {
            if (isAborted(token) || hasHighPriorityBossInQueue()) return;

            const rx = attempt === 1 ? 1.8 : 1.2;
            const ry = attempt === 1 ? 1.5 : 1.1;

            await glideToTarget(TOWN_STORAGE.x, TOWN_STORAGE.y, rx, ry, 10.0, token);
            if (isAborted(token) || hasHighPriorityBossInQueue()) return;
            await sleep(180);

            simulateKey('f');

            const openStart = Date.now();
            while (Date.now() - openStart < 2500) {
                storagePanel = document.querySelector('section.storage-panel');
                if (storagePanel) break;

                if (document.querySelector('section.shop-panel, section.job-panel, .dialogue-box') ||
                    document.getElementsByClassName("waypoint-destination").length > 0) {
                    console.log(`  -> [보관함 오인식 ${attempt}/4] 다른 창이 열려 닫고 재시도합니다.`);
                    await closeStorageAndWrongPanels();
                    simulateKey('Escape');
                    break;
                }
                await sleep(150);
            }

            if (storagePanel) {
                console.log(`✅ [보관함 열림] (${attempt}차 시도 성공)`);
                break;
            }
            console.log(`  -> [보관함 재시도 ${attempt}/4] 보관함 정중앙 좌표로 재접근합니다.`);
        }

        if (!storagePanel) {
            console.log("  -> [보관함 실패] 보관함 창을 열지 못했습니다.");
            await closeStoragePanel();
            return;
        }

        const bagTabBtn = Array.from(storagePanel.querySelectorAll('button.storage-tab-button[role="tab"], button[role="tab"]')).find(
            b => b.innerText.includes("가방")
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

        if (isAborted(token) || hasHighPriorityBossInQueue()) {
            await closeStoragePanel();
            return;
        }

        const selectMoveBtn = Array.from(storagePanel.querySelectorAll('button')).find(
            b => b.innerText.replace(/\s+/g, '').includes("선택이동")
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
            if (isAborted(token) || hasHighPriorityBossInQueue()) {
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
                b => b.innerText.includes("보관") &&
                     !b.innerText.includes("보관함") &&
                     !b.disabled &&
                     !b.hasAttribute('disabled')
            );
            if (depositBtn) break;
            await sleep(150);
        }

        if (depositBtn) {
            console.log(`📥 [보관 실행] '${depositBtn.innerText.trim()}' 버튼 클릭`);
            forceClickElement(depositBtn);
            await randomSleep(1000, 1400);
        } else {
            console.log("  -> [보관 실패] 활성화된 '보관' 버튼을 찾지 못했습니다.");
        }

        await closeStoragePanel();
    }

    function getTownPortalButton() {
        return document.querySelector('.hud-movement-actions button.quick-action-slot[aria-label="마을 귀환"], .hud-movement-actions button.quick-action-slot[aria-label="귀환 취소"]');
    }
    function isTownPortalActive() {
        const btn = getTownPortalButton();
        if (!btn) return false;
        return btn.classList.contains('is-active') || btn.getAttribute('aria-label') === '귀환 취소';
    }
    async function smartReturnTown(token = runToken) {
        if (getCurrentMapName() === "모닥 마을") return true;
        await ensureLootPanelClosed(2000);
        await closeStorageAndWrongPanels();
        simulateKey('Escape');
        await sleep(200);
        await setAutoHunting(false);
        await sleep(300);

        for (let attempt = 1; attempt <= 10; attempt++) {
            if (isAborted(token)) return false;
            if (getCurrentMapName() === "모닥 마을") return true;

            const portalBtn = getTownPortalButton();
            if (portalBtn && !isTownPortalActive()) forceClickElement(portalBtn);
            else if (!portalBtn && !isTownPortalActive()) simulateKey('b');

            const castStart = Date.now();
            let isInterrupted = false;

            while (Date.now() - castStart < 3800) {
                await sleep(200);
                if (isAborted(token)) return false;
                if (getCurrentMapName() === "모닥 마을") return true;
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

        const allGrounds = getAllHuntingGrounds();
        const target = allGrounds.find(g => g.id === selectedHuntingGround) || allGrounds[0];
        console.log(`\n🎯 [복귀 및 정비 체크] 기본 사냥터 대상: ${target ? `'${target.name}' (${target.map})` : '미등록'}`);

        await closeStorageAndWrongPanels();
        if (isAborted(token)) return;

        let returnedViaRally = false;
        if (getWorldRallyReturnButton() || isChainedRallyJump) {
            returnedViaRally = await tryReturnViaRally(token);
            if (isAborted(token)) return;
        }

        const forceFullBagRun = isBagFullPending;
        isBagFullPending = false;

        const isAnyMaintenanceEnabled = isShopSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;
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

                if (isShopSellEnabled && !isAborted(token)) {
                    await visitShopAndSellItems(token);
                }

                if (isAutoEnhanceEnabled && !isAborted(token) && !hasHighPriorityBossInQueue()) {
                    await visitBlacksmithAndEnhance(token);
                }

                if (isStorageDepositEnabled && !isAborted(token) && !hasHighPriorityBossInQueue()) {
                    await visitStorageAndDeposit(token);
                }

                if (!isAborted(token) && !hasHighPriorityBossInQueue()) {
                    if (getCurrentMapName() === "모닥 마을") {
                        const afterSlots = await checkInventorySlotCount();
                        if (afterSlots !== null && afterSlots >= shopSellSlotThreshold && (beforeSlots - afterSlots) < 5) {
                            maintenancePauseUntil = Date.now() + 10 * 60 * 1000;
                            console.log(`🛑 [정비 일시 유예] 정비 후 가방 감소폭이 미미하여(${beforeSlots}칸 ➔ ${afterSlots}칸) 무한 왕복 방지를 위해 10분간 정비를 중지합니다.`);
                        }
                    } else {
                        console.log("⚠️ [정비 미완료] 모닥 마을 이동 실패로 정비가 수행되지 않았습니다. (유예 미적용)");
                    }
                }
            } else if (slots !== null) {
                console.log("✨ [가방 여유] 마을 방문 없이 사냥을 이어갑니다.");
            }
        } else if (isPaused && forceFullBagRun) {
            console.log("⏳ [정비 유예 중] 보관함/가방 포화 유예 상태이므로 사냥터로 바로 복귀합니다.");
        }

        if (isAborted(token)) return;

        if (bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) {
            console.log("⚔️ [예약 보스 감지] 대기 중인 보스 사냥으로 즉시 전환합니다.");
            return;
        }

        if (returnedViaRally && !didTownMaintenance) {
            if (isAtSelectedHuntingGround(target)) {
                await setAutoHunting(true);
                console.log("--- [월드 랠리 복귀 안착] 기본 사냥터 위치 일치 및 자동 사냥 활성화 확인 ---");
                lastRallyScanBoss = "";
                lastRallyScanTime = 0;
                scanWorldRallyJoinSlot();
                return;
            } else {
                console.log(`⚠️ [위치 불일치 감지] '돌아가기' 복귀 위치('${getCurrentMapName()}')가 기본 사냥터('${target.map}')가 아니므로 기본 사냥터로 이동합니다.`);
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
            if (bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) return;
            console.log("  -> [사냥터 이동 실패] 마을 귀환 후 기본 사냥터 이동을 1회 재시도합니다.");
            await smartReturnTown(token);

            if (isAborted(token)) return;
            if (bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) return;
            mapOk = await navigateToMap(target.map, token);
        }

        if (!mapOk || isAborted(token)) {
            if (!isAborted(token)) console.warn("  -> [실패] 사냥터 맵 최종 진입 실패");
            return;
        }

        if (bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) {
            console.log("⚔️ [예약 보스 감지] 사냥터 도착 직후 대기 보스 출동으로 전환합니다.");
            return;
        }

        await ensureMount(3, token);

        if (!wasAlreadyInTargetMap && target.entryPath && target.entryPath.length > 0) {
            for (let i = 0; i < target.entryPath.length; i++) {
                const wp = target.entryPath[i];
                if (isAborted(token) || bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) return;
                console.log(`  -> [경유지 ${i + 1}/${target.entryPath.length}] (${wp.x}, ${wp.y}) 통과 중...`);
                await glideToTarget(wp.x, wp.y, 2.8, 2.3, 15, token);
            }
        }

        if (isAborted(token) || bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) return;

        await glideToTarget(target.x, target.y, 3.2, 2.5, 20, token);
        if (!isAborted(token) && !bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) {
            await setAutoHunting(true);
            console.log("--- [기본 사냥터 안착] 자동 사냥 활성화 ---");
            lastRallyScanBoss = "";
            lastRallyScanTime = 0;
            scanWorldRallyJoinSlot();
        }
    }

    let isReturning = false;
    async function returnToDefaultHuntingGround() {
        if (!isMasterBotEnabled) return;
        if (currentBossIndex !== -1 && !defeatedBosses.has(currentBossIndex) && !isBossOnCooldown(currentBossIndex)) {
            console.log(`⚔️ [복귀 보류] [${currentBossIndex}] ${BOSS_TARGETS[currentBossIndex]?.name || "보스"} 미처치 상태이므로 기본 사냥터 복귀를 보류합니다.`);
            return;
        }
        if (isReturning) return;
        isReturning = true;
        const myToken = ++runToken;
        try {
            await moveToSelectedHuntingGround(myToken);
        } finally {
            isReturning = false;
            if (!isRunning && !isHandlingDeath && bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) {
                console.log("🚀 [보스 워커 점화] 대기열에 예약된 보스 사냥을 시작합니다.");
                executeBossQueueWorker();
            }
        }
    }

    // 💡 [정기 인벤토리 체크 백그라운드 타이머]
    setInterval(async () => {
        if (!isMasterBotEnabled) return;
        if (currentBossIndex !== -1 && !defeatedBosses.has(currentBossIndex) && !isBossOnCooldown(currentBossIndex)) return;
        const isAnyMaintenanceEnabled = isShopSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;
        if (!isAnyMaintenanceEnabled || shopCheckIntervalMin <= 0) return;
        if (Date.now() < maintenancePauseUntil) return;
        if (isRunning || isReturning || isHandlingDeath) return;
        if (bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) return;

        const elapsedMs = Date.now() - lastInventoryCheckTime;
        if (elapsedMs < shopCheckIntervalMin * 60 * 1000) return;

        lastInventoryCheckTime = Date.now();
        console.log(`\n⏰ [정기 인벤토리 점검] ${shopCheckIntervalMin}분 경과! 가방 상태를 확인합니다.`);
        await returnToDefaultHuntingGround();
    }, 15000);

    // 💡 [월드 랠리 '전투 참여' 버튼 실시간 스캔 + 비정상 정지 복구 워치독]
    let lastRallyScanBoss = "";
    let lastRallyScanTime = 0;

    function scanWorldRallyJoinSlot() {
        const rally = getWorldRallyJoinButton();
        if (!rally || !rally.bossName) return;

        const matchedEntry = Object.entries(BOSS_TARGETS).find(([_, b]) => rally.bossName.includes(b.name));
        if (!matchedEntry) return;

        const bIdx = parseInt(matchedEntry[0], 10);
        const bName = matchedEntry[1].name;

        if (defeatedBosses.has(bIdx)) return;
        if (isBossOnCooldown(bIdx)) {
            if (lastRallyScanBoss !== bName || Date.now() - lastRallyScanTime > 15000) {
                lastRallyScanBoss = bName;
                lastRallyScanTime = Date.now();
                console.log(`⏭️ [랠리 스킵: 쿨다운] [${bIdx}] ${bName} 재출동 대기 쿨다운 중입니다.`);
            }
            return;
        }
        if (joinedRallyBosses.has(bIdx)) return;
        if (currentBossIndex === bIdx || bossQueue.some(b => b.index === bIdx)) return;
        if (lastRallyScanBoss === bName && Date.now() - lastRallyScanTime < 90000) return;

        if (!isScheduledBossAllowedNow(bIdx)) {
            lastRallyScanBoss = bName;
            lastRallyScanTime = Date.now();
            console.log(`⏰ [랠리 스킵: 정시 미체크] [${bIdx}] ${bName}`);
            return;
        }

        const tier = getBossTier(bIdx);
        lastRallyScanBoss = bName;
        lastRallyScanTime = Date.now();

        if (!getBossEnabledStatus(bIdx)) {
            console.log(`⏭️ [랠리 스킵: 보스 OFF] [${bIdx}] ${bName}`);
            return;
        }

        if (!isMasterBotEnabled && tier !== 1) return;

        if (tier === 1 || isBossHuntingEnabled) {
            console.log(`📢 [월드 랠리 버튼 감지] [${bIdx}] ${bName} (전투 참여 / 합류 대기열 등록)`);
            const reactionDelay = Math.floor(Math.random() * 251) + 600;
            setTimeout(() => enqueueBossTask(bIdx, bName), reactionDelay);
        } else {
            console.log(`⏭️ [랠리 스킵: 보스 자동 사냥 OFF] [${bIdx}] ${bName} (${tier}순위)`);
        }
    }

    setInterval(async () => {
        lastRallyScanBoss = "";
        lastRallyScanTime = 0;
        scanWorldRallyJoinSlot();

        if (isHandlingDeath && !document.querySelector('div.death-overlay')) {
            console.warn("🩺 [워치독 복구] 잔류된 isHandlingDeath 플래그를 초기화합니다.");
            isHandlingDeath = false;
            activeDeathBossIndex = -1;
        }

        if (document.querySelector('div.death-overlay') && !isHandlingDeath) {
            console.log("🩺 [워치독 감지] 방치된 사망 창을 발견하여 부활 루틴을 실행합니다.");
            checkAndHandleDeath();
            return;
        }
        if (!isMasterBotEnabled) return;
        if (isRunning || isReturning || isHandlingDeath || isReturningViaRally) return;

        if (bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) {
            console.log("🩺 [워치독 감지] 대기 중인 보스 큐가 멈춰 있어 워커를 재가동합니다.");
            executeBossQueueWorker();
        } else if (getWorldRallyReturnButton()) {
            console.log("🩺 [워치독 감지] 월드 랠리 '돌아가기' 버튼이 남아 있어 복귀를 실행합니다.");
            await returnToDefaultHuntingGround();
        }
    }, 5000);

    // 💡 [보스 큐 및 실행 엔진]
    let isRunning = false;
    let currentBossIndex = -1;
    let activeDeathBossIndex = -1;
    let lastBossLootTimestamp = 0;
    let isHandlingDeath = false;
    const defeatedBosses = new Set();
    const bossQueue = [];

    function markBossDefeated(bossIdx, reason = "") {
        if (bossIdx === -1 || bossIdx === undefined || bossIdx === null) return;
        const idx = Number(bossIdx);
        if (!defeatedBosses.has(idx)) {
            console.log(`🏆 [보스 처치 확정] [${idx}] ${BOSS_TARGETS[idx]?.name || "보스"} ${reason ? `(${reason})` : ""}`);
        }
        defeatedBosses.add(idx);
        setBossCooldown(idx, 5 * 60 * 1000);
    }

    function getBossEnabledStatus(bossIndex) {
        return localStorage.getItem(`modak_boss_enabled_${bossIndex}`) !== 'false';
    }
    function setBossEnabledStatus(bossIndex, val) {
        localStorage.setItem(`modak_boss_enabled_${bossIndex}`, val);
    }
    function isCurrentTimeInBossRange() {
        const cur = new Date().getHours();
        if (bossHuntStartHour === bossHuntEndHour) return true;
        if (bossHuntStartHour < bossHuntEndHour) return cur >= bossHuntStartHour && cur < bossHuntEndHour;
        return cur >= bossHuntStartHour || cur < bossHuntEndHour;
    }

    async function executeBossQueueWorker() {
        if (isRunning || isReturning || isHandlingDeath) return;
        isRunning = true;
        const myWorkerId = ++activeWorkerId;
        let myToken = ++runToken;

        const isStaleWorker = () => isHandlingDeath || myWorkerId !== activeWorkerId;

        try {
            await setAutoHunting(false);
            await closeStorageAndWrongPanels();

            while (bossQueue.length > 0 || currentBossIndex !== -1) {
                if (isStaleWorker()) break;

                if (myToken !== runToken) {
                    myToken = runToken;
                }

                let currentTarget = currentBossIndex !== -1
                    ? { index: currentBossIndex, name: BOSS_TARGETS[currentBossIndex]?.name || "보스", retries: 0 }
                    : bossQueue.shift();

                const bossIndex = currentTarget.index;
                const bossTier = getBossTier(bossIndex);
                const targetInfo = BOSS_TARGETS[bossIndex];
                const retryCount = currentTarget.retries || 0;

                if (!isMasterBotEnabled && bossTier !== 1) {
                    currentBossIndex = -1;
                    continue;
                }

                if (defeatedBosses.has(bossIndex) || isBossOnCooldown(bossIndex)) {
                    if (!isStaleWorker()) currentBossIndex = -1;
                    continue;
                }

                currentBossIndex = bossIndex;
                let interruptedByHigherTier = false;
                let navFailed = false;

                console.log(`\n=== [보스 출동] [${bossIndex}] ${targetInfo.name} (${bossTier}순위) ${retryCount > 0 ? `(귀환 재시도 ${retryCount}/2)` : ''} ===`);

                try {
                    await setAutoHunting(false);
                    if (isStaleWorker()) break;

                    let joinedViaRally = await tryJoinBossViaRally(bossIndex, myToken, false);
                    if (isStaleWorker()) break;

                    let mapOk = joinedViaRally ? true : await navigateToMap(targetInfo.map, myToken, bossIndex);
                    if (isStaleWorker()) break;

                    if (mapOk === "rally_ready") {
                        joinedViaRally = await tryJoinBossViaRally(bossIndex, myToken, true);
                        if (isStaleWorker()) break;
                        mapOk = joinedViaRally ? true : await navigateToMap(targetInfo.map, myToken, bossIndex);
                        if (isStaleWorker()) break;
                    }

                    if (defeatedBosses.has(bossIndex) || isBossOnCooldown(bossIndex)) {
                        currentBossIndex = -1;
                        continue;
                    }

                    if (mapOk) {
                        let arrivedBoss = true;

                        if (!joinedViaRally) {
                            await ensureMount(3, myToken);
                            if (isStaleWorker()) break;

                            let wpOk = true;
                            if (targetInfo.entryPath) {
                                for (const wp of targetInfo.entryPath) {
                                    wpOk = await glideToTarget(wp.x, wp.y, 2.8, 2.3, 15, myToken, bossIndex);
                                    if (wpOk === "rally_ready") break;
                                    if (!wpOk || isStaleWorker()) break;
                                }
                            }
                            if (isStaleWorker()) break;

                            if (wpOk === "rally_ready") {
                                joinedViaRally = await tryJoinBossViaRally(bossIndex, myToken, true);
                                arrivedBoss = joinedViaRally;
                            } else {
                                const glideRes = wpOk
                                    ? await glideToTarget(targetInfo.x, targetInfo.y, 3.2, 2.5, 20, myToken, bossIndex)
                                    : false;
                                if (glideRes === "rally_ready") {
                                    joinedViaRally = await tryJoinBossViaRally(bossIndex, myToken, true);
                                    arrivedBoss = joinedViaRally;
                                } else {
                                    arrivedBoss = glideRes;
                                }
                            }
                            if (isStaleWorker()) break;
                        }

                        if (defeatedBosses.has(bossIndex) || isBossOnCooldown(bossIndex)) {
                            currentBossIndex = -1;
                            continue;
                        }

                        const hasHigherInQueue = bossQueue.some(b => getBossTier(b.index) < bossTier && !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index));
                        if (myToken !== runToken && hasHigherInQueue) {
                            interruptedByHigherTier = true;
                        } else if (!arrivedBoss) {
                            navFailed = true;
                        } else {
                            const res = await huntBossAndLoot(300, myToken);
                            if (isStaleWorker()) break;
                            if (res === "urgent_switch" || (myToken !== runToken && bossQueue.some(b => getBossTier(b.index) < bossTier && !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index)))) {
                                interruptedByHigherTier = true;
                            }
                        }
                    } else if (myToken !== runToken && bossQueue.some(b => getBossTier(b.index) < bossTier && !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) {
                        interruptedByHigherTier = true;
                    } else {
                        navFailed = true;
                    }
                } catch (e) {
                    console.log("  -> [출동 오류]", e);
                    navFailed = true;
                }

                if (isStaleWorker()) break;

                if (interruptedByHigherTier) {
                    if (!defeatedBosses.has(bossIndex) && !isBossOnCooldown(bossIndex) && (isMasterBotEnabled || bossTier === 1)) {
                        const insertPos = bossQueue.findIndex(b => getBossTier(b.index) > bossTier);
                        if (insertPos === -1) bossQueue.push(currentTarget);
                        else bossQueue.splice(insertPos, 0, currentTarget);
                    }
                    currentBossIndex = -1;
                    await sleep(200);
                    continue;
                }

                if (navFailed) {
                    if (!defeatedBosses.has(bossIndex) && !isBossOnCooldown(bossIndex) && retryCount < 2 && (isMasterBotEnabled || bossTier === 1)) {
                        console.log(`  -> [출동 실패: 미처치] '${targetInfo.name}' 이동 실패! 마을 귀환 후 재출동합니다. (${retryCount + 1}/2)`);
                        await smartReturnTown(myToken);
                        if (isStaleWorker()) break;

                        if (!defeatedBosses.has(bossIndex) && !isBossOnCooldown(bossIndex)) {
                            const retryTask = { index: bossIndex, name: targetInfo.name, retries: retryCount + 1 };
                            const insertPos = bossQueue.findIndex(b => getBossTier(b.index) > bossTier);
                            if (insertPos === -1) bossQueue.push(retryTask);
                            else bossQueue.splice(insertPos, 0, retryTask);
                        }
                    } else {
                        console.log(`  -> [출동 종료] '${targetInfo.name}' 재시도 한도 초과. 다음 일정을 확인합니다.`);
                        setBossCooldown(bossIndex, 5 * 60 * 1000);
                        if (!defeatedBosses.has(bossIndex)) {
                            markBossMapBroken(targetInfo.map, `(${targetInfo.name})`);
                        }
                        if (bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index) && (isMasterBotEnabled || getBossTier(b.index) === 1))) {
                            await smartReturnTown(myToken);
                            if (isStaleWorker()) break;
                        }
                    }
                    currentBossIndex = -1;
                    await sleep(300);
                    continue;
                }

                currentBossIndex = -1;

                if (getWorldRallyReturnButton() && !isChainedRallyJump) {
                    await tryReturnViaRally(myToken);
                    await randomSleep(400, 700);
                } else {
                    await sleep(400);
                }
            }
        } finally {
            if (myWorkerId === activeWorkerId) {
                isRunning = false;
            }
        }

        if (myWorkerId === activeWorkerId && !isHandlingDeath && bossQueue.length === 0) {
            if (isMasterBotEnabled) {
                console.log("  -> [전체 보스 루틴 종료] 예약 보스가 없으므로 사냥터 복귀 및 정비 루틴을 시작합니다.");
                await returnToDefaultHuntingGround();
            } else {
                if (getWorldRallyReturnButton()) {
                    await tryReturnViaRally();
                }
                console.log("  -> [1순위 보스 완료] 전체 기능 OFF 상태이므로 추가 이동 및 정비를 생략합니다.");
            }
        } else if (myWorkerId === activeWorkerId && !isHandlingDeath && bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index))) {
            executeBossQueueWorker();
        }
    }

    function enqueueBossTask(bossIndex, bossName) {
        if (!getBossEnabledStatus(bossIndex)) {
            console.log(`⏭️ [큐 스킵: 보스 OFF] [${bossIndex}] ${bossName}`);
            return;
        }
        if (defeatedBosses.has(bossIndex)) {
            console.log(`⏭️ [큐 스킵: 처치 완료] [${bossIndex}] ${bossName}`);
            return;
        }
        if (isBossOnCooldown(bossIndex)) {
            console.log(`⏭️ [큐 스킵: 쿨다운] [${bossIndex}] ${bossName}`);
            return;
        }

        if (!isScheduledBossAllowedNow(bossIndex)) {
            console.log(`⏰ [정시 레이드 시간 미체크] [${bossIndex}] ${bossName} (체크 해제된 출현 시간대이므로 건너뜁니다)`);
            return;
        }

        const tier = getBossTier(bossIndex);

        if (!isMasterBotEnabled && tier !== 1) {
            console.log(`⏭️ [큐 스킵: 전체 OFF & 비1순위] [${bossIndex}] ${bossName} (${tier}순위)`);
            return;
        }

        const hasRallyJoin = !!getWorldRallyJoinButton(bossName);
        const targetMap = BOSS_TARGETS[bossIndex]?.map;
        if (!hasRallyJoin && targetMap && isBossMapBroken(targetMap)) {
            console.log(`⛔ [격리 맵 생략] [${bossIndex}] ${bossName} ('${targetMap}' 좌표 오류 격리 중)`);
            return;
        }

        if (tier > 1) {
            if (!isBossHuntingEnabled) {
                console.log(`⏭️ [큐 스킵: 보스 자동 사냥 OFF] [${bossIndex}] ${bossName} (${tier}순위)`);
                return;
            }
            if (!isCurrentTimeInBossRange()) {
                console.log(`⏰ [큐 스킵: 사냥 시간대 밖] [${bossIndex}] ${bossName} (현재 ${new Date().getHours()}시 / 설정 ${bossHuntStartHour}~${bossHuntEndHour}시)`);
                return;
            }
        }
        if (currentBossIndex === bossIndex) return;

        const existingIdx = bossQueue.findIndex(b => b.index === bossIndex);
        if (existingIdx !== -1) {
            if (tier === 3) return;
            bossQueue.splice(existingIdx, 1);
        }

        const insertIdx = bossQueue.findIndex(b => getBossTier(b.index) > tier);
        const task = { index: bossIndex, name: bossName, retries: 0 };
        if (insertIdx === -1) bossQueue.push(task);
        else bossQueue.splice(insertIdx, 0, task);

        console.log(`📥 [큐 등록 완료] [${bossIndex}] ${bossName} (${tier}순위) / 대기열 ${bossQueue.length}개`);

        if (isHandlingDeath && !document.querySelector('div.death-overlay')) {
            console.warn("⚠️ [상태 복구] 사망 창이 없는데 사망 처리 플래그가 남아 있어 해제합니다.");
            isHandlingDeath = false;
            activeDeathBossIndex = -1;
        }

        if (isRunning && currentBossIndex !== -1 && tier < getBossTier(currentBossIndex)) {
            runToken++;
        } else if (isReturning) {
            console.log(`⚡ [복귀 즉시 중단] [${bossIndex}] ${bossName} (${tier}순위) 출현으로 사냥터 복귀를 중단하고 보스로 전환합니다.`);
            runToken++;
        } else if (!isHandlingDeath) {
            if (isRunning && currentBossIndex === -1 && bossQueue.length > 0) {
                isRunning = false;
            }
            if (!isRunning) {
                executeBossQueueWorker();
            }
        }
    }

    async function checkAndHandleDeath() {
        if (!isMasterBotEnabled && currentBossIndex === -1) return;
        if (isHandlingDeath) return;
        const deathOverlay = document.querySelector('div.death-overlay');
        if (!deathOverlay) return;

        isHandlingDeath = true;
        runToken++;
        activeWorkerId++;
        simulateKey('Escape');
        isRunning = false;
        isReturning = false;
        isOnRallyTrip = false;
        isChainedRallyJump = false;

        try {
            const deadBoss = currentBossIndex;
            activeDeathBossIndex = deadBoss;
            const deadBossInfo = deadBoss !== -1 ? BOSS_TARGETS[deadBoss] : null;
            const isOnBossMap = deadBossInfo?.map && getCurrentMapName().includes(deadBossInfo.map);
            const deathWaitStart = Date.now();
            let revivedInPlace = false;

            if (deadBoss !== -1 && isOnBossMap && !defeatedBosses.has(deadBoss)) {
                console.log(`💀 [보스전 사망] '${deadBossInfo.name}' 처치/전리품('공략 성공!' 또는 '전리품 ' 메시지) 시까지 최대 180초 대기합니다.`);
                const start = Date.now();
                while (Date.now() - start < 180000) {
                    await sleep(1000);
                    if (defeatedBosses.has(deadBoss)) {
                        await sleep(1000);
                        break;
                    }
                    if (!document.querySelector('div.death-overlay') && !defeatedBosses.has(deadBoss)) {
                        revivedInPlace = true;
                        break;
                    }
                }
            } else if (deadBoss !== -1) {
                console.log(`💀 [이동 중 사망] 보스 맵 도착 전 사망 확인 — 즉시 마을로 부활합니다.`);
            }

            activeDeathBossIndex = -1;

            if (revivedInPlace && deadBoss !== -1 && !defeatedBosses.has(deadBoss) && getCurrentMapName().includes(deadBossInfo.map)) {
                console.log(`✨ [현장 부활 감지] '${deadBossInfo.name}' 미처치 상태이므로 마을 복귀 없이 보스 전투를 이어갑니다.`);
                isHandlingDeath = false;
                currentBossIndex = deadBoss;
                if (!isRunning) {
                    executeBossQueueWorker();
                }
                return;
            }

            for (let i = 0; i < 8; i++) {
                const overlay = document.querySelector('div.death-overlay');
                if (!overlay) break;
                const btn = document.querySelector('.death-overlay button');
                if (btn && !btn.disabled && !btn.hasAttribute('disabled')) {
                    console.log(`⛪ [부활 버튼 클릭 ${i + 1}/8]`);
                    btn.click();
                }
                await sleep(800);
            }

            const myToken = ++runToken;
            const arrivedTown = await waitForMap("모닥 마을", 15, myToken, true);
            if (!arrivedTown) {
                await smartReturnTown(myToken);
            }

            const settleStart = Date.now();
            while (Date.now() - settleStart < 2500) {
                if (getCoords()) break;
                await sleep(150);
            }
            await sleep(600);
            await ensureLootPanelClosed(3000);
            await closeStorageAndWrongPanels();
            simulateKey('Escape');

            isHandlingDeath = false;
            currentBossIndex = -1;

            const hasPendingBoss = bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index) && (isMasterBotEnabled || getBossTier(b.index) === 1));
            const recentLoot = lastBossLootTimestamp > deathWaitStart;

            if (hasPendingBoss) {
                executeBossQueueWorker();
            } else if (isMasterBotEnabled && (recentLoot || deadBoss === -1 || defeatedBosses.has(deadBoss))) {
                console.log("  -> [부활 완료] 잔여 보스가 없으므로 기본 사냥터로 복귀합니다.");
                await returnToDefaultHuntingGround();
            } else if (isMasterBotEnabled) {
                console.log("  -> [부활 완료] 잔여 보스가 없으므로 기본 사냥터로 복귀합니다.");
                await returnToDefaultHuntingGround();
            } else {
                console.log("  -> [부활 완료] 전체 기능 OFF 상태이므로 마을에서 대기합니다.");
            }
        } finally {
            isHandlingDeath = false;
            activeDeathBossIndex = -1;
        }
    }

    // 💡 보스 목록 및 우선순위 설정 모달 UI (마도병기·사슴 하단 3개 시간 체크박스 포함)
    function openBossFilterModal() {
        let modal = document.getElementById('modak-boss-modal');
        if (modal) {
            modal.querySelectorAll('.boss-tier-select').forEach(sel => {
                sel.value = String(getBossTier(sel.dataset.idx));
            });
            modal.querySelectorAll('.boss-sched-chk').forEach(chk => {
                chk.checked = getBossScheduleEnabled(chk.dataset.idx, chk.dataset.hour);
            });
            modal.style.display = 'flex';
            return;
        }

        modal = document.createElement('div');
        modal.id = 'modak-boss-modal';
        modal.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.6);z-index:100000;display:flex;align-items:center;justify-content:center;font-family:sans-serif;user-select:none;';

        const listHTML = Object.entries(BOSS_TARGETS).map(([idx, b]) => {
            const tier = getBossTier(idx);
            const tierColor = tier === 1 ? '#ffca28' : (tier === 2 ? '#4fc3f7' : '#ccc');
            const schedHours = SCHEDULED_BOSS_HOURS[Number(idx)];

            const scheduleRowHTML = schedHours ? `
                <div style="display:flex;align-items:center;gap:10px;padding:4px 0 1px 23px;margin-top:4px;border-top:1px dashed rgba(255,255,255,0.1);font-size:11px;color:#ffd54f;">
                    <span style="color:#aaa;">↳ 출현:</span>
                    ${schedHours.map(h => {
                        const label = `${String(h).padStart(2, '0')}:00`;
                        const checked = getBossScheduleEnabled(idx, h) ? 'checked' : '';
                        return `
                            <label style="display:inline-flex;align-items:center;gap:3px;cursor:pointer;color:#ffe082;">
                                <input type="checkbox" class="boss-sched-chk" data-idx="${idx}" data-hour="${h}" ${checked} style="margin:0;cursor:pointer;">
                                <span>${label}</span>
                            </label>
                        `;
                    }).join('')}
                </div>
            ` : '';

            return `
                <div style="padding:6px 8px;margin-bottom:4px;background:rgba(255,255,255,0.05);border-radius:4px;font-size:13px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;">
                        <label style="display:flex;align-items:center;cursor:pointer;flex:1;min-width:0;margin-right:8px;">
                            <input type="checkbox" class="boss-chk" data-idx="${idx}" ${getBossEnabledStatus(idx) ? 'checked' : ''} style="margin-right:8px;cursor:pointer;width:15px;height:15px;flex-shrink:0;">
                            <span style="color:#eee;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">[${idx}] ${b.name}</span>
                        </label>
                        <select class="boss-tier-select" data-idx="${idx}" style="padding:2px 4px;background:#2b2b2b;color:${tierColor};border:1px solid #555;border-radius:4px;font-size:11px;cursor:pointer;flex-shrink:0;">
                            <option value="1" ${tier === 1 ? 'selected' : ''} style="color:#ffca28;">1순위 (최우선)</option>
                            <option value="2" ${tier === 2 ? 'selected' : ''} style="color:#4fc3f7;">2순위 (차순위)</option>
                            <option value="3" ${tier === 3 ? 'selected' : ''} style="color:#ccc;">3순위 (일반)</option>
                        </select>
                    </div>
                    ${scheduleRowHTML}
                </div>
            `;
        }).join('');

        modal.innerHTML = `
            <div style="background:#202020;border:1px solid rgba(255,255,255,0.2);border-radius:8px;width:360px;box-shadow:0 8px 25px rgba(0,0,0,0.8);overflow:hidden;">
                <div style="background:#2b2b2b;padding:10px 14px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #444;">
                    <span style="font-weight:bold;color:#fff;font-size:13px;">🎯 보스별 사냥 여부 및 우선순위 설정</span>
                    <button id="boss-modal-x" style="background:none;border:none;color:#aaa;cursor:pointer;font-size:16px;">✕</button>
                </div>
                <div style="padding:12px 14px;max-height:420px;overflow-y:auto;">
                    <div style="font-size:11px;color:#aaa;margin-bottom:8px;line-height:1.4;">
- <span style="color:#ffca28;">1순위</span>: 전체 OFF·시간대·보스 OFF 무시 출동 / 2·3순위 중단<br>
- <span style="color:#4fc3f7;">2순위</span>: 1순위 다음 출동 / 3순위 전투 중단
                    </div>
                    <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
                        <button id="boss-all-on" style="background:#333;color:#88f;border:1px solid #555;padding:3px 8px;border-radius:4px;font-size:11px;cursor:pointer;">전체 선택</button>
                        <button id="boss-all-off" style="background:#333;color:#f88;border:1px solid #555;padding:3px 8px;border-radius:4px;font-size:11px;cursor:pointer;">전체 해제</button>
                    </div>
                    ${listHTML}
                </div>
                <div style="padding:10px 14px;background:#282828;text-align:right;border-top:1px solid #444;">
                    <button id="boss-modal-ok" style="background:#2e7d32;color:#fff;border:none;padding:6px 14px;border-radius:4px;cursor:pointer;font-weight:bold;font-size:12px;">확인 및 저장</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const close = () => { modal.style.display = 'none'; };
        modal.querySelector('#boss-modal-x').onclick = close;
        modal.querySelector('#boss-modal-ok').onclick = close;

        modal.querySelectorAll('.boss-chk').forEach(c => {
            c.onchange = (e) => setBossEnabledStatus(e.target.dataset.idx, e.target.checked);
        });
        modal.querySelectorAll('.boss-sched-chk').forEach(chk => {
            chk.onchange = (e) => {
                const idx = e.target.dataset.idx;
                const h = e.target.dataset.hour;
                setBossScheduleEnabled(idx, h, e.target.checked);
                console.log(`[정시 시간 설정] [${idx}] ${BOSS_TARGETS[idx]?.name} ${String(h).padStart(2, '0')}:00 ➔ ${e.target.checked ? '출동' : '제외'}`);
            };
        });
        modal.querySelectorAll('.boss-tier-select').forEach(sel => {
            sel.onchange = (e) => {
                const idx = e.target.dataset.idx;
                const newTier = parseInt(e.target.value, 10);
                setBossTier(idx, newTier);
                e.target.style.color = newTier === 1 ? '#ffca28' : (newTier === 2 ? '#4fc3f7' : '#ccc');
                console.log(`[우선순위 변경] [${idx}] ${BOSS_TARGETS[idx]?.name} ➔ ${newTier}순위`);
                sel.blur();
            };
        });
        modal.querySelector('#boss-all-on').onclick = () => {
            modal.querySelectorAll('.boss-chk').forEach(c => { c.checked = true; setBossEnabledStatus(c.dataset.idx, true); });
        };
        modal.querySelector('#boss-all-off').onclick = () => {
            modal.querySelectorAll('.boss-chk').forEach(c => { c.checked = false; setBossEnabledStatus(c.dataset.idx, false); });
        };
    }

    // 💡 설정 UI (헤더 전체 ON/OFF + 보스/정비/사냥터 + 경유지 관리 배치)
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
            width: 300px;
            border-radius: 8px;
            box-shadow: 0 4px 15px rgba(0,0,0,0.6);
            font-family: sans-serif;
            font-size: 13px;
            border: 1px solid rgba(255,255,255,0.2);
            user-select: none;
            ${posStyle}
        `;

        let startH = '', endH = '';
        for (let h = 0; h <= 24; h++) {
            const lbl = `${String(h).padStart(2, '0')}:00`;
            startH += `<option value="${h}" ${bossHuntStartHour === h ? 'selected' : ''}>${lbl}</option>`;
            endH += `<option value="${h}" ${bossHuntEndHour === h ? 'selected' : ''}>${lbl}</option>`;
        }

        let enhanceOptionsHTML = '';
        for (let lv = 1; lv <= 9; lv++) {
            enhanceOptionsHTML += `<option value="${lv}" ${autoEnhanceTargetLevel === lv ? 'selected' : ''}>+${lv}</option>`;
        }

        let slotOptionsHTML = '';
        for (let s = 30; s <= 90; s += 10) {
            slotOptionsHTML += `<option value="${s}" ${shopSellSlotThreshold === s ? 'selected' : ''}>${s}칸↑</option>`;
        }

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

        const isAnyMaintOn = isShopSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;

        panel.innerHTML = `
            <div id="bot-header" style="background:rgba(40,40,40,0.95);padding:10px 12px;border-top-left-radius:7px;border-top-right-radius:7px;font-weight:bold;display:flex;justify-content:space-between;align-items:center;cursor:move;border-bottom:1px solid #444;gap:6px;">
                <span style="pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">🛠️ 모닥 온라인 v4.53</span>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                    <button id="toggle-master-btn" title="전체 기능 ON/OFF (접기 상태에서도 사용 가능)" style="padding:2px 8px;font-size:11px;font-weight:bold;border-radius:4px;border:none;cursor:pointer;background:${isMasterBotEnabled ? '#1565c0' : '#616161'};color:#fff;">
                        ${isMasterBotEnabled ? 'ON' : 'OFF'}
                    </button>
                    <span id="bot-toggle" style="cursor:pointer;font-size:11px;color:#aaa;padding:2px 4px;">[접기]</span>
                </div>
            </div>
            <div id="bot-content" style="padding:12px 14px;">
                <div id="bot-sub-controls" style="opacity:${isMasterBotEnabled ? '1' : '0.45'};pointer-events:${isMasterBotEnabled ? 'auto' : 'none'};">
                    <!-- 🎯 보스 설정 그룹 -->
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                        <span style="font-size:12px;font-weight:bold;">보스 자동 사냥:</span>
                        <button id="toggle-boss-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:none;cursor:pointer;background:${isBossHuntingEnabled ? '#2e7d32' : '#c62828'};color:#fff;">
                            ${isBossHuntingEnabled ? 'ON' : 'OFF'}
                        </button>
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                        <span style="font-size:12px;font-weight:bold;">보스 목록·우선순위:</span>
                        <button id="open-filter-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:1px solid #555;cursor:pointer;background:#3b4252;color:#fff;">
                            선택 ⚙️
                        </button>
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:10px;margin-bottom:10px;border-bottom:1px solid rgba(255,255,255,0.1);">
                        <span style="font-size:12px;font-weight:bold;">사냥 시간대:</span>
                        <div style="display:flex;align-items:center;gap:3px;">
                            <select id="start-h" style="padding:2px;background:#333;color:#fff;border:1px solid #555;border-radius:3px;font-size:11px;">${startH}</select>
                            <span style="font-size:11px;">~</span>
                            <select id="end-h" style="padding:2px;background:#333;color:#fff;border:1px solid #555;border-radius:3px;font-size:11px;">${endH}</select>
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

                    <!-- 🏪 상점 자동 판매 -->
                    <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:5px;padding:6px 8px;margin-bottom:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                            <span style="font-size:12px;font-weight:bold;">상점 자동 판매:</span>
                            <button id="toggle-shop-btn" style="padding:3px 8px;font-size:11px;border-radius:4px;border:none;cursor:pointer;background:${isShopSellEnabled ? '#2e7d32' : '#c62828'};color:#fff;">
                                ${isShopSellEnabled ? 'ON' : 'OFF'}
                            </button>
                        </div>
                        <div id="shop-options-area" style="opacity:${isShopSellEnabled ? '1' : '0.45'};">
                            <div style="display:flex;justify-content:space-between;align-items:center;">
                                <span style="font-size:11px;color:#aaa;">판매 등급:</span>
                                <div style="display:flex;align-items:center;gap:8px;">
                                    ${gradeCheckboxesHTML}
                                </div>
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
        `;
        document.body.appendChild(panel);

        const masterBtn = panel.querySelector('#toggle-master-btn');
        const subControlsEl = panel.querySelector('#bot-sub-controls');
        masterBtn.addEventListener('mousedown', (e) => e.stopPropagation());
        masterBtn.onclick = async (e) => {
            e.stopPropagation();
            isMasterBotEnabled = !isMasterBotEnabled;
            localStorage.setItem('modak_master_bot_enabled', isMasterBotEnabled);
            masterBtn.style.background = isMasterBotEnabled ? '#1565c0' : '#616161';
            masterBtn.innerText = isMasterBotEnabled ? 'ON' : 'OFF';
            subControlsEl.style.opacity = isMasterBotEnabled ? '1' : '0.45';
            subControlsEl.style.pointerEvents = isMasterBotEnabled ? 'auto' : 'none';

            if (!isMasterBotEnabled) {
                console.log("🛑 [전체 기능 OFF] 일반 보스·마을 정비·사냥터 복귀를 중지합니다. (1순위 보스는 예외 출동)");
                for (let i = bossQueue.length - 1; i >= 0; i--) {
                    if (getBossTier(bossQueue[i].index) !== 1) {
                        bossQueue.splice(i, 1);
                    }
                }
                if (currentBossIndex === -1 || getBossTier(currentBossIndex) !== 1) {
                    runToken++;
                    activeWorkerId++;
                    currentBossIndex = -1;
                    isRunning = false;
                    isReturning = false;
                    await setAutoHunting(false);
                    if (bossQueue.some(b => !defeatedBosses.has(b.index) && !isBossOnCooldown(b.index) && getBossTier(b.index) === 1)) {
                        executeBossQueueWorker();
                    }
                }
            } else {
                console.log("✅ [전체 기능 ON] 모든 자동화 감시를 재개합니다.");
                lastInventoryCheckTime = Date.now();
            }
        };

        const maintCommonBoxEl = panel.querySelector('#maint-common-box');
        const shopOptionsAreaEl = panel.querySelector('#shop-options-area');
        const updateMaintBoxOpacity = () => {
            const anyOn = isShopSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;
            maintCommonBoxEl.style.opacity = anyOn ? '1' : '0.45';
            shopOptionsAreaEl.style.opacity = isShopSellEnabled ? '1' : '0.45';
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
                waypointInfoEl.innerText = `경유지(${wps.length}개): ${wpText}`;
                waypointInfoEl.style.color = '#ffd54f';
                clearWaypointBtnEl.style.display = 'inline-block';
            } else {
                waypointInfoEl.innerText = `경유지: 없음 (직선 이동)`;
                waypointInfoEl.style.color = '#aaa';
                clearWaypointBtnEl.style.display = 'none';
            }

            customControlsEl.style.display = 'flex';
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
            const customs = loadCustomHuntingGrounds();
            const target = customs.find(g => g.id === selectedHuntingGround);
            if (!target) return;

            const mapName = getCurrentMapName();
            const pos = getCoords();
            if (!mapName || !pos) {
                alert("현재 맵 또는 좌표를 읽을 수 없습니다.");
                return;
            }

            if (mapName !== target.map) {
                alert(`현재 맵('${mapName}')이 선택한 사냥터의 맵('${target.map}')과 다릅니다.\n'${target.map}' 맵 안의 꺾이는 지점으로 이동한 뒤 눌러주세요.`);
                return;
            }

            const rx = Number(pos.x.toFixed(2));
            const ry = Number(pos.y.toFixed(2));
            if (!Array.isArray(target.entryPath)) target.entryPath = [];

            const nextStep = target.entryPath.length + 1;
            if (!confirm(`'${target.name}'의 ${nextStep}차 경유지로 현재 좌표를 추가할까요?\n좌표: (${rx}, ${ry})\n\n(이동 순서: 경유지 1 ➔ 2 ... ➔ 최종 사냥터)`)) return;

            target.entryPath.push({ x: rx, y: ry });
            saveCustomHuntingGrounds(customs);
            renderGroundOptions();
            console.log(`🚩 [경유지 추가] '${target.name}' ${nextStep}차 경유지: (${rx}, ${ry})`);
        };

        panel.querySelector('#clear-waypoint-btn').onclick = () => {
            const customs = loadCustomHuntingGrounds();
            const target = customs.find(g => g.id === selectedHuntingGround);
            if (!target || !target.entryPath || target.entryPath.length === 0) return;

            if (!confirm(`'${target.name}'에 등록된 경유지 ${target.entryPath.length}개를 모두 초기화할까요?`)) return;

            target.entryPath = [];
            saveCustomHuntingGrounds(customs);
            renderGroundOptions();
            console.log(`🧹 [경유지 초기화] '${target.name}' 경유지 삭제 완료`);
        };

        panel.querySelector('#rename-ground-btn').onclick = () => {
            const customs = loadCustomHuntingGrounds();
            const target = customs.find(g => g.id === selectedHuntingGround);
            if (!target) return;

            const newName = prompt(`사냥터 이름을 수정합니다.\n(${target.map}: ${target.x}, ${target.y})`, target.name);
            if (newName === null) return;
            const trimmed = newName.trim();
            if (!trimmed) return;

            target.name = trimmed;
            saveCustomHuntingGrounds(customs);
            renderGroundOptions();
            console.log(`✏️ [사냥터 이름 수정] '${trimmed}'`);
        };

        panel.querySelector('#delete-ground-btn').onclick = () => {
            const customs = loadCustomHuntingGrounds();
            const target = customs.find(g => g.id === selectedHuntingGround);
            if (!target) return;

            if (!confirm(`저장된 사냥터 '${target.name}'을(를) 삭제하시겠습니까?`)) return;

            const updated = customs.filter(g => g.id !== selectedHuntingGround);
            saveCustomHuntingGrounds(updated);
            selectedHuntingGround = updated.length > 0 ? updated[0].id : "";
            if (selectedHuntingGround) {
                localStorage.setItem('modak_default_ground', selectedHuntingGround);
            } else {
                localStorage.removeItem('modak_default_ground');
            }
            renderGroundOptions();
            console.log(`🗑️ [커스텀 사냥터 삭제] '${target.name}' 삭제 완료`);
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

        panel.querySelector('#toggle-boss-btn').onclick = (e) => {
            isBossHuntingEnabled = !isBossHuntingEnabled;
            localStorage.setItem('modak_boss_hunt_enabled', isBossHuntingEnabled);
            e.target.style.background = isBossHuntingEnabled ? '#2e7d32' : '#c62828';
            e.target.innerText = isBossHuntingEnabled ? 'ON' : 'OFF';
        };
        panel.querySelector('#open-filter-btn').onclick = openBossFilterModal;

        const slotSelectEl = panel.querySelector('#shop-slot-select');
        slotSelectEl.addEventListener('click', () => window.focus());
        slotSelectEl.onchange = (e) => {
            shopSellSlotThreshold = parseInt(e.target.value, 10);
            localStorage.setItem('modak_shop_slot_threshold', shopSellSlotThreshold);
            maintenancePauseUntil = 0;
            console.log(`[정비 설정] 정비 시작 슬롯 기준 '${shopSellSlotThreshold}칸 이상'으로 변경 완료`);
            slotSelectEl.blur();
        };

        const intervalSelectEl = panel.querySelector('#shop-interval-select');
        intervalSelectEl.addEventListener('click', () => window.focus());
        intervalSelectEl.onchange = (e) => {
            shopCheckIntervalMin = parseInt(e.target.value, 10);
            localStorage.setItem('modak_shop_check_interval', shopCheckIntervalMin);
            lastInventoryCheckTime = Date.now();
            console.log(`[정비 설정] 정기 인벤토리 체크 주기 '${shopCheckIntervalMin > 0 ? shopCheckIntervalMin + '분' : '사용안함'}'(으)로 변경 완료`);
            intervalSelectEl.blur();
        };

        panel.querySelectorAll('.sell-grade-chk').forEach(chk => {
            chk.onchange = () => {
                shopSellGrades = Array.from(panel.querySelectorAll('.sell-grade-chk:checked')).map(el => el.value);
                localStorage.setItem('modak_shop_sell_grades', JSON.stringify(shopSellGrades));
                maintenancePauseUntil = 0;
                console.log(`[상점 설정] 판매 등급: [${shopSellGrades.join(', ') || '없음'}]`);
            };
        });

        panel.querySelector('#toggle-shop-btn').onclick = (e) => {
            isShopSellEnabled = !isShopSellEnabled;
            localStorage.setItem('modak_shop_sell_enabled', isShopSellEnabled);
            maintenancePauseUntil = 0;
            e.target.style.background = isShopSellEnabled ? '#2e7d32' : '#c62828';
            e.target.innerText = isShopSellEnabled ? 'ON' : 'OFF';
            updateMaintBoxOpacity();
        };
        const enhanceSelectEl = panel.querySelector('#enhance-level-select');
        enhanceSelectEl.addEventListener('click', () => window.focus());
        enhanceSelectEl.onchange = (e) => {
            autoEnhanceTargetLevel = parseInt(e.target.value, 10);
            localStorage.setItem('modak_auto_enhance_level', autoEnhanceTargetLevel);
            console.log(`[자동 강화 설정] 목표 수치 '+${autoEnhanceTargetLevel}'(으)로 변경 완료`);
            enhanceSelectEl.blur();
        };
        panel.querySelector('#toggle-enhance-btn').onclick = (e) => {
            isAutoEnhanceEnabled = !isAutoEnhanceEnabled;
            localStorage.setItem('modak_auto_enhance_enabled', isAutoEnhanceEnabled);
            e.target.style.background = isAutoEnhanceEnabled ? '#2e7d32' : '#c62828';
            e.target.innerText = isAutoEnhanceEnabled ? 'ON' : 'OFF';
            updateMaintBoxOpacity();
        };
        panel.querySelector('#toggle-storage-btn').onclick = (e) => {
            isStorageDepositEnabled = !isStorageDepositEnabled;
            localStorage.setItem('modak_storage_deposit_enabled', isStorageDepositEnabled);
            maintenancePauseUntil = 0;
            e.target.style.background = isStorageDepositEnabled ? '#2e7d32' : '#c62828';
            e.target.innerText = isStorageDepositEnabled ? 'ON' : 'OFF';
            updateMaintBoxOpacity();
        };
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
        let collapsed = false;
        toggleBtn.addEventListener('mousedown', (e) => e.stopPropagation());
        toggleBtn.onclick = () => {
            collapsed = !collapsed;
            content.style.display = collapsed ? 'none' : 'block';
            toggleBtn.innerText = collapsed ? '[펼치기]' : '[접기]';
        };

        const maintTimerEl = panel.querySelector('#maint-timer-display');
        const updateMaintTimerUI = () => {
            if (!maintTimerEl) return;
            const anyMaint = isShopSellEnabled || isAutoEnhanceEnabled || isStorageDepositEnabled;
            if (!isMasterBotEnabled || !anyMaint || shopCheckIntervalMin <= 0) {
                maintTimerEl.innerText = '--:--';
                maintTimerEl.style.color = '#888';
                return;
            }
            const now = Date.now();
            if (now < maintenancePauseUntil) {
                const pauseRemainSec = Math.max(0, Math.ceil((maintenancePauseUntil - now) / 1000));
                const pm = String(Math.floor(pauseRemainSec / 60)).padStart(2, '0');
                const ps = String(pauseRemainSec % 60).padStart(2, '0');
                maintTimerEl.innerText = `유예 ${pm}:${ps}`;
                maintTimerEl.style.color = '#ff8a80';
                return;
            }
            const targetTime = lastInventoryCheckTime + shopCheckIntervalMin * 60 * 1000;
            const remainMs = targetTime - now;
            if (remainMs <= 0) {
                maintTimerEl.innerText = '곧 점검';
                maintTimerEl.style.color = '#81c784';
            } else {
                const totalSec = Math.ceil(remainMs / 1000);
                const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
                const s = String(totalSec % 60).padStart(2, '0');
                maintTimerEl.innerText = `⏱ ${m}:${s}`;
                maintTimerEl.style.color = '#ffd54f';
            }
        };
        updateMaintTimerUI();
        setInterval(updateMaintTimerUI, 1000);
    }

    // 💡 채팅 감시 (월드 이벤트 보스 출현 예고 + [소식] 공략 성공 + 보스 '전리품 ' 로그 + 가방 가득 참 시스템 메시지 감지)
    const processedMessages = new Set();
    function handleChatFeedItem(node) {
        const textEl = node.querySelector('.chat-msg-text');
        const timeEl = node.querySelector('.chat-msg-time');
        if (!textEl) return;

        const text = textEl.innerText.trim();
        const msgSeq = Array.from(document.querySelectorAll('.chat-feed-item')).indexOf(node);
        const id = (timeEl ? timeEl.getAttribute('datetime') : '') + '_' + msgSeq + '_' + text;
        if (processedMessages.has(id)) return;
        processedMessages.add(id);

        if (processedMessages.size > 500) {
            const firstKey = processedMessages.values().next().value;
            processedMessages.delete(firstKey);
        }

        // 1. 채팅에서 '전리품 ' 확인 시 처치 확정 + 딜레이 후 돌아가기 실행
        if (isBossLootFeedItem(node)) {
            const activeIdx = activeDeathBossIndex !== -1 ? activeDeathBossIndex : currentBossIndex;
            if (activeIdx !== -1 || isOnRallyTrip || isHandlingDeath) {
                lastBossLootTimestamp = Date.now();
                console.log(`🎁 [보스 전리품 감지] "${text}" — 잠시 후 돌아가기 버튼을 실행합니다.`);
                if (activeIdx !== -1) {
                    markBossDefeated(activeIdx, "채팅 '전리품 ' 메시지 감지");
                }
                if (!isHandlingDeath && !isReturningViaRally) {
                    setTimeout(async () => {
                        if (isHandlingDeath || isReturningViaRally) return;
                        if (getWorldRallyReturnButton()) {
                            await tryReturnViaRally();
                        }
                    }, 1500);
                }
            }
            return;
        }

        // 2. 채팅에서 '[소식] ... 공략 성공!' 확인 시 보스 처치 확정 및 딜레이 후 복귀 시도
        if (text.includes("공략 성공!")) {
            const matchedSuccess = Object.entries(BOSS_TARGETS).find(([_, b]) => text.includes(b.name));
            if (matchedSuccess) {
                const sIdx = parseInt(matchedSuccess[0], 10);
                markBossDefeated(sIdx, "채팅 '공략 성공!' 소식 감지");
                if ((sIdx === currentBossIndex || isOnRallyTrip) && !isHandlingDeath && !isReturningViaRally) {
                    setTimeout(async () => {
                        if (isHandlingDeath || isReturningViaRally) return;
                        if (getWorldRallyReturnButton()) {
                            await tryReturnViaRally();
                        }
                    }, 1500);
                }
            }
            return;
        }

        if (node.classList.contains('is-system') && text.includes("보관 공간이 부족해 아이템을 획득하지 못했습니다")) {
            if (!isMasterBotEnabled) return;
            if (currentBossIndex !== -1 && !defeatedBosses.has(currentBossIndex) && !isBossOnCooldown(currentBossIndex)) return;
            if (Date.now() < maintenancePauseUntil) return;
            const now = Date.now();
            if (now - lastBagFullTriggerTime > 60000) {
                lastBagFullTriggerTime = now;
                isBagFullPending = true;
                console.log("🚨 [가방 포화 감지] 시스템 메시지 확인! 즉시 상점·강화·보관함 정비 루틴을 시작합니다.");
                if (!isRunning && !isReturning && !isHandlingDeath && bossQueue.length === 0) {
                    returnToDefaultHuntingGround();
                }
            }
            return;
        }

        if (!node.classList.contains('is-world_event')) return;

        const matchedEntry = Object.entries(BOSS_TARGETS).find(([_, b]) => text.includes(b.name));
        if (!matchedEntry) return;

        const bIdx = parseInt(matchedEntry[0], 10);
        const bName = matchedEntry[1].name;

        if (text.includes("출현")) {
            if (isBossOnCooldown(bIdx)) {
                console.log(`⏭️ [채팅 스킵: 쿨다운] [${bIdx}] ${bName}`);
                return;
            }
            if (currentBossIndex === bIdx) {
                return;
            }
            if (!isScheduledBossAllowedNow(bIdx)) {
                console.log(`⏰ [정시 레이드 시간 미체크] [${bIdx}] ${bName} (체크 해제된 출현 시간대이므로 건너뜁니다)`);
                return;
            }

            // 새 출현 메시지가 왔으므로 이전 회차 처치/합류 기록 초기화
            defeatedBosses.delete(bIdx);
            joinedRallyBosses.delete(bIdx);
            if (/60\s*초\s*후/.test(text)) {
                bossSpawnNoticeAt.set(bIdx, Date.now());
            }

            console.log(`[출현 감지] [${bIdx}] ${bName}`);
            if (!getBossEnabledStatus(bIdx)) {
                console.log(`⏭️ [출현 후 스킵: 보스 OFF] [${bIdx}] ${bName}`);
                return;
            }

            const tier = getBossTier(bIdx);
            if (!isMasterBotEnabled && tier !== 1) return;

            if (tier === 1 || isBossHuntingEnabled) {
                const reactionDelay = Math.floor(Math.random() * 251) + 900;
                setTimeout(() => enqueueBossTask(bIdx, bName), reactionDelay);
            } else {
                console.log(`⏭️ [출현 후 스킵: 보스 자동 사냥 OFF] [${bIdx}] ${bName} (${tier}순위)`);
            }
        }
    }

    const observer = new MutationObserver((mutations) => {
        let shouldCheckDeath = false;
        let shouldScanRally = false;
        const chatNodesToCheck = new Set();

        for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (m.type === 'attributes') {
                const target = m.target;
                if (target && target.nodeType === 1) {
                    if (target.closest?.('.world-rally-slot')) {
                        shouldScanRally = true;
                    } else if (target.classList?.contains('death-overlay') || target.closest?.('.death-overlay')) {
                        shouldCheckDeath = true;
                    } else if (target.classList?.contains('chat-feed-item') || target.closest?.('.chat-feed-item')) {
                        const feedItem = target.classList?.contains('chat-feed-item') ? target : target.closest('.chat-feed-item');
                        if (feedItem) chatNodesToCheck.add(feedItem);
                    }
                }
                continue;
            }

            for (let j = 0; j < m.addedNodes.length; j++) {
                const n = m.addedNodes[j];
                if (!n) continue;

                if (n.nodeType === 3) {
                    const parentFeed = n.parentElement?.closest?.('.chat-feed-item');
                    if (parentFeed) chatNodesToCheck.add(parentFeed);
                    continue;
                }

                if (n.nodeType !== 1) continue;

                if (n.classList?.contains('death-overlay') || n.querySelector?.('div.death-overlay')) {
                    shouldCheckDeath = true;
                }
                if (n.closest?.('.world-rally-slot') || n.querySelector?.('.world-rally-slot')) {
                    shouldScanRally = true;
                }

                if (n.classList?.contains('chat-feed-item')) {
                    chatNodesToCheck.add(n);
                } else {
                    const parentFeed = n.closest?.('.chat-feed-item');
                    if (parentFeed) chatNodesToCheck.add(parentFeed);
                    n.querySelectorAll?.('.chat-feed-item').forEach(item => chatNodesToCheck.add(item));
                }
            }
        }

        chatNodesToCheck.forEach(handleChatFeedItem);
        if (shouldCheckDeath) checkAndHandleDeath();
        if (shouldScanRally) scanWorldRallyJoinSlot();
    });
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'disabled', 'aria-disabled']
    });

    window.addEventListener('load', createSettingsUI);
    if (document.readyState === 'complete' || document.readyState === 'interactive') createSettingsUI();

    // 💡 [테스트 전용 강제 중단 및 이동 검증 헬퍼]
    window.testStop = async () => {
        console.log("🛑 [테스트 강제 중단] 모든 이동/보스 대기, 대기열 및 쿨다운/격리 목록을 즉시 초기화합니다.");
        runToken++;
        activeWorkerId++;
        bossQueue.length = 0;
        BROKEN_BOSS_MAPS.clear();
        BOSS_COOLDOWN_UNTIL.clear();
        joinedRallyBosses.clear();
        bossSpawnNoticeAt.clear();
        isOnRallyTrip = false;
        isChainedRallyJump = false;
        isReturningViaRally = false;
        currentBossIndex = -1;
        activeDeathBossIndex = -1;
        isRunning = false;
        isReturning = false;
        await setAutoHunting(false);
    };

    window.testBossMove = async (bossIndex) => {
        const targetInfo = BOSS_TARGETS[bossIndex];
        if (!targetInfo) {
            console.log(`❌ 존재하지 않는 보스 번호입니다: ${bossIndex}`);
            return;
        }
        await window.testStop();
        const myToken = ++runToken;
        console.log(`🧪 [보스 이동 전용 테스트] [${bossIndex}] ${targetInfo.name} (${targetInfo.map}) 이동 시작...`);

        const joined = await tryJoinBossViaRally(bossIndex, myToken, true);
        const mapOk = joined ? true : await navigateToMap(targetInfo.map, myToken, -1);
        if (!mapOk || myToken !== runToken) {
            console.log(`❌ [테스트 실패/중단] 맵 이동 실패 (${targetInfo.map})`);
            return false;
        }

        if (!joined) {
            await ensureMount(3, myToken);
            if (targetInfo.entryPath) {
                for (const wp of targetInfo.entryPath) {
                    await glideToTarget(wp.x, wp.y, 2.8, 2.3, 15, myToken, -1);
                    if (myToken !== runToken) return false;
                }
            }
            const arrived = await glideToTarget(targetInfo.x, targetInfo.y, 3.2, 2.5, 20, myToken, -1);
            console.log(`${arrived ? '✅ [이동 테스트 성공]' : '⚠️ [이동 타임아웃]'} [${bossIndex}] ${targetInfo.name} 도착 완료 (전투 대기 생략)`);
            return arrived;
        }

        console.log(`✅ [월드 랠리 텔레포트 테스트 성공] [${bossIndex}] ${targetInfo.name} 보스 앞 도착 완료`);
        return true;
    };

    window.testCoords = getCoords;
    window.testGlide = glideToTarget;
    window.testNavigate = navigateToMap;
    window.testBossTask = enqueueBossTask;
    window.testMoveHuntingGround = returnToDefaultHuntingGround;
    window.testCheckBag = checkInventorySlotCount;
    window.testShop = visitShopAndSellItems;
    window.testBlacksmith = visitBlacksmithAndEnhance;
    window.testStorage = visitStorageAndDeposit;
    window.testRallyJoin = (bossIndex, token = runToken) => tryJoinBossViaRally(bossIndex, token, true);
    window.testRallyReturn = tryReturnViaRally;

    console.log("모닥 온라인 자동화 v4.53 로딩 완료!");
})();
