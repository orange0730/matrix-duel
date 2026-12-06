// tests/history-detail-lineups.test.js — 歷史詳情頁顯示雙方陣容（製作人循環 29）
// 用法：node tests/history-detail-lineups.test.js（不需套件、不需啟動伺服器）
// 後端 saveGameHistory 把戰報裡的 lineups 存進歷史紀錄（只存有完整陣容的，
// 缺資料就不存）；前端詳情頁在戰報區塊加兩行「藍方陣容：X、Y」「紅方陣容：X、Y」
// 沿用結算畫面現成的 formatGameOverLineups，不重寫一份。沒有陣容的舊紀錄維持
// 原樣，不顯示未知或 undefined。歷史列表不用改。只寫兵種名稱，不寫勝負歸因、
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
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');

// ---- 1. 後端：saveGameHistory 存 lineups ----
check('saveGameHistory 有取陣容的接線',
    server.includes('getRoomLineups(room.gameState)'));
check('saveGameHistory 只在完整時存 lineups',
    server.includes('historyEntry.lineups = lineups'));

const helperStart = server.indexOf('const LINEUP_PIECE_TYPES');
const helperEnd = server.indexOf('// 客觀戰報每回合明細', helperStart);
const saveStart = server.indexOf('function saveGameHistory(roomId, room, winnerKey, endReason)');
const saveEnd = server.indexOf('// 行動有效性校驗', saveStart);
function makeRoom(gameState) {
    return {
        p1: 'playerA', p2: 'playerB', p1Name: '藍方玩家', p2Name: '紅方玩家',
        roundsCount: 3, apSpent: { p1: 4, p2: 5 }, battleLogs: [], gameState,
    };
}
function fullState() {
    return {
        p1: { piece1: { type: 'assault' }, piece2: { type: 'defense' } },
        p2: { piece1: { type: 'assassin' }, piece2: { type: 'disrupter' } },
    };
}
let stored = [];
const fakeIo = { emit() {} };
const fakeFs = { writeFileSync() {} };
const saveFn = new Function('fs', 'io', 'HISTORY_FILE', 'gameHistory',
    server.slice(helperStart, helperEnd) + '\n' +
    server.slice(saveStart, saveEnd) + '\nreturn saveGameHistory;')(
    fakeFs, fakeIo, '/tmp/history-detail-lineups-test.json', stored);

saveFn('match_1', makeRoom(fullState()), 'p1', '藍方獲勝');
check('完整 gameState 的歷史紀錄存了雙方陣容',
    stored.length === 1 && stored[0].lineups &&
    stored[0].lineups.p1.join(',') === 'assault,defense' &&
    stored[0].lineups.p2.join(',') === 'assassin,disrupter');
stored.length = 0;
saveFn('match_2', makeRoom(null), 'p1', '藍方獲勝');
check('沒有 gameState 的歷史紀錄不存 lineups',
    stored.length === 1 && !('lineups' in stored[0]));
stored.length = 0;
saveFn('match_3', makeRoom({ p1: { piece1: { type: 'assault' } }, p2: fullState().p2 }), 'p1', '藍方獲勝');
check('缺一個兵種的歷史紀錄不存 lineups',
    stored.length === 1 && !('lineups' in stored[0]));
stored.length = 0;
saveFn('match_4', makeRoom({
    p1: { piece1: { type: 'assault' }, piece2: { type: 'king' } },
    p2: fullState().p2,
}), 'p1', '藍方獲勝');
check('兵種不合法的歷史紀錄不存 lineups',
    stored.length === 1 && !('lineups' in stored[0]));

// ---- 2. 前端：showHistoryDetails 顯示陣容 ----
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

// getChineseName 定義在抽出範圍之後，另外抽出來
const nameStart = script.indexOf('function getChineseName');
const nameEnd = script.indexOf('const RECOMMENDED_LINEUPS', nameStart);
eval(script.slice(nameStart, nameEnd));

// 抽出 showHistoryDetails（連同 toggleHistoryModal）與戰報區塊；
// formatGameOverLineups 在戰報區塊的切片範圍內，詳情頁直接沿用它
const detailStart = script.indexOf('function showHistoryDetails(gameId)');
const detailEnd = script.indexOf('function getPieceSVG', detailStart);
const reportStart = script.indexOf('let currentBattleReport = null;');
const reportEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', reportStart);
const extracted =
    'var localHistory = [];\n' +
    script.slice(detailStart, detailEnd) +
    script.slice(reportStart, reportEnd);
eval(extracted);

