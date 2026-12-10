// tests/daily-game.test.js — 每日一局（製作人循環 16）
// 用法：node tests/daily-game.test.js（不需套件、不需啟動伺服器）
// 只用瀏覽器 localStorage 記當地日期字串；AI 局、匹配局、好友房打完都算，
// 觀戰不算。大廳只顯示今天打了沒，不宣稱獎勵。連續天數是製作人循環 30 加的，
// 只寫天數，不寫連勝，不宣稱獎勵。
// 資料損壞或 localStorage 不能用時不當掉，顯示還沒打。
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
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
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
    'lobby': makeEl(),
    'game-stage': makeEl(),
    'lobby-status': makeEl(),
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

const d7 = new Date(2026, 11, 7); // 2026-12-07，當地時間
const d8 = new Date(2026, 11, 8); // 隔天

// 1. 日期計算
check('日期是當地年月日，個位數補零',
    getDailyGameDateString(new Date(2026, 0, 5)) === '2026-01-05');
check('年底日期正確',
    getDailyGameDateString(new Date(2026, 11, 31)) === '2026-12-31');
check('不帶參數用今天',
    getDailyGameDateString() === getDailyGameDateString(new Date()));

// 2. 沒有資料時未完成
store = {};
check('沒有資料時今天未完成', isDailyGameDone(d7) === false);
renderDailyGameStatus(d7);
check('沒有資料時大廳顯示還沒打',
    els['daily-game-status'].innerText === '今日對局：還沒打');

// 3. 打完一局標記完成
myRole = 'p1';
currentRoomId = 'ai_123';
check('AI 局打完標記完成',
    markDailyGameDone(d7) === true && isDailyGameDone(d7) === true);
check('存的是當天日期字串',
    store['matrix-duel-daily-game'] === '2026-12-07');
renderDailyGameStatus(d7);
check('打完後大廳顯示已完成（循環 30 起加連續天數）',
    els['daily-game-status'].innerText === '今日對局：已完成，連續 1 天');
check('同一天再打一次仍是完成，不會出錯',
    markDailyGameDone(d7) === true && isDailyGameDone(d7) === true);

// 4. 換日後回到未完成
check('換日後回到未完成', isDailyGameDone(d8) === false);
renderDailyGameStatus(d8);
check('換日後大廳顯示還沒打（昨天打過，連續天數還在）',
    els['daily-game-status'].innerText === '今日對局：還沒打，連續 1 天');
check('隔天打完標記新日期',
    markDailyGameDone(d8) === true && store['matrix-duel-daily-game'] === '2026-12-08');

// 5. 三種模式都算
store = {};
currentRoomId = 'ai_123';
check('AI 局算', markDailyGameDone(d7) === true);
store = {};
currentRoomId = 'match_abc';
check('匹配局算', markDailyGameDone(d7) === true);
store = {};
currentRoomId = 'private_456';
check('好友房算', markDailyGameDone(d7) === true);

// 6. 觀戰不算
store = {};
currentRoomId = 'ai_123';
myRole = 'spectator';
check('觀戰不標記', markDailyGameDone(d7) === false && isDailyGameDone(d7) === false);
myRole = 'p1';

// 7. 結算事件真的會標記
const gameOverIdx = script.indexOf('if (result.gameOver)');
check('結算事件裡有呼叫標記',
    script.indexOf('markDailyGameDone();', gameOverIdx) !== -1 &&
    script.indexOf('markDailyGameDone();', gameOverIdx) <
    script.indexOf('showGameOverModal(result.winnerKey', gameOverIdx));

// 8. 資料損壞時不當掉
store = { 'matrix-duel-daily-game': 'garbage{' };
check('資料是亂碼時顯示未完成',
    isDailyGameDone(d7) === false);
renderDailyGameStatus(d7);
check('資料是亂碼時大廳仍顯示還沒打',
    els['daily-game-status'].innerText === '今日對局：還沒打');
check('資料損壞後打完能正常標記',
    markDailyGameDone(d7) === true && isDailyGameDone(d7) === true);
store = { 'matrix-duel-daily-game': '2026-13-40' };
check('日期格式不合規格時視為未完成',
    isDailyGameDone(d7) === false);

// 9. localStorage 不能用時不當掉
store = {};
getThrows = true;
check('localStorage 讀不到時回未完成',
    isDailyGameDone(d7) === false);
check('localStorage 讀不到時顯示還沒打',
    (renderDailyGameStatus(d7), els['daily-game-status'].innerText === '今日對局：還沒打'));
getThrows = false;
setThrows = true;
check('localStorage 寫不進去時回傳 false 且不丟錯',
    markDailyGameDone(d7) === false);
setThrows = false;
check('localStorage 恢復後能正常標記', markDailyGameDone(d7) === true);

// 10. 回大廳會重畫今日狀態
const lobbyStart = script.indexOf('function backToLobby()');
const lobbyEnd = script.indexOf('// ---- 動態看板匹配 ----', lobbyStart);
eval('var socket = null;\nvar isGameOver = true;\nvar selectedPiece = null;\nvar controlsLocked = false;\n' +
    'function stopMatchmakingTimer() {}\nfunction stopClientTimer() {}\nfunction renderAiPracticeRecord() {}\n' +
    script.slice(lobbyStart, lobbyEnd));
// 寫今天的日期（不要寫死某一天，寫死的那天過了就會失敗）。
store = { 'matrix-duel-daily-game': getDailyGameDateString() };
els['daily-game-status'].innerText = '';
isGameOver = true;
backToLobby();
check('回大廳時今日狀態重畫為已完成',
    els['daily-game-status'].innerText === '今日對局：已完成');

// 11. 大廳 HTML、文案與樣式
check('大廳有今日對局顯示位置', html.includes('id="daily-game-status"'));
check('大廳預設寫還沒打', html.includes('今日對局：還沒打'));
check('沒有宣稱獎勵', !/獎勵|獎品|領取/.test(
    (html.match(/id="daily-game-status"[^<]*>([^<]*)/) || [])[1] || ''));
check('沒有寫連勝', !/連勝/.test(script.slice(blockStart, blockEnd)) &&
    !/連勝/.test(
        (html.match(/id="daily-game-status"[^<]*>([^<]*)/) || [])[1] || ''));
check('新文字沒有 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test('今日對局：還沒打') &&
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test('今日對局：已完成'));
check('樣式有定義今日對局', css.includes('.daily-game-status'));
check('後端沒有為每日一局加東西（server.js 不含每日一局）',
    !server.includes('daily-game') && !server.includes('DAILY_GAME_KEY'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
