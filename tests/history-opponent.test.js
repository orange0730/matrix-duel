// tests/history-opponent.test.js — 歷史列表顯示對手名稱（製作人循環 35）
// 用法：node tests/history-opponent.test.js（不需套件、不需啟動伺服器）
// 歷史列表每筆前面加對手名稱，對手是 p1、p2 裡面不是我的那一邊；
// 名字判斷沿用循環 33、34 的 getWeeklyPlayerName（登入看 username，
// 訪客看 socket id 前 6 碼）。AI 局的對手寫「電腦 AI」。
// 名字缺失或判斷不出來時不顯示對手，不顯示 undefined。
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

// 抽出 formatHistoryOpponent 單獨測試
const funcStart = script.indexOf('function formatHistoryOpponent');
const funcEnd = script.indexOf('// 歷史列表的 AP 摘要', funcStart);
eval(script.slice(funcStart, funcEnd));

// 模擬歷史列表那行摘要的寫法（對手在前面）
function historySummary(entry, myName) {
    return `${formatHistoryOpponent(entry, myName)}${entry.endReason} (${entry.roundsCount} 回合)`;
}

// 1. 我是藍方時顯示紅方名字
const asP1 = { p1: '小明', p2: '阿華', endReason: '藍方獲勝', roundsCount: 7 };
check('我是藍方時顯示紅方名字',
    formatHistoryOpponent(asP1, '小明') === '對手：阿華，');
check('我是藍方時摘要前面有對手',
    historySummary(asP1, '小明') === '對手：阿華，藍方獲勝 (7 回合)');

// 2. 我是紅方時顯示藍方名字
const asP2 = { p1: '小明', p2: '阿華', endReason: '紅方獲勝', roundsCount: 5 };
check('我是紅方時顯示藍方名字',
    formatHistoryOpponent(asP2, '阿華') === '對手：小明，');
check('我是紅方時摘要前面有對手',
    historySummary(asP2, '阿華') === '對手：小明，紅方獲勝 (5 回合)');

// 3. 訪客名字是 socket id 前 6 碼
const guest = { p1: '訪客-abc123', p2: '訪客-def456', endReason: '藍方獲勝', roundsCount: 3 };
check('訪客我是藍方時顯示紅方訪客名字',
    formatHistoryOpponent(guest, '訪客-abc123') === '對手：訪客-def456，');
check('訪客我是紅方時顯示藍方訪客名字',
    formatHistoryOpponent(guest, '訪客-def456') === '對手：訪客-abc123，');

// 4. AI 局的對手寫「電腦 AI」
const aiGame = { p1: '小明', p2: '電腦 AI (單人練習)', endReason: '藍方獲勝', roundsCount: 4 };
check('AI 局顯示電腦 AI',
    formatHistoryOpponent(aiGame, '小明') === '對手：電腦 AI，');
check('AI 局摘要不寫完整後綴',
    !historySummary(aiGame, '小明').includes('單人練習'));

// 5. 名字缺失或判斷不出來時不顯示對手
check('entry 為 null 時不顯示', formatHistoryOpponent(null, '小明') === '');
check('沒有 p1 時不顯示', formatHistoryOpponent({ p2: '阿華' }, '小明') === '');
check('沒有 p2 時不顯示', formatHistoryOpponent({ p1: '小明' }, '小明') === '');
check('p1 不是字串時不顯示', formatHistoryOpponent({ p1: 123, p2: '阿華' }, '小明') === '');
check('對手是未知時不顯示', formatHistoryOpponent({ p1: '小明', p2: '未知' }, '小明') === '');
check('對手是空字串時不顯示', formatHistoryOpponent({ p1: '小明', p2: '' }, '小明') === '');
check('我的名字缺失時不顯示', formatHistoryOpponent(asP1, null) === '');
check('我的名字是空字串時不顯示', formatHistoryOpponent(asP1, '') === '');

// 6. 觀戰者看歷史：p1、p2 都不是我，不顯示對手也不報錯
check('觀戰者 p1、p2 都不是我時不顯示',
    formatHistoryOpponent(asP1, '路人') === '');
check('觀戰者摘要維持原樣',
    historySummary(asP1, '路人') === '藍方獲勝 (7 回合)');
check('觀戰者摘要不含 undefined',
    !historySummary(asP1, '路人').includes('undefined'));

// 7. 沒有對手時摘要維持原樣，不含 undefined
check('沒有對手時摘要維持原樣',
    historySummary(asP1, null) === '藍方獲勝 (7 回合)');
check('沒有對手時摘要不含 undefined',
    !historySummary(asP1, null).includes('undefined'));

// 8. 列表渲染真的接上這個函式
check('歷史列表摘要有呼叫 formatHistoryOpponent',
    script.includes('${formatHistoryOpponent(entry, getWeeklyPlayerName())}${entry.endReason}'));
check('名字判斷用的是 getWeeklyPlayerName',
    script.includes('function getWeeklyPlayerName'));

// 9. 後端沒動
check('後端 saveGameHistory 沒有為對手多存欄位',
    !fs.readFileSync(path.join(root, 'server.js'), 'utf8').includes('formatHistoryOpponent'));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail === 0 ? 0 : 1);
