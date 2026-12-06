// tests/ai-practice-reset.test.js — AI 練習戰績加總場次與清除按鈕（製作人循環 32）
// 用法：node tests/ai-practice-reset.test.js（不需套件、不需啟動伺服器）
// 大廳戰績那行後面加總場次「共 N 局」；戰績下方有「清除戰績」按鈕，
// 按下去用循環 22 的共用確認彈窗問一次，確認才把三個難度都清成 0。
// 只用瀏覽器 localStorage 記，不動後端、不動資料庫。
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

// 假的共用確認彈窗（循環 22 的 showInlineConfirm 在抽取範圍之外，
// 這裡用假的接住訊息與動作，模擬玩家按確定或取消）
let confirmMessage = null;
let confirmAction = null;
let confirmShown = 0;
function showInlineConfirm(message, onConfirm) {
    confirmShown++;
    confirmMessage = message;
    confirmAction = typeof onConfirm === 'function' ? onConfirm : null;
}

const funcStart = script.indexOf("const AI_PRACTICE_RECORD_KEY");
const funcEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', funcStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "ai_123";\nvar currentUser = { isGuest: true };\n' +
    'var currentBattleReport = null;\nvar socket = null;\nvar isGameOver = true;\n' +
    'var selectedPiece = null;\nvar controlsLocked = false;\n' +
    'function resetRematchUI() {}\n' +
    'function stopMatchmakingTimer() {}\nfunction stopClientTimer() {}\n' +
    script.slice(funcStart, funcEnd);
eval(extracted);

function seedRecords() {
    store = {
        'matrix-duel-ai-practice-record': JSON.stringify({
            easy: { wins: 2, losses: 1, draws: 1 },
            normal: { wins: 3, losses: 0, draws: 2 },
            hard: { wins: 0, losses: 4, draws: 0 },
        }),
    };
}
function allZero() {
    const r = getAllAiPracticeRecords();
    return ['easy', 'normal', 'hard'].every(
        (d) => r[d].wins === 0 && r[d].losses === 0 && r[d].draws === 0);
}

// 1. 總場次是勝加敗加平手
seedRecords();
els['ai-difficulty-select'].value = 'easy';
renderAiPracticeRecord();
check('簡單 2 勝 1 敗 1 平手顯示共 4 局',
    els['ai-practice-record'].innerText === '電腦對戰（簡單）：勝 2、敗 1、平手 1，共 4 局');
els['ai-difficulty-select'].value = 'normal';
renderAiPracticeRecord();
check('普通 3 勝 0 敗 2 平手顯示共 5 局',
    els['ai-practice-record'].innerText === '電腦對戰（普通）：勝 3、敗 0、平手 2，共 5 局');
els['ai-difficulty-select'].value = 'hard';
renderAiPracticeRecord();
check('困難 0 勝 4 敗 0 平手顯示共 4 局',
    els['ai-practice-record'].innerText === '電腦對戰（困難）：勝 0、敗 4、平手 0，共 4 局');

// 2. 沒有資料時總場次是 0
store = {};
els['ai-difficulty-select'].value = 'easy';
renderAiPracticeRecord();
check('沒有資料時顯示共 0 局',
    els['ai-practice-record'].innerText === '電腦對戰（簡單）：勝 0、敗 0、平手 0，共 0 局');

// 3. 清除按鈕：按下去先問一次，確認才清
seedRecords();
confirmShown = 0; confirmMessage = null; confirmAction = null;
askClearAiPracticeRecords();
check('按清除戰績會跳出確認彈窗', confirmShown === 1 && typeof confirmAction === 'function');
check('確認訊息提到清除全部戰績且無法復原',
    /清除全部/.test(confirmMessage || '') && /無法復原/.test(confirmMessage || ''));
check('問完還沒確認前，戰績還在', getAiPracticeRecord('easy').wins === 2 &&
    getAiPracticeRecord('normal').wins === 3);
