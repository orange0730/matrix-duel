// tests/coins.test.js — 金幣系統第一階段（製作人循環 37）
// 用法：node tests/coins.test.js（不需套件、不需啟動伺服器）
// 對局結束發金幣，只用瀏覽器 localStorage 記，不動後端。
// 這次只做賺金幣與餘額顯示，不做商店、不賣東西、不改兵種解鎖。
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
    'coins-balance': makeEl(),
};
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
};

const blockStart = script.indexOf('const DAILY_GAME_KEY');
const blockEnd = script.indexOf('function showGameOverModal', blockStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "match_1";\n' +
    script.slice(blockStart, blockEnd);
eval(extracted);

const d7 = new Date(2026, 11, 7);
const d8 = new Date(2026, 11, 8);

function resetRoom() {
    lastCoinAwardRoomId = null;
}
function balance() {
    return getCoinBalance(d7);
}

// 1. 首次載入餘額 0，大廳顯示「金幣：0」
store = {};
resetRoom();
check('首次載入餘額 0', balance() === 0);
els['coins-balance'].innerText = '';
renderCoins(d7);
check('首次載入大廳顯示金幣：0', els['coins-balance'].innerText === '金幣：0');

// 2. 真人局：勝 30、敗 10、平手 15
store = {};
resetRoom();
currentRoomId = 'match_1';
check('真人局勝發 30', awardCoinsOnGameOver('p1', d7) === 30 && balance() === 30);
currentRoomId = 'match_2';
check('真人局敗發 10', awardCoinsOnGameOver('p2', d7) === 10 && balance() === 40);
currentRoomId = 'match_3';
check('真人局平手發 15', awardCoinsOnGameOver('draw', d7) === 15 && balance() === 55);
els['coins-balance'].innerText = '';
renderCoins(d7);
check('三局後大廳顯示金幣：55', els['coins-balance'].innerText === '金幣：55');

// 3. AI 局：勝 10、敗 3、平手 5
store = {};
resetRoom();
currentRoomId = 'ai_1';
check('AI 局勝發 10', awardCoinsOnGameOver('p1', d7) === 10 && balance() === 10);
currentRoomId = 'ai_2';
check('AI 局敗發 3', awardCoinsOnGameOver('p2', d7) === 3 && balance() === 13);
currentRoomId = 'ai_3';
check('AI 局平手發 5', awardCoinsOnGameOver('draw', d7) === 5 && balance() === 18);

// 4. AI 每天最多拿 50
store = {};
resetRoom();
currentRoomId = 'ai_1';
check('AI 局連贏 4 局拿 40', (() => {
    let ok = true;
    for (let i = 1; i <= 4; i++) {
        currentRoomId = 'ai_' + i;
        ok = ok && awardCoinsOnGameOver('p1', d7) === 10;
    }
    return ok && balance() === 40;
})());
currentRoomId = 'ai_5';
check('AI 局第 5 勝剛好拿滿 50', awardCoinsOnGameOver('p1', d7) === 10 && balance() === 50);
currentRoomId = 'ai_6';
check('AI 局拿滿後再贏發 0', awardCoinsOnGameOver('p1', d7) === 0 && balance() === 50);
store = { 'matrix-duel-coins': JSON.stringify({ balance: 45, date: '2026-12-07', aiEarnedToday: 45 }) };
resetRoom();
currentRoomId = 'ai_9';
check('AI 今天已拿 45，贏一局只補 5 到 50',
    awardCoinsOnGameOver('p1', d7) === 5 && balance() === 50);
check('補滿後 AI 計數是 50',
    JSON.parse(store['matrix-duel-coins']).aiEarnedToday === 50);

// 5. 觀戰不發
store = {};
resetRoom();
myRole = 'spectator';
currentRoomId = 'match_1';
check('觀戰結算回傳 false', awardCoinsOnGameOver('p1', d7) === false);
check('觀戰後餘額還是 0', balance() === 0);
myRole = 'p1';

// 6. 投降算敗（winnerKey 是對方）
store = {};
resetRoom();
currentRoomId = 'match_1';
check('真人局投降算敗發 10', awardCoinsOnGameOver('p2', d7) === 10 && balance() === 10);
store = {};
resetRoom();
currentRoomId = 'ai_1';
check('AI 局投降算敗發 3', awardCoinsOnGameOver('p2', d7) === 3 && balance() === 3);

// 7. 我是紅方時贏了也算
store = {};
resetRoom();
myRole = 'p2';
currentRoomId = 'match_1';
check('我是紅方，winnerKey 是 p2 也算贏發 30',
    awardCoinsOnGameOver('p2', d7) === 30 && balance() === 30);
myRole = 'p1';

// 8. 資料損壞時不當掉
store = { 'matrix-duel-coins': 'garbage{' };
resetRoom();
check('金幣資料是亂碼時餘額 0', balance() === 0);
currentRoomId = 'match_1';
check('資料損壞後打完能正常發金幣',
    awardCoinsOnGameOver('p1', d7) === 30 && balance() === 30);
store = { 'matrix-duel-coins': JSON.stringify({ balance: 'many', date: '2026-12-07' }) };
check('餘額型別不對時當 0', balance() === 0);
store = { 'matrix-duel-coins': JSON.stringify({ date: '2026-12-07', aiEarnedToday: 10 }) };
check('缺餘額欄位時當 0，但 AI 計數保留',
    balance() === 0 && loadCoins(d7).aiEarnedToday === 10);
store = { 'matrix-duel-coins': JSON.stringify({ balance: 20, date: '2026-12-07' }) };
check('缺 AI 計數欄位時當 0，餘額保留',
    balance() === 20 && loadCoins(d7).aiEarnedToday === 0);

// 9. 跨日後 AI 計數歸零、餘額保留
store = { 'matrix-duel-coins': JSON.stringify({ balance: 80, date: '2026-12-07', aiEarnedToday: 50 }) };
resetRoom();
check('跨日後 load 餘額保留 80、AI 計數歸零',
    (() => { const c = loadCoins(d8); return c.balance === 80 && c.aiEarnedToday === 0 && c.date === '2026-12-08'; })());
currentRoomId = 'ai_1';
check('跨日後 AI 局可以再拿金幣',
    awardCoinsForGame('win', true, d8) === 10 && getCoinBalance(d8) === 90);
store = { 'matrix-duel-coins': JSON.stringify({ balance: 80, date: '2026-12-07', aiEarnedToday: 50 }) };
resetRoom();
currentRoomId = 'match_1';
check('跨日後真人局照常發，不受 AI 上限影響',
    awardCoinsForGame('win', false, d8) === 30 && getCoinBalance(d8) === 110);

// 10. 同一局重複結算不重複發，不同局正常發
store = {};
resetRoom();
currentRoomId = 'match_1';
check('同一局第一次結算發 30', awardCoinsOnGameOver('p1', d7) === 30 && balance() === 30);
check('同一局第二次結算回 0 且餘額不變',
    awardCoinsOnGameOver('p1', d7) === 0 && balance() === 30);
check('同一局換個結果重結算還是不發',
    awardCoinsOnGameOver('draw', d7) === 0 && balance() === 30);
currentRoomId = 'match_2';
check('換一局再贏照常發 30', awardCoinsOnGameOver('p1', d7) === 30 && balance() === 60);

// 11. localStorage 不能用時降級
store = {};
resetRoom();
getThrows = true;
check('localStorage 讀不到時 load 回 null', loadCoins(d7) === null);
check('localStorage 讀不到時餘額回 0', getCoinBalance(d7) === 0);
els['coins-balance'].innerText = '原本的文字';
renderCoins(d7);
check('localStorage 讀不到時大廳餘額那行清空',
    els['coins-balance'].innerText === '');
currentRoomId = 'match_1';
check('localStorage 讀不到時發放回 false 且不丟錯',
    awardCoinsOnGameOver('p1', d7) === false);
getThrows = false;
setThrows = true;
check('localStorage 寫不進去時發放回 false 且不丟錯',
    awardCoinsOnGameOver('p1', d7) === false);
setThrows = false;
check('localStorage 恢復後能正常發金幣',
    awardCoinsOnGameOver('p1', d7) === 30 && balance() === 30);

// 12. 結算畫面那行文字
check('結算畫面顯示獲得 30 金幣',
    formatCoinsAwardedLine(30) === '<p>獲得 30 金幣</p>');
check('結算畫面 0 也寫出來',
    formatCoinsAwardedLine(0) === '<p>獲得 0 金幣</p>');
check('發放失敗時那行不顯示',
    formatCoinsAwardedLine(null) === '' && formatCoinsAwardedLine(false) === '');

// 13. 接線與文案
check('結算事件有呼叫金幣發放',
    script.includes('awardCoinsOnGameOver(result.winnerKey)'));
check('結算畫面有接金幣數',
    script.includes('result.battleReport, coinsAwarded)') &&
    script.includes('formatCoinsAwardedLine(coinsAwarded)'));
check('回大廳會重畫金幣餘額', script.includes('renderCoins();') &&
    script.indexOf('renderCoins();') !== script.lastIndexOf('renderCoins();'));
check('index.html 有金幣餘額元素',
    html.includes('id="coins-balance"') && html.includes('金幣：0'));
check('style.css 有 coins-balance 樣式', css.includes('.coins-balance'));
check('後端沒有為金幣加東西',
    !server.includes('coins') && !server.includes('COINS_KEY'));
// 金幣發放段落只到商店段落為止；商店是循環 38 另一段的內容。
const coinsBlock = script.slice(script.indexOf('const COINS_KEY'), script.indexOf('// ---- 金幣商店'));
check('金幣顯示不用符號徽章',
    !/[▣◎⊙✓✕★☆]/.test(coinsBlock));
check('金幣顯示沒有 emoji',
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(coinsBlock));
check('金幣發放段落沒有商店或購買文案（商店在循環 38 另一段，註解不算，只檢查程式裡的顯示文字）',
    !/購買|商店|造型|解鎖/.test(coinsBlock.replace(/\/\/.*$/gm, '')));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
