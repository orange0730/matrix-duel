// tests/coin-shop.test.js — 金幣商店第一階段，賣棋盤主題（製作人循環 38）
// 用法：node tests/coin-shop.test.js（不需套件、不需啟動伺服器）
// 大廳加商店入口，四個主題：經典格（免費預設）、暗金 200、翠綠 300、
// 深藍 500。買了才能裝備，裝備後棋盤換色，只存在瀏覽器，不動後端。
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
let toastMessages = [];
global.showToast = (m) => { toastMessages.push(m); };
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

const blockStart = script.indexOf('const DAILY_GAME_KEY');
const blockEnd = script.indexOf('// ---- 本週對局數', blockStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "match_1";\n' +
    script.slice(blockStart, blockEnd);
eval(extracted);

const d7 = new Date(2026, 11, 7);
const d8 = new Date(2026, 11, 8);
const COINS = 'matrix-duel-coins';
const BOARDS = 'matrix-duel-boards';

function setCoins(balance, date) {
    store[COINS] = JSON.stringify({
        balance,
        date: date || '2026-12-07',
        aiEarnedToday: 0,
    });
}
function boards() { return loadBoards(); }
function reset() {
    store = {};
    toastMessages = [];
    els['board'].className = 'board';
    els['board'].innerHTML = '';
    els['coin-shop-modal'].style.display = 'none';
    els['coin-shop-list'].innerHTML = '';
}

// 1. 首次載入：預設擁有經典格且裝備中
reset();
check('首次載入預設擁有經典格且裝備中',
    boards().owned.length === 1 && boards().owned[0] === 'default' &&
    boards().equipped === 'default');

// 2. 購買成功扣款入清單
reset();
setCoins(500);
check('購買暗金成功扣款入清單',
    buyBoard('darkgold') === true &&
    getCoinBalance(d7) === 300 &&
    boards().owned.includes('darkgold'));

// 3. 買主題後餘額正確減少，大廳顯示跟著更新
reset();
setCoins(500);
buyBoard('darkgold');
els['coins-balance'].innerText = '';
renderCoins(d7);
check('買主題後大廳餘額顯示金幣：300',
    els['coins-balance'].innerText === '金幣：300');

// 4. 餘額不足拒買，餘額與清單都不變
reset();
setCoins(100);
toastMessages = [];
check('餘額不足拒買',
    buyBoard('deepblue') === false &&
    getCoinBalance(d7) === 100 &&
    !boards().owned.includes('deepblue'));

// 5. 餘額不足時顯示差額文字
check('餘額不足顯示差額文字',
    toastMessages.some((m) => m.includes('還差 400 金幣')));

// 6. 重複購買不扣款，直接裝備
reset();
setCoins(500);
buyBoard('darkgold');
toastMessages = [];
check('重複購買不扣款並裝備',
    buyBoard('darkgold') === true &&
    getCoinBalance(d7) === 300 &&
    boards().owned.filter((id) => id === 'darkgold').length === 1 &&
    boards().equipped === 'darkgold' &&
    toastMessages.some((m) => m.includes('已經擁有')));

// 7. 裝備未擁有的主題被擋下
reset();
toastMessages = [];
check('裝備未擁有的主題被擋下',
    equipBoard('emerald') === false &&
    boards().equipped === 'default' &&
    els['board'].className === 'board' &&
    toastMessages.some((m) => m.includes('還沒擁有')));

// 8. 切換裝備主題正確，棋盤 class 跟著換
reset();
setCoins(500);
buyBoard('darkgold');
check('切換裝備主題正確',
    equipBoard('darkgold') === true &&
    boards().equipped === 'darkgold' &&
    els['board'].className === 'board board-theme-darkgold');

// 9. 重新整理後狀態保留（重新讀一次紀錄）
reset();
setCoins(500);
buyBoard('emerald');
equipBoard('emerald');
const reloaded = loadBoards();
check('重新整理後狀態保留',
    reloaded.owned.includes('emerald') &&
    reloaded.equipped === 'emerald');

// 10. 預設主題不可買
reset();
setCoins(500);
toastMessages = [];
check('預設主題不可買',
    buyBoard('default') === false &&
    getCoinBalance(d7) === 500 &&
    toastMessages.some((m) => m.includes('不用買')));

// 11. 對局中棋盤套用到主題色（renderBoard 只清 innerHTML 不動 class）
reset();
setCoins(500);
buyBoard('deepblue');
equipBoard('deepblue');
els['board'].innerHTML = ''; // 模擬 renderBoard 重畫棋盤
check('對局重畫棋盤後主題 class 不掉',
    els['board'].className === 'board board-theme-deepblue');

// 12. 大廳與對局畫面都套用裝備中的主題
reset();
setCoins(500);
buyBoard('emerald');
equipBoard('emerald');
els['board'].className = 'board'; // 模擬剛進頁面
applyBoardTheme(loadBoards().equipped);
check('進頁面套用已裝備主題',
    els['board'].className === 'board board-theme-emerald');

// 13. 損壞 localStorage 可恢復
reset();
store[BOARDS] = '{bad json';
check('主題紀錄損壞時回到預設',
    boards().owned.length === 1 && boards().owned[0] === 'default' &&
    boards().equipped === 'default');
setCoins(500);
check('損壞後購買仍可用',
    buyBoard('darkgold') === true && getCoinBalance(d7) === 300);

// 14. 清除 coins 不影響主題
reset();
setCoins(500);
buyBoard('darkgold');
equipBoard('darkgold');
delete store[COINS];
check('清除 coins 不影響主題',
    boards().owned.includes('darkgold') &&
    boards().equipped === 'darkgold');

// 15. 商店入口開關正常
reset();
setCoins(500);
openShop();
check('開商店顯示彈窗',
    els['coin-shop-modal'].style.display === 'block');
closeCoinShop();
check('關商店隱藏彈窗',
    els['coin-shop-modal'].style.display === 'none');

// 16. 商店列表顯示價格、擁有狀態、目前裝備
reset();
setCoins(500);
buyBoard('darkgold');
openShop();
const listHtml = els['coin-shop-list'].innerHTML;
check('商店列表顯示四個主題與價格',
    listHtml.includes('經典格') && listHtml.includes('暗金') &&
    listHtml.includes('翠綠') && listHtml.includes('深藍') &&
    listHtml.includes('200 金幣') && listHtml.includes('300 金幣') &&
    listHtml.includes('500 金幣') && listHtml.includes('免費'));
check('商店列表顯示擁有狀態與目前裝備',
    listHtml.includes('使用中') && listHtml.includes('裝備') &&
    listHtml.includes('購買'));
check('商店顯示目前餘額',
    els['coin-shop-balance'].innerText === '金幣：300');

// 17. 無效 id 忽略
reset();
toastMessages = [];
check('無效 id 買賣裝備都擋下',
    buyBoard('nope') === false && equipBoard('nope') === false);
applyBoardTheme('nope');
check('無效 id 套用主題回到預設',
    els['board'].className === 'board');

// 18. 後端沒動
check('後端沒動',
    !server.includes('matrix-duel-boards') &&
    !server.includes('buyBoard') &&
    !server.includes('coin-shop'));

// 19. 裝備後商店列表更新為使用中
reset();
setCoins(500);
buyBoard('emerald');
equipBoard('emerald');
openShop();
check('裝備後商店列表顯示使用中',
    els['coin-shop-list'].innerHTML.includes('使用中') &&
    els['coin-shop-list'].innerHTML.includes('翠綠'));

// 20. 每日重置金幣不影響已買清單
reset();
setCoins(500, '2026-12-07');
buyBoard('darkgold');
setCoins(getCoinBalance(d7), '2026-12-08'); // 換日，餘額保留
loadCoins(d8);
check('換日後已買清單不變',
    boards().owned.includes('darkgold'));

// 21. 新程式不用 alert 或 confirm，走共用 toast
const shopStart = script.indexOf('const BOARDS_KEY');
const shopEnd = script.indexOf('// ---- 本週對局數', shopStart);
const shopCode = script.slice(shopStart, shopEnd);
check('商店程式不用 alert 或 confirm',
    !shopCode.includes('alert(') && !shopCode.includes('confirm('));
check('商店程式用共用 toast 提示',
    shopCode.includes('showToast('));

// 22. HTML 與 CSS 接線正確
check('大廳有商店入口按鈕',
    html.includes('id="coin-shop-btn"') && html.includes('openShop()'));
check('商店彈窗與列表元素存在',
    html.includes('id="coin-shop-modal"') &&
    html.includes('id="coin-shop-list"') &&
    html.includes('id="coin-shop-balance"'));
check('三個主題 CSS 都有定義',
    css.includes('.board-theme-darkgold') &&
    css.includes('.board-theme-emerald') &&
    css.includes('.board-theme-deepblue') &&
    css.includes('.board-theme-darkgold .cell'));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail === 0 ? 0 : 1);
