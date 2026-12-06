// tests/ai-practice-record.test.js — AI 練習戰績（製作人循環 12）
// 用法：node tests/ai-practice-record.test.js（不需套件、不需啟動伺服器）
// 只用瀏覽器 localStorage 記，不動後端、不動資料庫；只有 ai_ 房間才記，
// 匹配局與好友房不記；勝、敗、平手分開記；資料損壞或 localStorage
// 不能用時不當掉，顯示 0。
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
    'game-over-modal': makeEl(),
    'game-over-title': makeEl(),
    'game-over-body': makeEl(),
    'rematch-btn': makeEl(),
    'rematch-note': makeEl(),
    'ai-practice-record': makeEl(),
    'lobby': makeEl(),
    'game-stage': makeEl(),
    'lobby-status': makeEl(),
};
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
};

const funcStart = script.indexOf("const AI_PRACTICE_RECORD_KEY");
const funcEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', funcStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "ai_123";\nvar currentUser = { isGuest: true };\n' +
    'var currentBattleReport = null;\nvar socket = null;\nvar isGameOver = true;\n' +
    'var selectedPiece = null;\nvar controlsLocked = false;\n' +
    'function resetRematchUI() {}\n' +
    'function stopMatchmakingTimer() {}\nfunction stopClientTimer() {}\n' +
    script.slice(funcStart, funcEnd);
eval(extracted);

// 另外取出 backToLobby，驗證回大廳時會重畫戰績
const lobbyStart = script.indexOf('function backToLobby()');
const lobbyEnd = script.indexOf('// ---- 動態看板匹配 ----', lobbyStart);
eval(script.slice(lobbyStart, lobbyEnd));

// 1. 沒有資料時顯示 0
store = {};
check('沒有資料時戰績是 0、0、0',
    JSON.stringify(getAiPracticeRecord()) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }));
renderAiPracticeRecord();
check('沒有資料時大廳顯示勝 0、敗 0、平手 0',
    els['ai-practice-record'].innerText === '電腦對戰（普通）：勝 0、敗 0、平手 0，共 0 局');

// 2. AI 局勝敗平手各記一筆（結算事件裡呼叫 recordAiPracticeResult）
currentRoomId = 'ai_123';
myRole = 'p1';
check('AI 局勝一場記 wins 1', recordAiPracticeResult('victory') === true && getAiPracticeRecord().wins === 1);
check('AI 局敗一場記 losses 1', recordAiPracticeResult('defeat') === true && getAiPracticeRecord().losses === 1);
check('AI 局平手記 draws 1', recordAiPracticeResult('draw') === true && getAiPracticeRecord().draws === 1);
renderAiPracticeRecord();
check('三場後大廳顯示勝 1、敗 1、平手 1',
    els['ai-practice-record'].innerText === '電腦對戰（普通）：勝 1、敗 1、平手 1，共 3 局');

// 3. 匹配局與好友房不記
currentRoomId = 'match_abc';
check('匹配局勝不記進練習戰績', recordAiPracticeResult('victory') === false && getAiPracticeRecord().wins === 1);
currentRoomId = 'private_456';
check('好友房勝不記進練習戰績', recordAiPracticeResult('victory') === false && getAiPracticeRecord().wins === 1);

// 4. 觀戰者不記
currentRoomId = 'ai_123';
myRole = 'spectator';
check('觀戰 AI 局不記進練習戰績', recordAiPracticeResult('victory') === false && getAiPracticeRecord().wins === 1);
myRole = 'p1';

// 4b. 結算事件（roundResolved gameOver）真的會呼叫記錄
const gameOverIdx = script.indexOf('if (result.gameOver)');
check('結算事件裡有呼叫記錄',
    script.indexOf('recordAiPracticeResult(aiOutcome)', gameOverIdx) !== -1 &&
    script.indexOf('recordAiPracticeResult(aiOutcome)', gameOverIdx) <
    script.indexOf('showGameOverModal(result.winnerKey', gameOverIdx));

// 5. 資料損壞時不當掉
store = { 'matrix-duel-ai-practice-record': 'not-json{' };
check('資料是壞 JSON 時讀回 0、0、0',
    JSON.stringify(getAiPracticeRecord()) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }));
renderAiPracticeRecord();
check('資料損壞時大廳仍顯示 0、0、0',
    els['ai-practice-record'].innerText === '電腦對戰（普通）：勝 0、敗 0、平手 0，共 0 局');
recordAiPracticeResult('victory');
check('資料損壞後再贏一場能正常記', getAiPracticeRecord().wins === 1);
store = { 'matrix-duel-ai-practice-record': '{"wins":"x","losses":-3,"draws":2.7}' };
check('欄位不合規格時只取合法的非負整數',
    JSON.stringify(getAiPracticeRecord()) === JSON.stringify({ wins: 0, losses: 0, draws: 2 }));

// 6. localStorage 不能用時不當掉
store = {};
getThrows = true;
check('localStorage 讀不到時回 0、0、0',
    JSON.stringify(getAiPracticeRecord()) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }));
getThrows = false;
setThrows = true;
check('localStorage 寫不進去時回傳 false 且不丟錯',
    recordAiPracticeResult('victory') === false);
setThrows = false;
check('localStorage 恢復後能正常記', recordAiPracticeResult('victory') === true &&
    getAiPracticeRecord().wins === 1);

// 7. 回大廳會重畫戰績
store = { 'matrix-duel-ai-practice-record': '{"wins":4,"losses":2,"draws":1}' };
els['ai-practice-record'].innerText = '';
isGameOver = true;
backToLobby();
check('回大廳時戰績重畫為最新數字',
    els['ai-practice-record'].innerText === '電腦對戰（普通）：勝 4、敗 2、平手 1，共 7 局');

// 8. 大廳 HTML 與文案
check('大廳有練習戰績顯示位置', html.includes('id="ai-practice-record"'));
check('大廳有寫只存在這台瀏覽器', html.includes('只存在這台瀏覽器'));
check('大廳沒有宣稱是帳號戰績', !/帳號戰績|帳號紀錄|永久保存/.test(html));
check('新文字沒有 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(
    (html.match(/ai-practice-record[^<]*<[^>]*>([^<]*)/) || [])[1] || '') &&
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test('只存在這台瀏覽器，清除瀏覽器資料就會歸零。'));
check('樣式有定義練習戰績', css.includes('.ai-practice-record'));
check('結算只在 ai_ 房間記', script.includes("startsWith('ai_')"));
check('後端沒有為戰績加東西（server.js 不含練習戰績）',
    !fs.readFileSync(path.join(root, 'server.js'), 'utf8').includes('ai-practice-record') &&
    !fs.readFileSync(path.join(root, 'server.js'), 'utf8').includes('AI_PRACTICE_RECORD_KEY'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
