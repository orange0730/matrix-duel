// tests/share-battle-report.test.js — 結算畫面複製戰報按鈕（製作人循環 9）
// 用法：node tests/share-battle-report.test.js（不需套件、不需啟動伺服器）
// 複製文字只寫可算出的事實：總回合數、雙方累計消耗 AP、遊戲網址。
// 不寫勝負歸因、不寫評語；戰報缺失時不顯示按鈕；複製失敗要顯示失敗。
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
    return { innerText: '', innerHTML: '', className: '', style: {} };
}
const els = {
    'game-over-modal': makeEl(),
    'game-over-title': makeEl(),
    'game-over-body': makeEl(),
    'rematch-btn': makeEl(),
    'rematch-note': makeEl(),
};
let execCommandResult = true;
let lastTextarea = null;
global.document = {
    getElementById: (id) => els[id] || null,
    createElement: () => {
        lastTextarea = { value: '', select() {} };
        return lastTextarea;
    },
    body: { appendChild() {}, removeChild() {} },
    execCommand: () => execCommandResult,
};
let clipboardText = null;
let clipboardShouldFail = false;
// Node 內建 navigator 沒有 clipboard，用 defineProperty 蓋掉它
Object.defineProperty(globalThis, 'navigator', {
    value: {
        clipboard: {
            writeText: (t) => {
                if (clipboardShouldFail) return Promise.reject(new Error('denied'));
                clipboardText = t;
                return Promise.resolve();
            },
        },
    },
    configurable: true,
});

// 攔截 setTimeout：只記下回呼，不立刻執行，測試再手動觸發
let timers = [];
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn) => { timers.push(fn); return 0; };
function runTimers() { const t = timers; timers = []; t.forEach((fn) => fn()); }

const funcStart = script.indexOf('let currentBattleReport = null;');
const funcEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', funcStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "match_abc";\nvar currentUser = { isGuest: true };\n' +
    'function resetRematchUI() {}\n' + script.slice(funcStart, funcEnd);
eval(extracted);

const report = { rounds: 7, apSpent: { p1: 12, p2: 9 } };
const expected = [
    '陣列對決戰報',
    '總回合數：7 回合',
    '藍方累計消耗 AP：12',
    '紅方累計消耗 AP：9',
    'https://matrix.wudodo.me',
].join('\n');

// 1. 複製文字內容
const text = formatBattleReportText(report);
check('複製文字內容完全正確', text === expected);
check('複製文字沒有勝負歸因字眼',
    !/勝利|獲勝|戰勝|打得好|贏|輸|較多|較少|厲害|精彩/.test(text));
check('複製文字含遊戲網址', text.includes('https://matrix.wudodo.me'));
check('戰報缺失時文字為 null', formatBattleReportText(null) === null);
check('戰報欄位不完整時文字為 null',
    formatBattleReportText({ rounds: 7 }) === null &&
    formatBattleReportText({ rounds: 7, apSpent: { p1: 12 } }) === null);

// 2. 按鈕只在戰報存在時出現
showGameOverModal('p1', '測試結束', 'log', 5, -3, report);
check('戰報存在時顯示複製按鈕',
    els['game-over-body'].innerHTML.includes('share-battle-report-btn') &&
    els['game-over-body'].innerHTML.includes('複製戰報') &&
    els['game-over-body'].innerHTML.includes('onclick="copyBattleReport(this)"'));
showGameOverModal('p2', '測試結束', 'log', 0, 0, null);
check('戰報為 null 時不顯示複製按鈕',
    !els['game-over-body'].innerHTML.includes('share-battle-report-btn'));
showGameOverModal('draw', '測試結束', 'log', 0, 0, undefined);
check('戰報為 undefined 時不顯示複製按鈕',
    !els['game-over-body'].innerHTML.includes('share-battle-report-btn'));

(async () => {
    // 3. 複製成功
    showGameOverModal('p1', '測試結束', 'log', 5, -3, report);
    const btn = makeEl();
    btn.innerText = '複製戰報';
    clipboardText = null;
    clipboardShouldFail = false;
    const ok = await copyBattleReport(btn);
    check('複製成功回傳 true', ok === true);
    check('複製成功寫入的文字正確', clipboardText === expected);
    check('複製成功按鈕顯示已複製', btn.innerText === '已複製');
    runTimers();
    check('兩秒後按鈕恢復複製戰報', btn.innerText === '複製戰報');

    // 4. 複製失敗（剪貼簿拒絕）
    const btn2 = makeEl();
    btn2.innerText = '複製戰報';
    clipboardShouldFail = true;
    const ok2 = await copyBattleReport(btn2);
    check('複製失敗回傳 false', ok2 === false);
    check('複製失敗按鈕顯示複製失敗，不假裝成功', btn2.innerText === '複製失敗');
    runTimers();
    check('複製失敗兩秒後按鈕恢復', btn2.innerText === '複製戰報');

    // 5. 沒有剪貼簿 API 時走備用路徑
    const btn3 = makeEl();
    btn3.innerText = '複製戰報';
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    execCommandResult = true;
    lastTextarea = null;
    const ok3 = await copyBattleReport(btn3);
    check('備用路徑複製成功回傳 true', ok3 === true);
    check('備用路徑寫入的文字正確', lastTextarea && lastTextarea.value === expected);
    check('備用路徑按鈕顯示已複製', btn3.innerText === '已複製');

    // 6. 備用路徑也失敗
    const btn4 = makeEl();
    btn4.innerText = '複製戰報';
    execCommandResult = false;
    const ok4 = await copyBattleReport(btn4);
    check('備用路徑失敗回傳 false', ok4 === false);
    check('備用路徑失敗按鈕顯示複製失敗', btn4.innerText === '複製失敗');

    // 7. 沒有戰報就按複製（防禦）
    currentBattleReport = null;
    const btn5 = makeEl();
    btn5.innerText = '複製戰報';
    const ok5 = await copyBattleReport(btn5);
    check('沒有戰報時複製回傳 false', ok5 === false);
    check('沒有戰報時按鈕顯示複製失敗', btn5.innerText === '複製失敗');

    global.setTimeout = realSetTimeout;
    console.log(`\n${pass} 通過，${fail} 失敗`);
    process.exit(fail ? 1 : 0);
})();
