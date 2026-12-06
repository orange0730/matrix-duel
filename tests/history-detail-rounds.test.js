// tests/history-detail-rounds.test.js — 歷史詳情頁顯示每回合 AP 明細（製作人循環 19）
// 用法：node tests/history-detail-rounds.test.js（不需套件、不需啟動伺服器）
// 詳情頁在雙方累計 AP 下面，用可收合區塊顯示每回合明細，沿用結算畫面
// 現成的 formatBattleReportRounds，不重寫一份。沒有明細的舊紀錄維持原樣，
// 不顯示 0 或 undefined。明細只寫數字，不寫勝負歸因、不比較、不寫評語。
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

// 假 DOM（與 history-detail-battle-report.test.js 相同寫法）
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

// 抽出 showHistoryDetails（連同 toggleHistoryModal）與戰報區塊；
// formatBattleReportRounds 在戰報區塊的切片範圍內，詳情頁直接沿用它
const detailStart = script.indexOf('function showHistoryDetails(gameId)');
const detailEnd = script.indexOf('function getPieceSVG', detailStart);
const reportStart = script.indexOf('let currentBattleReport = null;');
const reportEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', reportStart);
const extracted =
    'var localHistory = [];\n' +
    script.slice(detailStart, detailEnd) +
    script.slice(reportStart, reportEnd);
eval(extracted);

const withRounds = {
    gameId: 'match_1', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 3,
    apSpent: { p1: 4, p2: 5 },
    apSpentByRound: [
        { round: 1, p1: 2, p2: 3 },
        { round: 2, p1: 0, p2: 2 },
        { round: 3, p1: 2, p2: 0 },
    ],
    logs: [],
};
const withApNoRounds = {
    gameId: 'match_2', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '紅方獲勝', roundsCount: 2,
    apSpent: { p1: 2, p2: 3 },
    logs: [],
};
const withEmptyRounds = {
    gameId: 'match_3', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 2,
    apSpent: { p1: 2, p2: 3 },
    apSpentByRound: [],
    logs: [],
};
const oldEntry = {
    gameId: 'match_4', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '紅方獲勝', roundsCount: 5,
    logs: [],
};
const unsortedEntry = {
    gameId: 'match_5', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 2,
    apSpent: { p1: 2, p2: 3 },
    apSpentByRound: [
        { round: 2, p1: 0, p2: 2 },
        { round: 1, p1: 2, p2: 1 },
        { round: 'x', p1: 9, p2: 9 },
    ],
    logs: [],
};

function detailTitleHtml() {
    const title = bodyEl.children.find((c) => c.className === 'history-detail-title');
    return title ? title.innerHTML : '';
}

(async () => {
    // 1. 有明細的詳情顯示每回合數字
    localHistory.length = 0;
    localHistory.push(withRounds);
    showHistoryDetails('match_1');
    let html = detailTitleHtml();
    check('詳情顯示第 1 回合明細', html.includes('第 1 回合：藍方 2 AP、紅方 3 AP'));
    check('詳情顯示第 2 回合明細', html.includes('第 2 回合：藍方 0 AP、紅方 2 AP'));
    check('詳情顯示第 3 回合明細', html.includes('第 3 回合：藍方 2 AP、紅方 0 AP'));
    check('詳情仍顯示雙方累計 AP', html.includes('藍方累計消耗 AP：</b>4') && html.includes('紅方累計消耗 AP：</b>5'));
    check('明細用可收合區塊', html.includes('<details class="battle-report-rounds">'));
    check('明細預設收合', !html.includes('<details class="battle-report-rounds" open'));
    check('明細標題是每回合 AP 明細', html.includes('<summary>每回合 AP 明細</summary>'));

    // 2. 明細加總等於累計總數
    const sumP1 = withRounds.apSpentByRound.reduce((s, e) => s + e.p1, 0);
    const sumP2 = withRounds.apSpentByRound.reduce((s, e) => s + e.p2, 0);
    check('明細加總等於累計總數',
        sumP1 === withRounds.apSpent.p1 && sumP2 === withRounds.apSpent.p2);

    // 3. 複製戰報文字不變：只有總數，不含每回合明細
    const btn = makeEl();
    btn.innerText = '複製戰報';
    clipboardText = null;
    const ok = await copyBattleReport(btn);
    check('有明細時複製成功回傳 true', ok === true);
    check('複製文字不含每回合明細', clipboardText && !clipboardText.includes('每回合'));
    check('複製文字仍含總數',
        clipboardText.includes('藍方累計消耗 AP：4') && clipboardText.includes('紅方累計消耗 AP：5'));
    runTimers();

    // 4. 只有累計 AP、沒有明細的紀錄：顯示 AP，不顯示明細區塊
    localHistory.length = 0;
    localHistory.push(withApNoRounds);
    showHistoryDetails('match_2');
    html = detailTitleHtml();
    check('沒有明細時仍顯示累計 AP', html.includes('藍方累計消耗 AP：</b>2'));
    check('沒有明細時不顯示明細區塊', !html.includes('battle-report-rounds'));
    check('沒有明細時不顯示 undefined', !html.includes('undefined'));

    // 5. 明細為空陣列：不顯示明細區塊
    localHistory.length = 0;
    localHistory.push(withEmptyRounds);
    showHistoryDetails('match_3');
    html = detailTitleHtml();
    check('明細空陣列時不顯示明細區塊', !html.includes('battle-report-rounds'));

    // 6. 舊紀錄沒有 apSpent：維持原樣
    localHistory.length = 0;
    localHistory.push(oldEntry);
    showHistoryDetails('match_4');
    html = detailTitleHtml();
    check('舊紀錄詳情不顯示 AP', !html.includes('AP'));
    check('舊紀錄詳情不顯示明細區塊', !html.includes('battle-report-rounds'));
    check('舊紀錄詳情不顯示 undefined', !html.includes('undefined'));

    // 7. 亂序明細照回合號排序，無效回合跳過
    localHistory.length = 0;
    localHistory.push(unsortedEntry);
    showHistoryDetails('match_5');
    html = detailTitleHtml();
    check('亂序明細照回合號排序',
        html.indexOf('第 1 回合') < html.indexOf('第 2 回合'));
    check('無效回合跳過', !html.includes('9 AP'));

    // 8. 找不到的 gameId：不報錯，內容不變
    const before = detailTitleHtml();
    showHistoryDetails('match_不存在');
    check('找不到的 gameId 不報錯且內容不變', detailTitleHtml() === before);

    global.setTimeout = realSetTimeout;
    console.log(`\n${pass} 通過，${fail} 失敗`);
    process.exit(fail ? 1 : 0);
})();
