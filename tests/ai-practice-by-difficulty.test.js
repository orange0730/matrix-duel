// tests/ai-practice-by-difficulty.test.js — AI 練習戰績分難度記（製作人循環 31）
// 用法：node tests/ai-practice-by-difficulty.test.js（不需套件、不需啟動伺服器）
// 簡單、普通、困難各一筆勝敗平手；大廳顯示目前選到的難度，切換選單戰績跟著換；
// 舊格式 {wins, losses, draws} 第一次讀到時算進普通那一筆，之後用新格式記。
// 只用瀏覽器 localStorage 記，不動後端、不動資料庫；只有 ai_ 房間才記。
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

// 假 DOM（難度選單的 value 可以改，模擬玩家切換難度）
function makeEl() {
    return { innerText: '', innerHTML: '', className: '', style: {} };
}
const els = {
    'ai-practice-record': makeEl(),
    'ai-difficulty-select': { value: 'easy' },
    'lobby': makeEl(),
    'game-stage': makeEl(),
    'lobby-status': makeEl(),
    'game-over-modal': makeEl(),
    'game-over-title': makeEl(),
    'game-over-body': makeEl(),
    'rematch-btn': makeEl(),
    'rematch-note': makeEl(),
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

// 1. 沒有資料時三個難度都是 0
store = {};
els['ai-difficulty-select'].value = 'easy';
check('沒有資料時簡單、普通、困難都是 0、0、0',
    JSON.stringify(getAiPracticeRecord('easy')) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }) &&
    JSON.stringify(getAiPracticeRecord('normal')) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }) &&
    JSON.stringify(getAiPracticeRecord('hard')) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }));
check('沒有資料時全部戰績三筆都是 0',
    JSON.stringify(getAllAiPracticeRecords()) === JSON.stringify({
        easy: { wins: 0, losses: 0, draws: 0 },
        normal: { wins: 0, losses: 0, draws: 0 },
        hard: { wins: 0, losses: 0, draws: 0 },
    }));

// 2. 三個難度分開記（直接傳難度）
currentRoomId = 'ai_123';
myRole = 'p1';
check('簡單勝一場只記簡單', recordAiPracticeResult('victory', 'easy') === true &&
    getAiPracticeRecord('easy').wins === 1 && getAiPracticeRecord('normal').wins === 0);
check('簡單敗一場只記簡單', recordAiPracticeResult('defeat', 'easy') === true &&
    getAiPracticeRecord('easy').losses === 1 && getAiPracticeRecord('normal').losses === 0);
check('困難平手只記困難', recordAiPracticeResult('draw', 'hard') === true &&
    getAiPracticeRecord('hard').draws === 1 && getAiPracticeRecord('easy').draws === 0);
check('普通勝一場只記普通', recordAiPracticeResult('victory', 'normal') === true &&
    getAiPracticeRecord('normal').wins === 1 && getAiPracticeRecord('easy').wins === 1);

// 3. 不傳難度時，用開局時記下的難度（currentAiDifficulty）
currentAiDifficulty = 'hard';
check('不傳難度時記到開局難度那一筆', recordAiPracticeResult('victory') === true &&
    getAiPracticeRecord('hard').wins === 1 && getAiPracticeRecord('normal').wins === 1);
currentAiDifficulty = 'normal';

// 4. 顯示跟著選單走
els['ai-difficulty-select'].value = 'easy';
renderAiPracticeRecord();
check('選單切簡單顯示簡單的戰績',
    els['ai-practice-record'].innerText === '電腦對戰（簡單）：勝 1、敗 1、平手 0，共 2 局');
els['ai-difficulty-select'].value = 'hard';
renderAiPracticeRecord();
check('選單切困難顯示困難的戰績',
    els['ai-practice-record'].innerText === '電腦對戰（困難）：勝 1、敗 0、平手 1，共 2 局');
els['ai-difficulty-select'].value = 'normal';
renderAiPracticeRecord();
check('選單切普通顯示普通的戰績',
    els['ai-practice-record'].innerText === '電腦對戰（普通）：勝 1、敗 0、平手 0，共 1 局');

// 5. 舊格式第一次讀到時算進普通
store = { 'matrix-duel-ai-practice-record': '{"wins":4,"losses":2,"draws":1}' };
check('舊格式讀成普通那一筆',
    JSON.stringify(getAiPracticeRecord('normal')) === JSON.stringify({ wins: 4, losses: 2, draws: 1 }));
check('舊格式的簡單與困難是 0',
    getAiPracticeRecord('easy').wins === 0 && getAiPracticeRecord('hard').wins === 0);
