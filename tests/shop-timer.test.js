// tests/shop-timer.test.js — 商店階段 30 秒計時（製作人循環 6）
// 用法：node tests/shop-timer.test.js（不需套件、不需啟動伺服器）
// 規則：進商店後 30 秒內未選的一方視為 PASS，照常結算；提早結算要清除計時器，
// 結算後計時器不得再觸發；商店階段的回合計時器若觸發，改走商店逾時，不判輸贏。
const fs = require('fs');
const path = require('path');

let pass = 0;
let fail = 0;
function check(name, ok) {
    if (ok) { pass++; console.log(`PASS ${name}`); }
    else { fail++; console.log(`FAIL ${name}`); }
}

const root = path.join(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// ---------- 1. 靜態檢查：後端 ----------
check('商店逾時為 30 秒', server.includes('const SHOP_TIMEOUT_MS = 30000'));
check('啟動商店計時時發出 shopTimerSync', server.includes("io.to(roomId).emit('shopTimerSync'"));
check('商店逾時把未選方填為 PASS', server.includes("room.shopChoices.p1 = { buyType: 'PASS' }") &&
    server.includes("room.shopChoices.p2 = { buyType: 'PASS' }"));
check('商店逾時後照常結算', server.includes('handleShopTimeout') && server.includes('resolveShopPhase(roomId);\n}'));
check('resolveShopPhase 開頭清除商店計時器', (() => {
    const i = server.indexOf('function resolveShopPhase(roomId) {');
    return server.slice(i, i + 300).includes('clearShopTimer(room);');
})());
check('endGame 清除商店計時器', (() => {
    const i = server.indexOf('async function endGame(');
    return server.slice(i, i + 600).includes('clearShopTimer(room);');
})());
check('回合計時器在商店階段改走商店逾時', (() => {
    const i = server.indexOf('function handleRoomTimeout(roomId) {');
    return server.slice(i, i + 600).includes('handleShopTimeout(roomId);');
})());
check('雙人對局進商店時啟動商店計時器', server.includes('if (room.gameState.isShopPhase) {\n                        startShopTimer(roomId);'));
check('AI 局進商店時啟動商店計時器', server.includes('if (room.gameState.isShopPhase) {\n                        startShopTimer(roomId);\n                    }\n                }\n            } catch (err) {\n                console.error("電腦 AI 對戰回合處理錯誤:"'));

// ---------- 2. 功能檢查：後端（抽取函式，假 io 與假房間） ----------
function slice(src, start, end) {
    const i = src.indexOf(start);
    const j = src.indexOf(end, i);
    return src.slice(i, j);
}
const shopBlock = slice(server, '// 商店階段計時', '// 啟動計時器');
const resolveShop = slice(server, 'function resolveShopPhase(roomId) {', 'function resolveGameLogic(room) {');
const timeoutFn = slice(server, 'function handleRoomTimeout(roomId) {', '// 商店階段計時');

function makeRoom(shopChoices) {
    const side = (ap) => ({
        ap,
        king: { x: 4, y: 4 },
        piece1: { type: 'assault', x: 4, y: 3 },
        piece2: { type: 'defense', x: 4, y: 5, shieldCharges: 1 },
    });
    return {
        gameState: { isShopPhase: true, p1: side(10), p2: side(10) },
        shopChoices: shopChoices || { p1: null, p2: null },
        battleLogs: [],
        shopTimerId: null,
        choices: { p1: null, p2: null },
        roundsCount: 15,
    };
}

const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
let capturedTimer = null;
let clearedIds = [];
let emitted = [];
let roomTimerStarted = 0;
let endGameCalled = false;

global.setTimeout = (fn, ms) => { capturedTimer = { fn, ms }; return 777; };
global.clearTimeout = (id) => { clearedIds.push(id); };

const buildServerFns = new Function('rooms', 'io', 'getChineseName', 'getBastionExtraOffset', 'startRoomTimer', 'endGame',
    shopBlock + '\n' + resolveShop + '\n' + timeoutFn +
    '\nreturn { startShopTimer, handleShopTimeout, clearShopTimer, resolveShopPhase, handleRoomTimeout, SHOP_TIMEOUT_MS };');

const rooms = { shop_1: makeRoom({ p1: { buyType: 'PASS' }, p2: null }) };
const io = { to: () => ({ emit: (ev, data) => { emitted.push({ ev, data }); } }) };
const fns = buildServerFns(rooms, io, (t) => t, () => ({ x: 0, y: 0 }),
    () => { roomTimerStarted++; }, () => { endGameCalled = true; });

check('SHOP_TIMEOUT_MS 值為 30000', fns.SHOP_TIMEOUT_MS === 30000);

// 啟動商店計時：發出同步事件、排程 30 秒
fns.startShopTimer('shop_1');
check('啟動計時發出 shopTimerSync（30 秒）',
    emitted.some((e) => e.ev === 'shopTimerSync' && e.data.duration === 30000));
check('商店計時排程為 30000 毫秒', capturedTimer && capturedTimer.ms === 30000);

// 逾時觸發：p2 未選填 PASS，商店結算，回合繼續
capturedTimer.fn();
check('逾時後商店階段結束', rooms.shop_1.gameState.isShopPhase === false);
check('逾時後雙方選擇重置', rooms.shop_1.shopChoices.p1 === null && rooms.shop_1.shopChoices.p2 === null);
check('逾時後日誌記載跳過購買',
    rooms.shop_1.battleLogs.join('').includes('選擇跳過本次角色購買交換'));
check('商店結算後重啟回合計時器', roomTimerStarted === 1);
check('逾時結算不判輸贏（endGame 未被呼叫）', endGameCalled === false);

// 提早結算清除計時器，且事後觸發的逾時回呼不再結算第二次
const rooms2 = { shop_2: makeRoom({ p1: { buyType: 'PASS' }, p2: { buyType: 'PASS' } }) };
rooms2.shop_2.shopTimerId = 777;
const fns2 = buildServerFns(rooms2, io, (t) => t, () => ({ x: 0, y: 0 }),
    () => { roomTimerStarted++; }, () => { endGameCalled = true; });
clearedIds = [];
fns2.resolveShopPhase('shop_2');
check('提早結算清除商店計時器', clearedIds.includes(777));
const logsBefore = rooms2.shop_2.battleLogs.length;
capturedTimer = { fn: null, ms: 0 };
fns2.startShopTimer('shop_2');
const lateCallback = capturedTimer.fn;
lateCallback();
check('結算後逾時回呼不再結算第二次', rooms2.shop_2.battleLogs.length === logsBefore);

// 商店階段的回合計時器觸發：改走商店逾時，不判輸贏
const rooms3 = { shop_3: makeRoom({ p1: null, p2: null }) };
endGameCalled = false;
const fns3 = buildServerFns(rooms3, io, (t) => t, () => ({ x: 0, y: 0 }),
    () => { roomTimerStarted++; }, () => { endGameCalled = true; });
fns3.handleRoomTimeout('shop_3');
check('商店階段回合計時器觸發時商店結算而非判輸贏',
    rooms3.shop_3.gameState.isShopPhase === false && endGameCalled === false);

global.setTimeout = realSetTimeout;
global.clearTimeout = realClearTimeout;

// ---------- 3. 靜態檢查：前端 ----------
check('商店視窗有剩餘秒數元素', html.includes('id="shop-timer-text"'));
check('前端監聽 shopTimerSync', script.includes("socket.on('shopTimerSync'"));
check('商店倒數顯示函式存在', script.includes('function startShopTimerDisplay()') &&
    script.includes('function stopShopTimerDisplay()'));
check('提交購買或跳過時停止商店倒數', script.includes('stopShopTimerDisplay();') &&
    script.includes('已提交購買') && script.includes('已跳過購買'));
const newText = (html.match(/id="shop-timer-text"[\s\S]{0,120}/) || [''])[0] +
    (script.match(/剩餘時間：\$\{left\} 秒/) || [''])[0];
check('新增的倒數文字不含 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(newText));

// ---------- 4. 功能檢查：前端倒數顯示 ----------
const realSetInterval = global.setInterval;
const realClearInterval = global.clearInterval;
let capturedInterval = null;
let clearedIntervals = [];
global.setInterval = (fn, ms) => { capturedInterval = { fn, ms }; return 888; };
global.clearInterval = (id) => { clearedIntervals.push(id); };

const timerTextEl = { innerText: '' };
const fakeDocument = { getElementById: (id) => (id === 'shop-timer-text' ? timerTextEl : null) };
const displaySlice = slice(script, 'function startShopTimerDisplay() {', 'function checkAndOpenShop() {');
const buildDisplay = new Function('document',
    'let shopTimerEndTime = 0;\nlet shopTimerInterval = null;\n' + displaySlice +
    '\nreturn { startShopTimerDisplay, stopShopTimerDisplay, setEndTime: (t) => { shopTimerEndTime = t; } };');
const disp = buildDisplay(fakeDocument);
disp.setEndTime(Date.now() + 30000);
disp.startShopTimerDisplay();
check('倒數顯示為剩餘時間 30 秒', timerTextEl.innerText === '剩餘時間：30 秒');
check('倒數以 500 毫秒更新', capturedInterval && capturedInterval.ms === 500);
disp.stopShopTimerDisplay();
check('停止顯示會清除 interval', clearedIntervals.includes(888));

global.setInterval = realSetInterval;
global.clearInterval = realClearInterval;

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
