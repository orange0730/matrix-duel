// tests/history-detail-battle-report.test.js — 歷史詳情頁顯示戰報（製作人循環 13）
// 用法：node tests/history-detail-battle-report.test.js（不需套件、不需啟動伺服器）
// 詳情頁除了總回合數，再顯示雙方累計消耗 AP；舊紀錄沒有 apSpent 時
// 維持原樣，不顯示 0 或 undefined。複製按鈕只在有完整戰報時出現，
// 複製沿用現成的 formatBattleReportText 與 copyBattleReport。
const fs = require('fs');
const path = require('path');

let pass = 0;
let fail = 0;
function check(name, ok) {
    if (ok) { pass++; console.log(`PASS ${name}`); }
    else { fail++; console.log(`FAIL ${name}`); }
}

const root = path.join(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');

// 假 DOM
function makeEl() {
    const el = {
        innerText: '', className: '', style: {},
        children: [],
        appendChild(child) { this.children.push(child); return child; },
    };
    // 真實 DOM 設 innerHTML = '' 會清掉子節點，假 DOM 也照做，
    // 否則連看兩筆詳情時會撈到上一筆的標題
    let html = '';
    Object.defineProperty(el, 'innerHTML', {
        get() { return html; },
        set(v) {
            html = v;
            if (v === '') el.children.length = 0;
        },
    });
    return el;
}
const created = [];
const bodyEl = makeEl();
const els = { 'history-modal-body': bodyEl, 'history-modal': makeEl() };
global.document = {
    getElementById: (id) => els[id] || null,
    createElement: () => {
        const el = makeEl();
        created.push(el);
        return el;
    },
    body: { appendChild() {}, removeChild() {} },
    execCommand: () => true,
};
let clipboardText = null;
Object.defineProperty(globalThis, 'navigator', {
    value: {
        clipboard: {
            writeText: (t) => { clipboardText = t; return Promise.resolve(); },
        },
    },
    configurable: true,
});

// 攔截 setTimeout：只記下回呼，不立刻執行，測試再手動觸發
let timers = [];
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn) => { timers.push(fn); return 0; };
function runTimers() { const t = timers; timers = []; t.forEach((fn) => fn()); }

// 抽出 showHistoryDetails（連同 toggleHistoryModal）與戰報區塊
const detailStart = script.indexOf('function showHistoryDetails(gameId)');
const detailEnd = script.indexOf('function getPieceSVG', detailStart);
const reportStart = script.indexOf('let currentBattleReport = null;');
const reportEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', reportStart);
const extracted =
    'var localHistory = [];\n' +
    script.slice(detailStart, detailEnd) +
    script.slice(reportStart, reportEnd);
eval(extracted);

const withAp = {
    gameId: 'match_1', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 7,
    apSpent: { p1: 12, p2: 9 },
    logs: ['第 1 回合：藍方執行行動消耗了 2 AP。'],
};
const oldEntry = {
    gameId: 'match_2', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '紅方獲勝', roundsCount: 5,
    logs: ['第 1 回合：紅方執行行動消耗了 2 AP。'],
};
const partialEntry = {
    gameId: 'match_3', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 4, apSpent: { p1: 8 },
    logs: [],
};
const expected = [
    '陣列對決戰報',
    '總回合數：7 回合',
    '藍方累計消耗 AP：12',
    '紅方累計消耗 AP：9',
    'https://matrix.wudodo.me',
].join('\n');

function detailTitleHtml() {
    const title = bodyEl.children.find((c) => c.className === 'history-detail-title');
    return title ? title.innerHTML : '';
}

(async () => {
    // 1. 有完整 apSpent 的詳情顯示雙方 AP
    localHistory.length = 0;
    localHistory.push(withAp);
    showHistoryDetails('match_1');
    const html = detailTitleHtml();
    check('詳情顯示總回合數', html.includes('總回合數:</b> 7 回合'));
    check('詳情顯示藍方累計 AP', html.includes('藍方累計消耗 AP：</b>12'));
    check('詳情顯示紅方累計 AP', html.includes('紅方累計消耗 AP：</b>9'));

    // 2. 複製按鈕只在有戰報時出現，且複製沿用現成邏輯
    check('有戰報時詳情顯示複製按鈕',
        html.includes('share-battle-report-btn') &&
        html.includes('複製戰報') &&
        html.includes('onclick="copyBattleReport(this)"'));
    const btn = makeEl();
    btn.innerText = '複製戰報';
    clipboardText = null;
    const ok = await copyBattleReport(btn);
    check('詳情複製成功回傳 true', ok === true);
    check('詳情複製寫入的文字正確', clipboardText === expected);
    check('詳情複製成功按鈕顯示已複製', btn.innerText === '已複製');
    runTimers();
    check('兩秒後按鈕恢復複製戰報', btn.innerText === '複製戰報');

    // 3. 舊紀錄沒有 apSpent：維持原樣
    localHistory.length = 0;
    localHistory.push(oldEntry);
    showHistoryDetails('match_2');
    const oldHtml = detailTitleHtml();
    check('舊紀錄詳情不顯示 AP', !oldHtml.includes('AP'));
    check('舊紀錄詳情不顯示 undefined', !oldHtml.includes('undefined'));
    check('舊紀錄詳情不顯示複製按鈕', !oldHtml.includes('share-battle-report-btn'));
    check('舊紀錄詳情仍顯示總回合數', oldHtml.includes('總回合數:</b> 5 回合'));
    // currentBattleReport 宣告在抽出的程式碼裡，測試直接讀不到；
    // 改從行為驗證：舊紀錄看完後按複製應該失敗，因為已無戰報可複製
    const oldBtn = makeEl();
    oldBtn.innerText = '複製戰報';
    const oldOk = await copyBattleReport(oldBtn);
    check('舊紀錄詳情不留上局戰報，複製回傳 false', oldOk === false);
    check('舊紀錄詳情複製按鈕顯示複製失敗', oldBtn.innerText === '複製失敗');

    // 4. apSpent 不完整：不顯示
    localHistory.length = 0;
    localHistory.push(partialEntry);
    showHistoryDetails('match_3');
    const partialHtml = detailTitleHtml();
    check('apSpent 只有 p1 時不顯示 AP', !partialHtml.includes('累計消耗 AP'));
    check('apSpent 只有 p1 時不顯示複製按鈕', !partialHtml.includes('share-battle-report-btn'));

    // 5. 找不到的 gameId：不報錯，內容不變
    const before = detailTitleHtml();
    showHistoryDetails('match_不存在');
    check('找不到的 gameId 不報錯且內容不變', detailTitleHtml() === before);

    global.setTimeout = realSetTimeout;
    console.log(`\n${pass} 通過，${fail} 失敗`);
    process.exit(fail ? 1 : 0);
})();