els['ai-difficulty-select'].value = 'normal';
renderAiPracticeRecord();
check('舊格式在大廳顯示為普通的戰績',
    els['ai-practice-record'].innerText === '電腦對戰（普通）：勝 4、敗 2、平手 1，共 7 局');

// 6. 舊格式搬完後，新寫入用新格式
currentAiDifficulty = 'normal';
check('舊格式搬完後再贏一場，普通變 5 勝', recordAiPracticeResult('victory') === true &&
    getAiPracticeRecord('normal').wins === 5);
const saved = JSON.parse(store['matrix-duel-ai-practice-record']);
check('寫入後是新格式（三個難度各一筆）',
    saved && typeof saved.easy === 'object' && typeof saved.normal === 'object' &&
    typeof saved.hard === 'object' && !('wins' in saved) && saved.normal.wins === 5);

// 7. 舊格式欄位不合規格時只取合法的非負整數
store = { 'matrix-duel-ai-practice-record': '{"wins":"x","losses":-3,"draws":2.7}' };
check('舊格式欄位不合規格時普通只取合法數字',
    JSON.stringify(getAiPracticeRecord('normal')) === JSON.stringify({ wins: 0, losses: 0, draws: 2 }));

// 8. 資料損壞時不當掉
store = { 'matrix-duel-ai-practice-record': 'not-json{' };
check('資料是壞 JSON 時三個難度都回 0、0、0',
    JSON.stringify(getAiPracticeRecord('easy')) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }) &&
    JSON.stringify(getAiPracticeRecord('hard')) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }));
els['ai-difficulty-select'].value = 'easy';
renderAiPracticeRecord();
check('資料損壞時大廳仍顯示簡單 0、0、0',
    els['ai-practice-record'].innerText === '電腦對戰（簡單）：勝 0、敗 0、平手 0，共 0 局');
check('資料損壞後再贏一場能正常記', recordAiPracticeResult('victory', 'easy') === true &&
    getAiPracticeRecord('easy').wins === 1);

// 9. 觀戰者、匹配局、好友房、錯誤結果不記
store = {};
currentRoomId = 'ai_123';
myRole = 'spectator';
check('觀戰 AI 局不記', recordAiPracticeResult('victory', 'easy') === false &&
    getAiPracticeRecord('easy').wins === 0);
myRole = 'p1';
currentRoomId = 'match_abc';
check('匹配局不記', recordAiPracticeResult('victory', 'easy') === false &&
    getAiPracticeRecord('easy').wins === 0);
currentRoomId = 'private_456';
check('好友房不記', recordAiPracticeResult('victory', 'easy') === false &&
    getAiPracticeRecord('easy').wins === 0);
currentRoomId = 'ai_123';
check('結果不是勝敗平手不記', recordAiPracticeResult('weird', 'easy') === false &&
    getAiPracticeRecord('easy').wins === 0);

// 10. localStorage 不能用時不當掉
store = {};
getThrows = true;
check('localStorage 讀不到時回 0、0、0',
    JSON.stringify(getAiPracticeRecord('hard')) === JSON.stringify({ wins: 0, losses: 0, draws: 0 }));
getThrows = false;
setThrows = true;
check('localStorage 寫不進去時回傳 false 且不丟錯',
    recordAiPracticeResult('victory', 'hard') === false);
setThrows = false;
check('localStorage 恢復後能正常記', recordAiPracticeResult('victory', 'hard') === true &&
    getAiPracticeRecord('hard').wins === 1);

// 11. 大廳 HTML 與文案
check('難度選單切換時會重畫戰績', html.includes('onchange="renderAiPracticeRecord()"'));
check('大廳預設顯示簡單的戰績', html.includes('電腦對戰（簡單）：勝 0、敗 0、平手 0'));
check('大廳沒有宣稱是帳號戰績', !/帳號戰績|帳號紀錄|永久保存/.test(html));
check('新文字沒有 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test('電腦對戰（簡單）：勝 0、敗 0、平手 0'));

// 12. 開局時有記下難度，結算記錄才分得開
const aiStartIdx = script.indexOf('function startAIGame()');
check('startAIGame 有把難度記下來',
    script.indexOf('currentAiDifficulty = difficulty;', aiStartIdx) !== -1 &&
    script.indexOf('currentAiDifficulty = difficulty;', aiStartIdx) <
    script.indexOf("socket.emit('joinAIRoom'", aiStartIdx));
check('後端沒有為戰績加東西（server.js 不含練習戰績）',
    !fs.readFileSync(path.join(root, 'server.js'), 'utf8').includes('ai-practice-record') &&
    !fs.readFileSync(path.join(root, 'server.js'), 'utf8').includes('AI_PRACTICE_RECORD_KEY'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
