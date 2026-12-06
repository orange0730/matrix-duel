// tests/history-duration.test.js — 歷史列表與詳情頁顯示對局用時（製作人循環 25）
// 用法：node tests/history-duration.test.js（不需套件、不需啟動伺服器）
// 列表摘要在回合數後面加對局用時，詳情頁戰報區塊也加一行對局用時，
// 兩處都沿用 formatGameDuration 的格式。沒有 durationSeconds 的舊紀錄
// 維持原樣，不顯示用時、不顯示 0 或 undefined。只寫數字，不寫勝負歸因、
// 不比較、不寫評語。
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

// 假 DOM（與 history-detail-rounds.test.js 相同寫法）
function makeEl() {
    const el = {
        innerText: '', className: '', style: {},
        children: [],
        appendChild(child) { this.children.push(child); return child; },
    };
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

let timers = [];
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn) => { timers.push(fn); return 0; };
function runTimers() { const t = timers; timers = []; t.forEach((fn) => fn()); }

// 抽出 showHistoryDetails、戰報區塊（內含 formatGameDuration）與歷史輔助函式
const detailStart = script.indexOf('function showHistoryDetails(gameId)');
const detailEnd = script.indexOf('function getPieceSVG', detailStart);
const reportStart = script.indexOf('let currentBattleReport = null;');
const reportEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', reportStart);
const historyStart = script.indexOf('function formatHistoryApSpent');
const historyEnd = script.indexOf('// 戰報複製文字', historyStart);
const extracted =
    'var localHistory = [];\n' +
    script.slice(detailStart, detailEnd) +
    script.slice(reportStart, reportEnd) +
    script.slice(historyStart, historyEnd);
eval(extracted);

// 模擬歷史列表那行摘要的寫法
function historySummary(entry) {
    return `${entry.endReason} (${entry.roundsCount} 回合${formatHistoryApSpent(entry)}${formatHistoryDuration(entry)})`;
}

const withAll = {
    gameId: 'match_1', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 7,
    apSpent: { p1: 12, p2: 9 },
    apSpentByRound: [{ round: 1, p1: 2, p2: 3 }],
    durationSeconds: 542,
    logs: [],
};
const withApNoDuration = {
    gameId: 'match_2', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '紅方獲勝', roundsCount: 5,
    apSpent: { p1: 8, p2: 6 },
    logs: [],
};
const oldEntry = {
    gameId: 'match_3', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 5,
    logs: [],
};
const durationOnlyEntry = {
    gameId: 'match_4', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '紅方獲勝', roundsCount: 4,
    durationSeconds: 300,
    logs: [],
};

function detailTitleHtml() {
    const title = bodyEl.children.find((c) => c.className === 'history-detail-title');
    return title ? title.innerHTML : '';
}

