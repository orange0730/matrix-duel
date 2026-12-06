// tests/inline-confirm.test.js — 剩下的 confirm() 換成頁面內確認（製作人循環 22）
// 用法：node tests/inline-confirm.test.js（不需套件、不需啟動伺服器）
// 投降、返回大廳、刪除好友都走共用的頁面內確認彈窗，不再用瀏覽器 confirm()。
// 確認才執行原本的動作，取消什麼都不做；後端不動。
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

// 1. script.js 不再呼叫瀏覽器 confirm()（註解裡提到不算）
//    index.html 也沒有 confirm(
const codeOnly = script.split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
check('script.js 程式碼裡沒有 confirm(', !codeOnly.includes('confirm('));
check('script.js 沒有 window.confirm', !codeOnly.includes('window.confirm'));
const htmlCodeOnly = html.replace(/<!--[\s\S]*?-->/g, '');
check('index.html 程式碼裡沒有 confirm(（註解不算）', !htmlCodeOnly.includes('confirm('));

// 2. 三處都改走共用彈窗，文字沿用原本的確認訊息
check('共用彈窗只有一個 showInlineConfirm 定義', (codeOnly.match(/function showInlineConfirm\(/g) || []).length === 1);
check('showInlineConfirm 呼叫共四處（投降、返回大廳、刪除好友、清除戰績）', (codeOnly.match(/showInlineConfirm\(/g) || []).length === 5); // 1 定義 + 4 呼叫
check('返回大廳沿用投降確認文字', codeOnly.includes('showInlineConfirm("您正在對局中，返回大廳將視同投降認輸。確定要離開嗎？"'));
check('投降沿用確認文字', codeOnly.includes('showInlineConfirm("確定要宣佈投降（認輸）嗎？"'));
check('刪除好友沿用確認文字', codeOnly.includes('showInlineConfirm("確定要刪除好友嗎？"'));
check('確認按鈕函式存在', codeOnly.includes('function confirmInlineConfirm()'));
check('取消按鈕函式存在', codeOnly.includes('function cancelInlineConfirm()'));
check('關閉後動作會清掉', codeOnly.includes('inlineConfirmAction = null;'));

// 3. HTML 有共用彈窗與兩個按鈕，預設隱藏；CSS 有文字樣式
check('HTML 有 inline-confirm-modal', html.includes('id="inline-confirm-modal"'));
check('HTML 彈窗預設隱藏', html.includes('id="inline-confirm-modal" class="modal-overlay" style="display: none;"'));
check('HTML 有確認文字元素', html.includes('id="inline-confirm-text"'));
check('HTML 有確定按鈕', html.includes('onclick="confirmInlineConfirm()"') && html.includes('>確定<'));
check('HTML 有取消按鈕', html.includes('onclick="cancelInlineConfirm()"') && html.includes('>取消<'));
check('CSS 有 inline-confirm-text 樣式', css.includes('.inline-confirm-text'));

// 4. 功能測試：抽出共用彈窗、返回大廳、投降、刪除好友，用假 DOM 與假 socket 執行
const confirmBlock = script.slice(script.indexOf('let inlineConfirmAction = null;'), script.indexOf('\nfunction backToLobby()'));
const lobbyBlock = script.slice(script.indexOf('function backToLobby() {'), script.indexOf('\n// ---- 動態看板匹配 ----'));
const surrenderBlock = script.slice(script.indexOf('// ---- 投降機制 ----'), script.indexOf('\n// ---- 好友對戰與房間邏輯 ----'));
const deleteBlock = script.slice(script.indexOf('function deleteFriend(friendId) {'), script.indexOf('\nfunction inviteFriendToGame'));

const modalEl = { style: { display: 'none' } };
const modalTextEl = { innerText: '' };
const lobbyEl = { style: { display: 'none' } };
const gameStageEl = { style: { display: 'block' } };
const lobbyStatusEl = { innerText: 'x' };
let emitted = [];
let clientTimerStopped = 0;
let matchmakingTimerStopped = 0;

const extracted = 'var socket = { emit: (ev, payload) => { emitted.push({ ev, payload }); } };\n' +
    'var myRole = null;\n' +
    'var currentRoomId = null;\n' +
    'var isGameOver = false;\n' +
    'var selectedPiece = null;\n' +
    'var controlsLocked = false;\n' +
    'function stopMatchmakingTimer() { matchmakingTimerStopped++; }\n' +
    'function stopClientTimer() { clientTimerStopped++; }\n' +
    'function renderAiPracticeRecord() {}\n' +
    'function renderDailyGameStatus() {}\n' +
    'function renderDailyQuests() {}\n' +
    'function renderCoins() {}\n' +
    confirmBlock + '\n' + lobbyBlock + '\n' + surrenderBlock + '\n' + deleteBlock + '\n';

global.document = {
    getElementById: (id) => {
        if (id === 'inline-confirm-modal') return modalEl;
        if (id === 'inline-confirm-text') return modalTextEl;
        if (id === 'lobby') return lobbyEl;
        if (id === 'game-stage') return gameStageEl;
        if (id === 'lobby-status') return lobbyStatusEl;
        return null;
    },
    querySelectorAll: () => []
};
eval(extracted);

function reset() {
    emitted = [];
    clientTimerStopped = 0;
    matchmakingTimerStopped = 0;
    modalEl.style.display = 'none';
    modalTextEl.innerText = '';
    lobbyEl.style.display = 'none';
    gameStageEl.style.display = 'block';
    lobbyStatusEl.innerText = 'x';
    socket = { emit: (ev, payload) => { emitted.push({ ev, payload }); } };
    myRole = null;
    currentRoomId = null;
    isGameOver = false;
}
function hasEmit(ev) { return emitted.some(e => e.ev === ev); }

// ---- 共用彈窗本身 ----
reset();
showInlineConfirm('測試訊息', () => { emitted.push({ ev: 'testAction' }); });
check('顯示彈窗時彈窗出現', modalEl.style.display === 'flex');
check('顯示彈窗時文字正確', modalTextEl.innerText === '測試訊息');
check('顯示彈窗時還沒執行', !hasEmit('testAction'));
confirmInlineConfirm();
check('按確定後彈窗藏起來', modalEl.style.display === 'none');
check('按確定後執行傳進來的動作', hasEmit('testAction'));

reset();
showInlineConfirm('測試訊息', () => { emitted.push({ ev: 'testAction' }); });
cancelInlineConfirm();
check('按取消後彈窗藏起來', modalEl.style.display === 'none');
check('按取消後不執行', !hasEmit('testAction'));
confirmInlineConfirm();
check('取消後再按確定也不執行（狀態已清掉）', !hasEmit('testAction'));

reset();
showInlineConfirm('第一句', () => {});
showInlineConfirm('第二句', () => {});
check('第二次顯示會換文字', modalTextEl.innerText === '第二句');

reset();
showInlineConfirm('沒有動作', undefined);
confirmInlineConfirm();
check('沒傳動作時按確定不報錯', modalEl.style.display === 'none');

// ---- 投降 ----
reset();
currentRoomId = 'room1';
triggerSurrender();
check('投降時彈窗出現', modalEl.style.display === 'flex');
check('投降確認文字正確', modalTextEl.innerText === '確定要宣佈投降（認輸）嗎？');
check('投降按確定前還沒投降', !hasEmit('surrender'));
confirmInlineConfirm();
check('投降按確定後送出投降', hasEmit('surrender'));
check('投降按確定後彈窗藏起來', modalEl.style.display === 'none');

reset();
currentRoomId = 'room1';
triggerSurrender();
cancelInlineConfirm();
check('投降按取消後不投降', !hasEmit('surrender'));

reset();
currentRoomId = 'room1';
isGameOver = true;
triggerSurrender();
check('對局已結束時投降不顯示彈窗', modalEl.style.display === 'none');

reset();
isGameOver = false;
triggerSurrender();
check('沒有房間時投降不顯示彈窗', modalEl.style.display === 'none');

reset();
currentRoomId = 'room1';
socket = null;
triggerSurrender();
check('沒有 socket 時投降不顯示彈窗', modalEl.style.display === 'none');

// ---- 返回大廳（對局中） ----
reset();
myRole = 'p1';
currentRoomId = 'room1';
backToLobby();
check('對局中返回大廳時彈窗出現', modalEl.style.display === 'flex');
check('返回大廳確認文字正確', modalTextEl.innerText === '您正在對局中，返回大廳將視同投降認輸。確定要離開嗎？');
check('返回大廳按確定前還沒投降', !hasEmit('surrender'));
check('返回大廳按確定前還沒回大廳', lobbyEl.style.display === 'none');
confirmInlineConfirm();
check('返回大廳按確定後送出投降', hasEmit('surrender'));
check('返回大廳按確定後離開排隊', hasEmit('leaveMatchmaking'));
check('返回大廳按確定後回到大廳畫面', lobbyEl.style.display === 'block' && gameStageEl.style.display === 'none');
check('返回大廳按確定後請求歷史紀錄', hasEmit('requestHistory'));

reset();
myRole = 'p1';
currentRoomId = 'room1';
backToLobby();
cancelInlineConfirm();
check('對局中返回大廳按取消後不投降', !hasEmit('surrender'));
check('對局中返回大廳按取消後不回大廳', lobbyEl.style.display === 'none' && gameStageEl.style.display === 'block');

// ---- 返回大廳（觀戰中） ----
reset();
myRole = 'spectator';
currentRoomId = 'room1';
backToLobby();
check('觀戰返回大廳不顯示彈窗', modalEl.style.display === 'none');
check('觀戰返回大廳通知後端離開觀戰', hasEmit('leaveSpectating'));
check('觀戰返回大廳直接回到大廳畫面', lobbyEl.style.display === 'block');

// ---- 返回大廳（不在對局中） ----
reset();
backToLobby();
check('不在對局中返回大廳不顯示彈窗', modalEl.style.display === 'none');
check('不在對局中返回大廳直接回到大廳畫面', lobbyEl.style.display === 'block');

// ---- 返回大廳（對局已結束） ----
reset();
myRole = 'p1';
currentRoomId = 'room1';
isGameOver = true;
backToLobby();
check('對局已結束返回大廳不顯示彈窗', modalEl.style.display === 'none');
check('對局已結束返回大廳不送出投降', !hasEmit('surrender'));
check('對局已結束返回大廳直接回到大廳畫面', lobbyEl.style.display === 'block');

// ---- 刪除好友 ----
reset();
deleteFriend('friend1');
check('刪除好友時彈窗出現', modalEl.style.display === 'flex');
check('刪除好友確認文字正確', modalTextEl.innerText === '確定要刪除好友嗎？');
check('刪除好友按確定前還沒刪除', !hasEmit('friendDelete'));
confirmInlineConfirm();
check('刪除好友按確定後送出刪除', hasEmit('friendDelete'));
check('刪除好友送出的 friendId 正確', emitted.find(e => e.ev === 'friendDelete').payload.friendId === 'friend1');

reset();
deleteFriend('friend1');
cancelInlineConfirm();
check('刪除好友按取消後不刪除', !hasEmit('friendDelete'));

reset();
socket = null;
deleteFriend('friend1');
confirmInlineConfirm();
check('沒有 socket 時刪除好友不報錯、不送出', !hasEmit('friendDelete'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