const withLineups = {
    gameId: 'match_1', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 3,
    apSpent: { p1: 4, p2: 5 },
    lineups: { p1: ['assault', 'defense'], p2: ['assassin', 'disrupter'] },
    logs: [],
};
const withAllSix = {
    gameId: 'match_2', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '紅方獲勝', roundsCount: 2,
    apSpent: { p1: 2, p2: 3 },
    lineups: { p1: ['bastion', 'specter'], p2: ['assault', 'defense'] },
    logs: [],
};
const noLineups = {
    gameId: 'match_3', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 2,
    apSpent: { p1: 2, p2: 3 },
    logs: [],
};
const oneSide = {
    gameId: 'match_4', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 2,
    apSpent: { p1: 2, p2: 3 },
    lineups: { p1: ['assault', 'defense'] },
    logs: [],
};
const illegalLineups = {
    gameId: 'match_5', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '藍方獲勝', roundsCount: 2,
    apSpent: { p1: 2, p2: 3 },
    lineups: { p1: ['assault', 'king'], p2: ['assassin', 'disrupter'] },
    logs: [],
};
const oldEntry = {
    gameId: 'match_6', mode: 'matchmaking', p1: '藍方玩家', p2: '紅方玩家',
    endReason: '紅方獲勝', roundsCount: 5,
    logs: [],
};

function detailTitleHtml() {
    const title = bodyEl.children.find((c) => c.className === 'history-detail-title');
    return title ? title.innerHTML : '';
}

(async () => {
    // 1. 有陣容的詳情顯示雙方陣容
    localHistory.length = 0;
    localHistory.push(withLineups);
    showHistoryDetails('match_1');
    let html = detailTitleHtml();
    check('詳情顯示藍方陣容', html.includes('藍方陣容：突擊兵、防禦兵'));
    check('詳情顯示紅方陣容', html.includes('紅方陣容：影曜刺客、時空干擾者'));
    check('陣容行在 AP 行之後',
        html.indexOf('藍方陣容') > html.indexOf('藍方累計消耗 AP'));
    check('詳情仍顯示雙方累計 AP',
        html.includes('藍方累計消耗 AP：</b>4') && html.includes('紅方累計消耗 AP：</b>5'));
    check('詳情不顯示 undefined', !html.includes('undefined'));
    check('陣容行沒有比較或評語字眼',
        !html.match(/較|贏|輸|克制|強|弱/));

    // 2. 全部六種兵種都顯示得出來
    localHistory.length = 0;
    localHistory.push(withAllSix);
    showHistoryDetails('match_2');
    html = detailTitleHtml();
    check('六種兵種名稱正確',
        html.includes('藍方陣容：鋼鐵堡壘、幽隱行者') &&
        html.includes('紅方陣容：突擊兵、防禦兵'));

    // 3. 複製戰報文字不變：只有總數，不含陣容
    localHistory.length = 0;
    localHistory.push(withLineups);
    showHistoryDetails('match_1');
    const btn = makeEl();
    btn.innerText = '複製戰報';
    clipboardText = null;
    const ok = await copyBattleReport(btn);
    check('有陣容時複製成功回傳 true', ok === true);
    check('複製文字不含陣容', clipboardText && !clipboardText.includes('陣容'));
    check('複製文字仍含總數',
        clipboardText.includes('藍方累計消耗 AP：4') && clipboardText.includes('紅方累計消耗 AP：5'));
    runTimers();

    // 4. 只有累計 AP、沒有陣容的舊紀錄：顯示 AP，不顯示陣容行
    localHistory.length = 0;
    localHistory.push(noLineups);
    showHistoryDetails('match_3');
    html = detailTitleHtml();
    check('沒有陣容時仍顯示累計 AP', html.includes('藍方累計消耗 AP：</b>2'));
    check('沒有陣容時不顯示藍方陣容行', !html.includes('藍方陣容'));
    check('沒有陣容時不顯示紅方陣容行', !html.includes('紅方陣容'));
    check('沒有陣容時不顯示 undefined', !html.includes('undefined'));

    // 5. 陣容只有一邊：整塊不顯示
    localHistory.length = 0;
    localHistory.push(oneSide);
    showHistoryDetails('match_4');
    html = detailTitleHtml();
    check('陣容只有一邊時不顯示陣容行',
        !html.includes('藍方陣容') && !html.includes('紅方陣容'));

    // 6. 兵種不合法：整塊不顯示
    localHistory.length = 0;
    localHistory.push(illegalLineups);
    showHistoryDetails('match_5');
    html = detailTitleHtml();
    check('兵種不合法時不顯示陣容行',
        !html.includes('藍方陣容') && !html.includes('紅方陣容'));
    check('兵種不合法時不顯示 undefined', !html.includes('undefined'));

    // 7. 舊紀錄沒有 apSpent：維持原樣
    localHistory.length = 0;
    localHistory.push(oldEntry);
    showHistoryDetails('match_6');
    html = detailTitleHtml();
    check('舊紀錄詳情不顯示 AP', !html.includes('AP'));
    check('舊紀錄詳情不顯示陣容行',
        !html.includes('藍方陣容') && !html.includes('紅方陣容'));

    // 8. 找不到的 gameId：不報錯，內容不變
    const before = detailTitleHtml();
    showHistoryDetails('match_不存在');
    check('找不到的 gameId 不報錯且內容不變', detailTitleHtml() === before);

    global.setTimeout = realSetTimeout;
    console.log(`\n${pass} 通過，${fail} 失敗`);
    process.exit(fail ? 1 : 0);
})();
