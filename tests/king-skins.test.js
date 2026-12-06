// tests/king-skins.test.js — 金幣商店第三階段，賣國王造型（製作人循環 40）
// 用法：node tests/king-skins.test.js（不需套件、不需啟動伺服器）
// 商店加第三區賣國王造型：經典（免費預設）、緋紅 300、蒼藍 300、
// 紫金 800。買了才能裝備，裝備後只有自己國王換色，對方國王維持
// 隊伍色，只存在瀏覽器，不動後端。國王是用 getPieceSVG 以 inline
// fill 畫的，沒有用 CSS 變數，所以造型存顏色值，渲染時直接傳進去。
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
let toastMessages = [];
global.showToast = (m) => { toastMessages.push(m); };
let renderBoardCalls = 0;
function renderBoard() { renderBoardCalls++; }
function makeEl() {
    return { innerText: '', innerHTML: '', className: '', style: {} };
}
const els = {
    'coins-balance': makeEl(),
    'board': makeEl(),
    'coin-shop-modal': makeEl(),
    'coin-shop-list': makeEl(),
    'coin-shop-balance': makeEl(),
};
els['board'].className = 'board';
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
};

// 抽出國王 SVG 渲染函式（在金幣區塊之前）與金幣、商店整段。
const svgStart = script.indexOf('function getPieceSVG');
const svgEnd = script.indexOf('// ---- 棋盤渲染 ----', svgStart);
const blockStart = script.indexOf('const DAILY_GAME_KEY');
const blockEnd = script.indexOf('// ---- 本週對局數', blockStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "match_1";\nvar gameState = null;\n' +
    script.slice(svgStart, svgEnd) + '\n' + script.slice(blockStart, blockEnd);
eval(extracted);

const d7 = new Date(2026, 11, 7);
const COINS = 'matrix-duel-coins';
const KING_SKINS = 'matrix-duel-king-skins';
const BOARDS = 'matrix-duel-boards';
const PAGE_THEMES = 'matrix-duel-page-themes';

function setCoins(balance) {
    store[COINS] = JSON.stringify({
        balance,
        date: '2026-12-07',
        aiEarnedToday: 0,
    });
}
function skins() { return loadKingSkins(); }
function reset() {
    store = {};
    getThrows = false;
    setThrows = false;
    toastMessages = [];
    renderBoardCalls = 0;
    gameState = null;
    myRole = 'p1';
    els['board'].className = 'board';
    els['board'].innerHTML = '';
    els['coin-shop-modal'].style.display = 'none';
    els['coin-shop-list'].innerHTML = '';
    els['coin-shop-balance'].innerText = '';
    els['coins-balance'].innerText = '';
}

// 1. 首次載入：預設擁有經典且裝備中
reset();
check('首次載入預設擁有經典且裝備中',
    skins().owned.length === 1 && skins().owned[0] === 'default' &&
    skins().equipped === 'default');

// 2. 未買造型鎖定，裝備被擋下
reset();
toastMessages = [];
check('未買造型鎖定，裝備被擋下',
    equipKingSkin('crimson') === false &&
    skins().equipped === 'default' &&
    toastMessages.some((m) => m.includes('還沒擁有')));

// 3. 購買成功扣幣加進 owned，餘額正確減少
reset();
setCoins(500);
check('購買緋紅成功扣幣加進 owned，餘額剩 200',
    buyKingSkin('crimson') === true &&
    getCoinBalance(d7) === 200 &&
    skins().owned.includes('crimson'));

// 4. 買造型後大廳餘額顯示跟著更新
reset();
setCoins(500);
buyKingSkin('crimson');
els['coins-balance'].innerText = '';
renderCoins(d7);
check('買造型後大廳餘額顯示金幣：200',
    els['coins-balance'].innerText === '金幣：200');

// 5. 重複購買不扣款，直接裝備
reset();
setCoins(500);
buyKingSkin('crimson');
toastMessages = [];
check('重複購買不扣款並裝備',
    buyKingSkin('crimson') === true &&
    getCoinBalance(d7) === 200 &&
    skins().owned.filter((id) => id === 'crimson').length === 1 &&
    skins().equipped === 'crimson' &&
    toastMessages.some((m) => m.includes('已經擁有')));

// 6. 餘額不足拒買，餘額與清單都不變，並顯示差額
reset();
setCoins(100);
toastMessages = [];
check('餘額不足拒買紫金，顯示還差 700 金幣',
    buyKingSkin('violetgold') === false &&
    getCoinBalance(d7) === 100 &&
    !skins().owned.includes('violetgold') &&
    toastMessages.some((m) => m.includes('還差 700 金幣')));

// 7. 餘額 0 買紫金被擋下
reset();
setCoins(0);
check('餘額 0 買紫金被擋下',
    buyKingSkin('violetgold') === false &&
    getCoinBalance(d7) === 0 &&
    !skins().owned.includes('violetgold'));

// 8. 裝備後我方國王變色
reset();
setCoins(500);
buyKingSkin('crimson');
equipKingSkin('crimson');
check('裝備緋紅後我方國王變緋紅色',
    kingSkinColorFor('p1') === '#e11d48' &&
    getPieceSVG('king', 'p1', 1, kingSkinColorFor('p1')).includes('#e11d48') &&
    !getPieceSVG('king', 'p1', 1, kingSkinColorFor('p1')).includes('#3b82f6'));

// 9. 對方國王不變色
reset();
setCoins(500);
buyKingSkin('crimson');
equipKingSkin('crimson');
check('對方國王維持紅色隊伍色',
    kingSkinColorFor('p2') === null &&
    getPieceSVG('king', 'p2', 1, kingSkinColorFor('p2')).includes('#ef4444'));

// 10. 觀戰者視角國王不變色
reset();
setCoins(500);
buyKingSkin('azure');
equipKingSkin('azure');
myRole = 'spectator';
check('觀戰者視角國王維持隊伍色',
    kingSkinColorFor('p1') === null &&
    kingSkinColorFor('p2') === null);

// 11. 重新整理後仍生效：紀錄存在 localStorage，重讀還是裝備中
reset();
setCoins(500);
buyKingSkin('azure');
equipKingSkin('azure');
check('重新整理後重讀紀錄仍裝備蒼藍',
    loadKingSkins().equipped === 'azure' &&
    kingSkinColorFor('p1') === '#0284c7');

// 12. 切回預設，國王回到隊伍色
reset();
setCoins(500);
buyKingSkin('crimson');
equipKingSkin('crimson');
equipKingSkin('default');
check('切回預設後國王回到藍色隊伍色',
    skins().equipped === 'default' &&
    kingSkinColorFor('p1') === null &&
    getPieceSVG('king', 'p1').includes('#3b82f6'));

// 13. 手動改 storage 壞值不崩
reset();
store[KING_SKINS] = 'not json';
check('損壞 JSON 回到預設',
    skins().owned.length === 1 && skins().owned[0] === 'default' &&
    skins().equipped === 'default');
store[KING_SKINS] = JSON.stringify({ owned: ['default', 'nope', 'crimson'], equipped: 'nope' });
check('未知 id 被濾掉，裝備不在清單時回到預設',
    skins().owned.length === 2 && skins().owned.includes('crimson') &&
    !skins().owned.includes('nope') && skins().equipped === 'default');
store[KING_SKINS] = JSON.stringify({ owned: 'crimson', equipped: 123 });
check('欄位型別不對時重建預設',
    skins().owned.length === 1 && skins().owned[0] === 'default' &&
    skins().equipped === 'default');

// 14. 對局中裝備造型會重畫棋盤，不在對局時不重畫
reset();
setCoins(500);
buyKingSkin('crimson');
renderBoardCalls = 0;
gameState = { p1: {}, p2: {} };
equipKingSkin('crimson');
check('對局中裝備造型重畫棋盤',
    renderBoardCalls === 1);
reset();
setCoins(500);
buyKingSkin('crimson');
renderBoardCalls = 0;
equipKingSkin('crimson');
check('不在對局時裝備造型不重畫棋盤',
    renderBoardCalls === 0);

// 15. 裝備造型不影響棋盤主題與地圖背景
reset();
setCoins(1000);
buyBoard('darkgold');
equipBoard('darkgold');
buyPageTheme('starry');
equipPageTheme('starry');
buyKingSkin('violetgold');
equipKingSkin('violetgold');
check('裝備國王造型不影響棋盤主題與地圖背景',
    loadBoards().equipped === 'darkgold' &&
    loadPageThemes().equipped === 'starry' &&
    els['board'].className.includes('board-theme-darkgold') &&
    !els['board'].className.includes('violetgold'));

// 16. 商店列表顯示三個區
reset();
setCoins(1000);
openShop();
check('商店列表顯示棋盤主題、地圖背景、國王造型三區',
    els['coin-shop-list'].innerHTML.includes('棋盤主題') &&
    els['coin-shop-list'].innerHTML.includes('地圖背景') &&
    els['coin-shop-list'].innerHTML.includes('國王造型') &&
    els['coin-shop-list'].innerHTML.includes('緋紅') &&
    els['coin-shop-list'].innerHTML.includes('蒼藍') &&
    els['coin-shop-list'].innerHTML.includes('紫金') &&
    els['coin-shop-list'].innerHTML.includes('購買（300 金幣）') &&
    els['coin-shop-list'].innerHTML.includes('購買（800 金幣）'));

// 17. 造型不改其他棋子顏色
reset();
check('非國王棋子不受造型色影響',
    !getPieceSVG('assault', 'p1', 1, '#e11d48').includes('#e11d48') &&
    getPieceSVG('assault', 'p1', 1, '#e11d48').includes('#3b82f6'));

// 18. 預設造型不用買，未知 id 買賣都擋下
reset();
setCoins(500);
toastMessages = [];
check('預設造型不用買',
    buyKingSkin('default') === false &&
    getCoinBalance(d7) === 500 &&
    toastMessages.some((m) => m.includes('不用買')));
check('未知 id 買賣都擋下',
    buyKingSkin('nope') === false && equipKingSkin('nope') === false);

// 19. renderBoard 會把我方國王造型色傳進去
check('renderBoard 把我方國王造型色傳進 getPieceSVG',
    script.includes('kingSkinColorFor(myRole)') &&
    script.includes("getPieceSVG(piece.type, team, piece.shieldCharges, team === myRole ? myKingSkinColor : null)"));

// 20. 後端沒動國王造型
check('後端沒碰國王造型',
    !server.includes('king-skins') && !server.includes('KING_SKINS'));

// 21. localStorage 讀不到時商店列表清空，不當掉
reset();
getThrows = true;
openShop();
check('localStorage 讀不到時商店列表清空',
    els['coin-shop-list'].innerHTML === '');
getThrows = false;

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
