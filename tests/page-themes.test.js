// tests/page-themes.test.js — 金幣商店第二階段，賣地圖背景（製作人循環 39）
// 用法：node tests/page-themes.test.js（不需套件、不需啟動伺服器）
// 商店第二區賣地圖背景：深夜（免費預設）、星夜 300、晨曦 500、
// 墨綠 700。買了才能裝備，裝備後整頁背景換色，只存在瀏覽器，
// 不動後端，不動棋盤主題，不動對局狀態。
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
    'body': makeEl(),
};
els['board'].className = 'board';
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
    body: els['body'],
};

const blockStart = script.indexOf('const DAILY_GAME_KEY');
const blockEnd = script.indexOf('// ---- 本週對局數', blockStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "match_1";\n' +
    script.slice(blockStart, blockEnd);
eval(extracted);

const d7 = new Date(2026, 11, 7);
const COINS = 'matrix-duel-coins';
const BOARDS = 'matrix-duel-boards';
const PAGES = 'matrix-duel-page-themes';

function setCoins(balance, date) {
    store[COINS] = JSON.stringify({
        balance,
        date: date || '2026-12-07',
        aiEarnedToday: 0,
    });
}
function pages() { return loadPageThemes(); }
function reset() {
    store = {};
    toastMessages = [];
    getThrows = false;
    setThrows = false;
    els['board'].className = 'board';
    els['board'].innerHTML = '';
    els['body'].className = '';
    els['coin-shop-modal'].style.display = 'none';
    els['coin-shop-list'].innerHTML = '';
}

// 1. 首次載入：預設擁有深夜且裝備中，紀錄帶版本號
reset();
check('首次載入預設擁有深夜且裝備中',
    pages().version === 1 &&
    pages().owned.length === 1 && pages().owned[0] === 'default' &&
    pages().equipped === 'default');

// 2. 首訪顯示預設背景且不可購買
reset();
applyPageTheme(pages().equipped);
toastMessages = [];
check('首訪顯示預設背景且不可購買',
    els['body'].className === '' &&
    !els['body'].className.includes('page-theme-') &&
    buyPageTheme('default') === false &&
    toastMessages.some((m) => m.includes('不用買')));

// 3. 購買星夜成功扣款入清單
reset();
setCoins(500);
check('購買星夜成功扣款入清單',
    buyPageTheme('starry') === true &&
    getCoinBalance(d7) === 200 &&
    pages().owned.includes('starry'));

// 4. 買背景後餘額正確減少，大廳顯示跟著更新
reset();
setCoins(500);
buyPageTheme('starry');
els['coins-balance'].innerText = '';
renderCoins(d7);
check('買背景後大廳餘額顯示金幣：200',
    els['coins-balance'].innerText === '金幣：200');

// 5. 餘額不足拒買，餘額與清單都不變
reset();
setCoins(100);
toastMessages = [];
check('餘額不足拒買',
    buyPageTheme('moss') === false &&
    getCoinBalance(d7) === 100 &&
    !pages().owned.includes('moss'));

// 6. 餘額不足時顯示差額文字
check('餘額不足顯示差額文字',
    toastMessages.some((m) => m.includes('還差 600 金幣')));

// 7. 重複購買不扣款，直接裝備
reset();
setCoins(500);
buyPageTheme('starry');
toastMessages = [];
check('重複購買不扣款並裝備',
    buyPageTheme('starry') === true &&
    getCoinBalance(d7) === 200 &&
    pages().owned.filter((id) => id === 'starry').length === 1 &&
    pages().equipped === 'starry' &&
    toastMessages.some((m) => m.includes('已經擁有')));

// 8. 裝備未擁有的背景被擋下
reset();
toastMessages = [];
check('裝備未擁有的背景被擋下',
    equipPageTheme('dawn') === false &&
    pages().equipped === 'default' &&
    els['body'].className === '' &&
    toastMessages.some((m) => m.includes('還沒擁有')));

// 9. 切換裝備背景正確，body class 跟著換
reset();
setCoins(500);
buyPageTheme('starry');
toastMessages = [];
check('切換裝備背景正確',
    equipPageTheme('starry') === true &&
    pages().equipped === 'starry' &&
    els['body'].className === 'page-theme-starry' &&
    toastMessages.some((m) => m.includes('已裝備星夜')));

// 10. 重新整理後狀態保留（重新讀一次紀錄再套用）
reset();
setCoins(500);
buyPageTheme('dawn');
equipPageTheme('dawn');
const reloaded = loadPageThemes();
els['body'].className = '';
applyPageTheme(reloaded.equipped);
check('重新整理後狀態保留',
    reloaded.owned.includes('dawn') &&
    reloaded.equipped === 'dawn' &&
    els['body'].className === 'page-theme-dawn');

// 11. 切回預設後無殘留 class
reset();
setCoins(500);
buyPageTheme('starry');
equipPageTheme('starry');
equipPageTheme('default');
check('切回預設後無殘留 class',
    pages().equipped === 'default' &&
    !els['body'].className.includes('page-theme-'));

// 12. 已裝備的背景再裝備，提示已使用
reset();
setCoins(500);
buyPageTheme('starry');
equipPageTheme('starry');
toastMessages = [];
check('已裝備的背景再裝備提示已使用',
    equipPageTheme('starry') === true &&
    pages().equipped === 'starry' &&
    els['body'].className === 'page-theme-starry' &&
    toastMessages.some((m) => m.includes('已使用此背景')));

// 13. 棋盤主題與頁面背景同時裝備不同項目，互不干擾
reset();
setCoins(1000);
buyBoard('deepblue');
equipBoard('deepblue');
buyPageTheme('starry');
equipPageTheme('starry');
check('棋盤主題與頁面背景同時裝備互不干擾',
    els['board'].className === 'board board-theme-deepblue' &&
    els['body'].className === 'page-theme-starry' &&
    loadBoards().equipped === 'deepblue' &&
    pages().equipped === 'starry');

// 14. 裝備背景不影響棋盤主題與對局狀態
reset();
setCoins(1000);
buyBoard('emerald');
equipBoard('emerald');
const boardBefore = els['board'].className;
equipPageTheme('starry'); // 未擁有，先擋下
buyPageTheme('starry');
equipPageTheme('starry');
check('裝備背景不影響棋盤主題與對局狀態',
    els['board'].className === boardBefore &&
    els['board'].className === 'board board-theme-emerald' &&
    myRole === 'p1' && currentRoomId === 'match_1' &&
    loadBoards().equipped === 'emerald');

// 15. 關閉商店彈窗背景仍正確
reset();
setCoins(1000);
buyPageTheme('moss');
equipPageTheme('moss');
openShop();
closeCoinShop();
check('關閉商店彈窗背景仍正確',
    els['coin-shop-modal'].style.display === 'none' &&
    els['body'].className === 'page-theme-moss');

// 16. 損壞 localStorage 可恢復
reset();
store[PAGES] = '{bad json';
check('背景紀錄損壞時回到預設',
    pages().owned.length === 1 && pages().owned[0] === 'default' &&
    pages().equipped === 'default');
setCoins(500);
check('損壞後購買仍可用',
    buyPageTheme('starry') === true && getCoinBalance(d7) === 200);

// 17. 版本不符回落預設
reset();
store[PAGES] = JSON.stringify({ version: 2, owned: ['starry'], equipped: 'starry' });
check('版本不符回落預設',
    pages().owned.length === 1 && pages().owned[0] === 'default' &&
    pages().equipped === 'default' && pages().version === 1);

// 18. 舊存檔缺欄位補預設
reset();
store[PAGES] = JSON.stringify({ owned: ['starry'] });
check('舊存檔缺欄位補預設',
    pages().owned.includes('default') && pages().owned.includes('starry') &&
    pages().equipped === 'default' && pages().version === 1);
store[PAGES] = JSON.stringify({ version: 1, owned: ['starry', 'nope'], equipped: 'nope' });
check('舊存檔無效 id 過濾掉',
    pages().owned.length === 2 && pages().owned.includes('default') &&
    pages().owned.includes('starry') && pages().equipped === 'default');

// 19. 無效 id 忽略
reset();
toastMessages = [];
check('無效 id 買賣裝備都擋下',
    buyPageTheme('nope') === false && equipPageTheme('nope') === false);
applyPageTheme('nope');
check('無效 id 套用背景回到預設',
    els['body'].className === '');

// 20. localStorage 讀不到時降級
reset();
getThrows = true;
check('localStorage 讀不到時背景紀錄回傳 null',
    loadPageThemes() === null);
toastMessages = [];
check('讀不到時購買擋下',
    buyPageTheme('starry') === false &&
    toastMessages.some((m) => m.includes('商店讀取失敗')));
check('讀不到時套用背景仍可用',
    applyPageTheme('starry') === true &&
    els['body'].className === 'page-theme-starry');
getThrows = false;

// 21. 兩邊紀錄分開存，互不影響
reset();
setCoins(1000);
buyPageTheme('starry');
check('買背景不影響棋盤主題清單',
    loadBoards().owned.length === 1 && loadBoards().owned[0] === 'default');
buyBoard('darkgold');
check('買棋盤主題不影響背景清單',
    pages().owned.length === 2 && pages().owned.includes('starry') &&
    !pages().owned.includes('darkgold'));

// 22. 商店列表顯示兩個區與背景價格
reset();
setCoins(500);
buyPageTheme('starry');
openShop();
const listHtml = els['coin-shop-list'].innerHTML;
check('商店列表顯示棋盤主題與地圖背景兩個區',
    listHtml.includes('棋盤主題') && listHtml.includes('地圖背景'));
check('商店列表顯示背景名稱與價格',
    listHtml.includes('深夜') && listHtml.includes('星夜') &&
    listHtml.includes('晨曦') && listHtml.includes('墨綠') &&
    listHtml.includes('300 金幣') && listHtml.includes('500 金幣') &&
    listHtml.includes('700 金幣'));
check('商店列表顯示背景擁有狀態與目前裝備',
    listHtml.includes('使用中') && listHtml.includes('裝備') &&
    listHtml.includes('購買'));
check('商店顯示目前餘額',
    els['coin-shop-balance'].innerText === '金幣：200');

// 23. 裝備後商店列表更新為使用中
reset();
setCoins(500);
buyPageTheme('dawn');
equipPageTheme('dawn');
openShop();
check('裝備後商店列表顯示使用中',
    els['coin-shop-list'].innerHTML.includes('使用中') &&
    els['coin-shop-list'].innerHTML.includes('晨曦'));

// 24. 進頁面套用已裝備背景
reset();
setCoins(1000);
buyPageTheme('moss');
equipPageTheme('moss');
els['body'].className = ''; // 模擬剛進頁面
applyPageTheme(loadPageThemes().equipped);
check('進頁面套用已裝備背景',
    els['body'].className === 'page-theme-moss');

// 25. body 上其他 class 保留，只清背景 class
reset();
els['body'].className = 'some-other page-theme-starry';
applyPageTheme('dawn');
check('套用背景保留 body 其他 class',
    els['body'].className.includes('some-other') &&
    els['body'].className.includes('page-theme-dawn') &&
    !els['body'].className.includes('page-theme-starry'));

// 26. 後端沒動
check('後端沒動',
    !server.includes('matrix-duel-page-themes') &&
    !server.includes('buyPageTheme') &&
    !server.includes('page-theme'));

// 27. 商店程式不用 alert 或 confirm，走共用 toast
const shopStart = script.indexOf('const BOARDS_KEY');
const shopEnd = script.indexOf('// ---- 本週對局數', shopStart);
const shopCode = script.slice(shopStart, shopEnd);
check('商店程式不用 alert 或 confirm',
    !shopCode.includes('alert(') && !shopCode.includes('confirm('));
check('商店程式用共用 toast 提示',
    shopCode.includes('showToast('));
check('買賣走共用流程',
    shopCode.includes('buyShopItem') && shopCode.includes('equipShopItem') &&
    shopCode.includes("buyShopItem('board'") && shopCode.includes("buyShopItem('page'"));

// 28. HTML 與 CSS 接線正確
check('三個背景 CSS 都有定義且維持深色',
    css.includes('body.page-theme-starry') &&
    css.includes('body.page-theme-dawn') &&
    css.includes('body.page-theme-moss') &&
    css.includes('#0b1226') && css.includes('#1c1208') && css.includes('#0c1f15'));
check('商店分區標題 CSS 有定義',
    css.includes('.coin-shop-section-title'));
check('進頁面套用背景的接線存在',
    script.includes('loadPageThemes()') &&
    script.includes('applyPageTheme(savedPageThemes'));
check('商店彈窗說明提到背景',
    html.includes('主題與背景只存在這台瀏覽器'));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail === 0 ? 0 : 1);