(async () => {
    // 1. formatHistoryDuration 格式正確
    check('45 秒顯示為 45 秒',
        formatHistoryDuration({ durationSeconds: 45 }) === '，對局用時：45 秒');
    check('90 秒顯示為 1 分 30 秒',
        formatHistoryDuration({ durationSeconds: 90 }) === '，對局用時：1 分 30 秒');
    check('3661 秒顯示為 1 小時 1 分 1 秒',
        formatHistoryDuration({ durationSeconds: 3661 }) === '，對局用時：1 小時 1 分 1 秒');
    check('60 秒顯示為 1 分 0 秒',
        formatHistoryDuration({ durationSeconds: 60 }) === '，對局用時：1 分 0 秒');
    check('3600 秒顯示為 1 小時 0 分 0 秒',
        formatHistoryDuration({ durationSeconds: 3600 }) === '，對局用時：1 小時 0 分 0 秒');
    check('0 秒是真實數字，照實顯示',
        formatHistoryDuration({ durationSeconds: 0 }) === '，對局用時：0 秒');

    // 2. 沒有用時或用時不合法：不顯示
    check('沒有 durationSeconds 欄位時回傳空字串', formatHistoryDuration(oldEntry) === '');
    check('durationSeconds 是字串時不顯示',
        formatHistoryDuration({ durationSeconds: '542' }) === '');
    check('durationSeconds 是負數時不顯示',
        formatHistoryDuration({ durationSeconds: -5 }) === '');
    check('entry 為 null 時不顯示', formatHistoryDuration(null) === '');

    // 3. 列表摘要：有 AP 也有用時
    check('列表摘要含回合數、AP 與用時',
        historySummary(withAll) === '藍方獲勝 (7 回合，藍方 12 AP、紅方 9 AP，對局用時：9 分 2 秒)');
    check('列表摘要用時在 AP 後面',
        historySummary(withAll).indexOf('藍方 12 AP') < historySummary(withAll).indexOf('對局用時'));
    check('有 AP 沒用時：摘要有 AP，沒用時',
        historySummary(withApNoDuration) === '紅方獲勝 (5 回合，藍方 8 AP、紅方 6 AP)');
    check('舊紀錄摘要維持原樣',
        historySummary(oldEntry) === '藍方獲勝 (5 回合)');
    check('舊紀錄摘要不含 undefined', !historySummary(oldEntry).includes('undefined'));
    check('舊紀錄摘要不含用時', !historySummary(oldEntry).includes('用時'));

    // 4. 列表渲染真的接上這個函式
    check('歷史列表摘要有呼叫 formatHistoryDuration',
        script.includes('${formatHistoryApSpent(entry)}${formatHistoryDuration(entry)}'));

    // 5. 詳情頁：有 AP 也有用時，顯示用時行
    localHistory.length = 0;
    localHistory.push(withAll);
    showHistoryDetails('match_1');
    let html = detailTitleHtml();
    check('詳情顯示對局用時', html.includes('<b>對局用時：</b>9 分 2 秒'));
    check('詳情仍顯示雙方累計 AP', html.includes('藍方累計消耗 AP：</b>12') && html.includes('紅方累計消耗 AP：</b>9'));
    check('詳情用時在 AP 後面',
        html.indexOf('紅方累計消耗 AP') < html.indexOf('對局用時'));
    check('詳情不顯示 undefined', !html.includes('undefined'));

    // 6. 詳情頁：有 AP 沒用時，顯示 AP，不顯示用時
    localHistory.length = 0;
    localHistory.push(withApNoDuration);
    showHistoryDetails('match_2');
    html = detailTitleHtml();
    check('沒用時仍顯示累計 AP', html.includes('藍方累計消耗 AP：</b>8'));
    check('沒用時不顯示用時行', !html.includes('對局用時'));
    check('沒用時不顯示 undefined', !html.includes('undefined'));

    // 7. 詳情頁：舊紀錄維持原樣
    localHistory.length = 0;
    localHistory.push(oldEntry);
    showHistoryDetails('match_3');
    html = detailTitleHtml();
    check('舊紀錄詳情不顯示 AP', !html.includes('AP'));
    check('舊紀錄詳情不顯示用時', !html.includes('用時'));
    check('舊紀錄詳情不顯示 undefined', !html.includes('undefined'));

    // 8. 只有用時、沒有 apSpent 的紀錄：戰報區塊不存在，用時不顯示
    localHistory.length = 0;
    localHistory.push(durationOnlyEntry);
    showHistoryDetails('match_4');
    html = detailTitleHtml();
    check('沒有戰報區塊時不顯示用時', !html.includes('對局用時'));
    check('沒有戰報區塊時不顯示 undefined', !html.includes('undefined'));

    // 9. 複製戰報文字不變：只有總數，不含用時
    localHistory.length = 0;
    localHistory.push(withAll);
    showHistoryDetails('match_1');
    const btn = makeEl();
    btn.innerText = '複製戰報';
    clipboardText = null;
    const ok = await copyBattleReport(btn);
    check('有明細時複製成功回傳 true', ok === true);
    check('複製文字不含用時', clipboardText && !clipboardText.includes('用時'));
    check('複製文字仍含總數',
        clipboardText.includes('藍方累計消耗 AP：12') && clipboardText.includes('紅方累計消耗 AP：9'));
    runTimers();

    // 10. 找不到的 gameId：不報錯，內容不變
    const before = detailTitleHtml();
    showHistoryDetails('match_不存在');
    check('找不到的 gameId 不報錯且內容不變', detailTitleHtml() === before);

    global.setTimeout = realSetTimeout;
    console.log(`\n${pass} 通過，${fail} 失敗`);
    process.exit(fail ? 1 : 0);
})();
