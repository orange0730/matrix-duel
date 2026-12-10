// tests/daily-streak.test.js — 每日一局連續天數（製作人循環 30）
// 用法：node tests/daily-streak.test.js（不需套件、不需啟動伺服器）
// 沿用循環 16 的每日一局邏輯，日期計算同一套；連續天數另外存一個 key。
// 每天第一次打完一局加 1，斷一天從 1 重新算，同一天打多局只算一次。
// 觀戰不算。只寫天數，不寫連勝，不宣稱獎勵。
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
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

// 假 localStorage
let store = {};
let getThrows = false;
let setThrows = false;
global.localStorage = {
    getItem: (k) => { if (getThrows) throw new Error('blocked'); return store[k] ?? null; },
    setItem: (k, v) => { if (setThrows) throw new Error('quota'); store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
};

// 假 DOM
function makeEl() {
    return { innerText: '', innerHTML: '', className: '', style: {} };
}
const els = {
    'daily-game-status': makeEl(),
    'ai-practice-record': makeEl(),
};
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
};

const blockStart = script.indexOf('const DAILY_GAME_KEY');
const blockEnd = script.indexOf('function showGameOverModal', blockStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "ai_123";\n' +
    script.slice(blockStart, blockEnd);
eval(extracted);

const d6 = new Date(2026, 11, 6);
const d7 = new Date(2026, 11, 7);
const d8 = new Date(2026, 11, 8);
const d9 = new Date(2026, 11, 9);
const d10 = new Date(2026, 11, 10);

// 1. 昨天日期計算
check('昨天是前一天', getYesterdayDateString(d7) === '2026-12-06');
check('跨年昨天正確', getYesterdayDateString(new Date(2027, 0, 1)) === '2026-12-31');
check('跨月昨天正確（2026 不是閏年）',
    getYesterdayDateString(new Date(2026, 2, 1)) === '2026-02-28');

// 2. 第一天打完是連續 1 天
store = {};
myRole = 'p1';
currentRoomId = 'ai_123';
check('沒有資料時連續 0 天', getDailyStreak(d7) === 0);
check('第一天打完連續 1 天',
    markDailyGameDone(d7) === true && getDailyStreak(d7) === 1);
renderDailyGameStatus(d7);
check('打完後大廳顯示已完成加連續 1 天',
    els['daily-game-status'].innerText === '今日對局：已完成，連續 1 天');

// 3. 連續兩天、三天
check('連續第二天打完是 2 天',
    markDailyGameDone(d8) === true && getDailyStreak(d8) === 2);
renderDailyGameStatus(d8);
check('第二天大廳顯示連續 2 天',
    els['daily-game-status'].innerText === '今日對局：已完成，連續 2 天');
check('連續第三天打完是 3 天',
    markDailyGameDone(d9) === true && getDailyStreak(d9) === 3);

// 4. 同一天打多局只算一次
check('同一天再打一次還是 3 天',
    markDailyGameDone(d9) === true && getDailyStreak(d9) === 3);
renderDailyGameStatus(d9);
check('同一天再打大廳仍顯示連續 3 天',
    els['daily-game-status'].innerText === '今日對局：已完成，連續 3 天');

// 5. 昨天打過、今天還沒打，連續天數還在
store = { 'matrix-duel-daily-streak': JSON.stringify({ lastDate: '2026-12-08', streak: 2 }) };
check('昨天打過、今天還沒打，連續天數還是 2 天',
    getDailyStreak(d9) === 2);
renderDailyGameStatus(d9);
check('今天還沒打時大廳顯示還沒打加連續 2 天',
    els['daily-game-status'].innerText === '今日對局：還沒打，連續 2 天');

// 6. 中間斷一天後從 1 重新算
store = { 'matrix-duel-daily-streak': JSON.stringify({ lastDate: '2026-12-07', streak: 3 }) };
check('斷一天後連續天數歸零', getDailyStreak(d9) === 0);
check('斷一天後打完從 1 天開始',
    markDailyGameDone(d9) === true && getDailyStreak(d9) === 1);
renderDailyGameStatus(d9);
check('斷一天後打完大廳顯示連續 1 天',
    els['daily-game-status'].innerText === '今日對局：已完成，連續 1 天');

// 7. 斷超過一天後不帶連續天數
store = { 'matrix-duel-daily-streak': JSON.stringify({ lastDate: '2026-12-06', streak: 5 }) };
check('斷兩天後連續天數歸零', getDailyStreak(d9) === 0);
renderDailyGameStatus(d9);
check('斷兩天後大廳只寫還沒打，不寫連續天數',
    els['daily-game-status'].innerText === '今日對局：還沒打');

// 8. 觀戰不算
store = { 'matrix-duel-daily-streak': JSON.stringify({ lastDate: '2026-12-08', streak: 2 }) };
myRole = 'spectator';
check('觀戰不標記，連續天數不變',
    markDailyGameDone(d9) === false && getDailyStreak(d9) === 2);
myRole = 'p1';

// 9. 舊格式資料：只有每日一局的日期 key，沒有連續天數 key
store = { 'matrix-duel-daily-game': '2026-12-08' };
check('舊格式資料今天打完從 1 天開始',
    markDailyGameDone(d9) === true && getDailyStreak(d9) === 1);

// 10. 資料損壞時不當掉
store = { 'matrix-duel-daily-streak': 'garbage{' };
check('連續天數資料是亂碼時回 0', getDailyStreak(d7) === 0);
renderDailyGameStatus(d7);
check('資料亂碼時大廳只寫還沒打',
    els['daily-game-status'].innerText === '今日對局：還沒打');
check('資料損壞後打完能正常標記且從 1 天開始',
    markDailyGameDone(d7) === true && getDailyStreak(d7) === 1);
store = { 'matrix-duel-daily-streak': JSON.stringify({ lastDate: '2026-12-07', streak: -2 }) };
check('連續天數是負數時視為沒有', getDailyStreak(d7) === 0);
store = { 'matrix-duel-daily-streak': JSON.stringify({ lastDate: '2026-12-07' }) };
check('缺 streak 欄位時視為沒有', getDailyStreak(d7) === 0);

// 11. localStorage 不能用時不當掉
store = {};
getThrows = true;
check('localStorage 讀不到時連續天數回 0', getDailyStreak(d7) === 0);
check('localStorage 讀不到時大廳只寫還沒打',
    (renderDailyGameStatus(d7), els['daily-game-status'].innerText === '今日對局：還沒打'));
getThrows = false;
setThrows = true;
check('localStorage 寫不進去時打完回傳 false 且不丟錯',
    markDailyGameDone(d7) === false);
setThrows = false;
check('localStorage 恢復後能正常標記',
    markDailyGameDone(d7) === true && getDailyStreak(d7) === 1);

// 12. 文案與後端
const block = script.slice(blockStart, blockEnd);
check('沒有寫連勝', !/連勝/.test(block));
// 連續天數那段本身不宣稱獎勵（循環 41 的任務獎勵在每日任務段落，
// 不在這裡，所以只檢查連續天數段落）。
const streakBlock = script.slice(script.indexOf('const DAILY_STREAK_KEY'), script.indexOf('const DAILY_QUESTS_KEY'));
check('連續天數那段沒有宣稱獎勵（註解不算，只檢查程式裡的顯示文字）',
    !/獎勵|獎品|領取/.test(streakBlock.replace(/\/\/.*$/gm, '')));
check('新文字沒有 emoji',
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test('今日對局：已完成，連續 3 天'));
check('後端沒有為連續天數加東西',
    !server.includes('daily-streak') && !server.includes('DAILY_STREAK_KEY'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
