// tests/history-battle-report.test.js — 歷史列表顯示戰報數據（製作人循環 10）
// 用法：node tests/history-battle-report.test.js（不需套件、不需啟動伺服器）
// 歷史列表每筆除了回合數，再顯示雙方累計消耗 AP；
// 舊紀錄沒有 apSpent 欄位時不顯示 AP，不顯示 0 或 undefined。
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

// 抽出 formatHistoryApSpent 單獨測試
const funcStart = script.indexOf('function formatHistoryApSpent');
const funcEnd = script.indexOf('// 戰報複製文字', funcStart);
eval(script.slice(funcStart, funcEnd));

// 模擬歷史列表那行摘要的寫法
function historySummary(entry) {
    return `${entry.endReason} (${entry.roundsCount} 回合${formatHistoryApSpent(entry)})`;
}

// 1. 有完整 apSpent 的紀錄顯示雙方 AP
const withAp = {
    endReason: '藍方獲勝', roundsCount: 7,
    apSpent: { p1: 12, p2: 9 },
};
check('有 apSpent 時顯示雙方 AP',
    formatHistoryApSpent(withAp) === '，藍方 12 AP、紅方 9 AP');
check('有 apSpent 時摘要含回合數與 AP',
    historySummary(withAp) === '藍方獲勝 (7 回合，藍方 12 AP、紅方 9 AP)');
check('雙方 AP 都是 0 也是真實紀錄，照實顯示',
    formatHistoryApSpent({ apSpent: { p1: 0, p2: 0 } }) === '，藍方 0 AP、紅方 0 AP');

// 2. 舊紀錄沒有 apSpent 欄位：不顯示 AP
const oldEntry = { endReason: '紅方獲勝', roundsCount: 5 };
check('沒有 apSpent 欄位時回傳空字串', formatHistoryApSpent(oldEntry) === '');
check('舊紀錄摘要不含 AP', !historySummary(oldEntry).includes('AP'));
check('舊紀錄摘要不含 undefined', !historySummary(oldEntry).includes('undefined'));
check('舊紀錄摘要保持原本內容',
    historySummary(oldEntry) === '紅方獲勝 (5 回合)');

// 3. apSpent 不完整或不是數字：不顯示
check('apSpent 只有 p1 時不顯示',
    formatHistoryApSpent({ apSpent: { p1: 12 } }) === '');
check('apSpent 只有 p2 時不顯示',
    formatHistoryApSpent({ apSpent: { p2: 9 } }) === '');
check('apSpent 是字串時不顯示',
    formatHistoryApSpent({ apSpent: { p1: '12', p2: 9 } }) === '');
check('entry 為 null 時不顯示', formatHistoryApSpent(null) === '');

// 4. 列表渲染真的接上這個函式（循環 25 起，摘要後面還接了 formatHistoryDuration）
check('歷史列表摘要有呼叫 formatHistoryApSpent',
    script.includes('(${entry.roundsCount} 回合${formatHistoryApSpent(entry)}${formatHistoryDuration(entry)})'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