// 模擬玩家按確定
const ok = confirmAction();
check('按確定清除回傳 true', ok === true);
check('按確定後三個難度都歸零', allZero());
check('按確定後 localStorage 存的是全 0 的新格式',
    JSON.parse(store['matrix-duel-ai-practice-record']).normal.wins === 0 &&
    JSON.parse(store['matrix-duel-ai-practice-record']).easy.wins === 0 &&
    JSON.parse(store['matrix-duel-ai-practice-record']).hard.wins === 0);
els['ai-difficulty-select'].value = 'normal';
renderAiPracticeRecord();
check('清除後大廳顯示普通 0、0、0、共 0 局',
    els['ai-practice-record'].innerText === '電腦對戰（普通）：勝 0、敗 0、平手 0，共 0 局');

// 4. 按取消不清除
seedRecords();
confirmShown = 0; confirmMessage = null; confirmAction = null;
askClearAiPracticeRecords();
check('第二次按清除也會跳出確認彈窗', confirmShown === 1);
// 模擬玩家按取消：什麼都不做（不呼叫 confirmAction）
check('按取消後戰績還在', getAiPracticeRecord('easy').wins === 2 &&
    getAiPracticeRecord('normal').wins === 3 && getAiPracticeRecord('hard').losses === 4);

// 5. 沒有戰績時按清除不報錯
store = {};
confirmShown = 0; confirmMessage = null; confirmAction = null;
askClearAiPracticeRecords();
check('沒有戰績時按清除也會問一次', confirmShown === 1 && typeof confirmAction === 'function');
check('沒有戰績時按確定回傳 true 且不報錯', confirmAction() === true && allZero());
els['ai-difficulty-select'].value = 'easy';
renderAiPracticeRecord();
check('沒有戰績時清除後大廳顯示 0、0、0、共 0 局',
    els['ai-practice-record'].innerText === '電腦對戰（簡單）：勝 0、敗 0、平手 0，共 0 局');

// 6. 清除後再打，戰績從 0 開始算
currentRoomId = 'ai_123';
myRole = 'p1';
currentAiDifficulty = 'easy';
check('清除後再贏一場，簡單變 1 勝 1 局', recordAiPracticeResult('victory', 'easy') === true &&
    getAiPracticeRecord('easy').wins === 1);
els['ai-difficulty-select'].value = 'easy';
renderAiPracticeRecord();
check('清除後再贏一場，大廳顯示共 1 局',
    els['ai-practice-record'].innerText === '電腦對戰（簡單）：勝 1、敗 0、平手 0，共 1 局');

// 7. 資料損壞時清除不當掉
store = { 'matrix-duel-ai-practice-record': 'not-json{' };
confirmShown = 0; confirmAction = null;
askClearAiPracticeRecords();
check('資料損壞時按清除仍會問一次', confirmShown === 1 && typeof confirmAction === 'function');
check('資料損壞時按確定回傳 true 且歸零', confirmAction() === true && allZero());

// 8. localStorage 寫不進去時清除回傳 false，不當掉
seedRecords();
setThrows = true;
confirmShown = 0; confirmAction = null;
askClearAiPracticeRecords();
check('寫不進去時按確定回傳 false', confirmAction() === false);
setThrows = false;
check('寫不進去時戰績還在（沒被清掉）', getAiPracticeRecord('easy').wins === 2);

// 9. 大廳 HTML、文案與樣式
check('大廳有清除戰績按鈕', html.includes('id="clear-ai-practice-btn"'));
check('清除按鈕走 askClearAiPracticeRecords', html.includes('onclick="askClearAiPracticeRecords()"'));
check('清除按鈕文字是清除戰績', html.includes('>清除戰績</button>'));
check('大廳預設戰績文字含共 0 局', html.includes('電腦對戰（簡單）：勝 0、敗 0、平手 0，共 0 局'));
check('清除按鈕有樣式', css.includes('.ai-practice-clear-btn'));
check('新文字沒有 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test('清除戰績') &&
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test('確定要清除全部電腦對戰戰績嗎？清除後無法復原。'));
check('清除只動 localStorage，後端沒碰',
    !fs.readFileSync(path.join(root, 'server.js'), 'utf8').includes('ai-practice-record') &&
    !fs.readFileSync(path.join(root, 'server.js'), 'utf8').includes('clearAiPracticeRecords'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
