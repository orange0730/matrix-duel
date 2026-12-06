// tests/disconnect-grace.test.js — 斷線寬限 30 秒（製作人循環 7）
// 用法：node tests/disconnect-grace.test.js（不需套件、不需啟動伺服器）
// 規則：玩家斷線先不結算，給 30 秒寬限等重連；回來就回到同一局繼續打；
// 30 秒內沒回來才按原本的斷線規則結算。觀戰者斷線不觸發寬限；
// 寬限期間對手看得到等待重連倒數；計時器在結算、重連後清除，不殘留觸發。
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

function slice(src, start, end) {
    const i = src.indexOf(start);
    const j = src.indexOf(end, i);
    return src.slice(i, j);
}

// ---------- 1. 靜態檢查：後端 ----------
check('斷線寬限為 30 秒', server.includes('const DISCONNECT_GRACE_MS = 30000'));
check('身份驗證讀取前端 guestId', server.includes('normalizeGuestId(socket.handshake.auth?.guestId)'));
check('訪客識別用 guest: 前綴', server.includes('`guest:${authGuestId}`'));
check('斷線處理改走寬限而非立即結算', (() => {
    const block = slice(server, "socket.on('disconnect', () => {", 'broadcastOnlineCount();\n    });');
    return block.includes('startDisconnectGrace(room, role, userId') &&
        !block.includes('endGame(roomId, logMsg, endReason, winnerKey);');
})());
check('寬限開始時通知仍在線的真人對手', server.includes("opp.emit('opponentDisconnected'"));
check('寬限逾時按原本斷線規則結算', server.includes('function settleDisconnect(roomId, role)') &&
    server.includes("const endReason = `${loserRole}斷線`;"));
check('連線進來時嘗試回到同一局', server.includes('tryRejoinGame(socket);'));
check('endGame 清除寬限計時器', (() => {
    const i = server.indexOf('async function endGame(');
    return server.slice(i, i + 600).includes('clearDisconnectGrace(room);');
})());
check('回合計時器在寬限中不啟動', (() => {
    const i = server.indexOf('function startRoomTimer(roomId) {');
    return server.slice(i, i + 120).includes('room.grace');
})());
check('回合計時器逾時回呼在寬限中不判輸贏', (() => {
    const i = server.indexOf('function handleRoomTimeout(roomId) {');
    return server.slice(i, i + 200).includes('if (room.grace) return;');
})());
check('商店計時器在寬限中不啟動', (() => {
    const i = server.indexOf('function startShopTimer(roomId');
    return server.slice(i, i + 120).includes('room.grace');
})());
check('觀戰者斷線仍只移除觀戰名單', (() => {
    const block = slice(server, "socket.on('disconnect', () => {", 'broadcastOnlineCount();\n    });');
    return block.includes('room.spectators = room.spectators.filter(id => id !== socket.id);');
})());
check('無對手時斷線仍直接刪除房間', (() => {
    const block = slice(server, "socket.on('disconnect', () => {", 'broadcastOnlineCount();\n    });');
    return block.includes('if (!room.p2) {') && block.includes('delete rooms[roomId];');
})());

// ---------- 2. 功能檢查：後端寬限函式 ----------
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
let capturedTimer = null;
let clearedIds = [];
global.setTimeout = (fn, ms) => { capturedTimer = { fn, ms }; return 999; };
global.clearTimeout = (id) => { clearedIds.push(id); };

const graceBlock = slice(server, '// 斷線寬限：玩家斷線先不等結算', 'function startRoomTimer(roomId) {');
const buildGrace = new Function('rooms', 'io', 'endGame', 'startRoomTimer', 'startShopTimer', 'handleShopTimeout',
    graceBlock + '\nreturn { DISCONNECT_GRACE_MS, normalizeGuestId, clearDisconnectGrace, startDisconnectGrace, pickRejoinRole, settleDisconnect, rejoinRoom, tryRejoinGame };');

let endGameCalls = [];
let roomTimerCalls = [];
let shopTimerCalls = [];
let shopTimeoutCalls = [];
const fakeTimers = {
    startRoomTimer: (id) => { roomTimerCalls.push(id); },
    startShopTimer: (id, ms) => { shopTimerCalls.push({ id, ms }); },
    handleShopTimeout: (id) => { shopTimeoutCalls.push(id); },
};
let rooms = {};
const fakeIo = { sockets: { sockets: new Map() } };
const fns = buildGrace(rooms, fakeIo, (...args) => { endGameCalls.push(args); },
    fakeTimers.startRoomTimer, fakeTimers.startShopTimer, fakeTimers.handleShopTimeout);

check('DISCONNECT_GRACE_MS 值為 30000', fns.DISCONNECT_GRACE_MS === 30000);

// normalizeGuestId
check('合法 guestId 通過', fns.normalizeGuestId('abc123') === 'abc123');
check('含底線連字號的 guestId 通過', fns.normalizeGuestId('A-b_9x') === 'A-b_9x');
check('過短的 guestId 不通過', fns.normalizeGuestId('ab') === null);
check('過長的 guestId 不通過', fns.normalizeGuestId('a'.repeat(65)) === null);
check('含空白或符號的 guestId 不通過', fns.normalizeGuestId('bad id!') === null);
check('非字串的 guestId 不通過', fns.normalizeGuestId(123) === null && fns.normalizeGuestId(null) === null);
check('前後空白會被去掉', fns.normalizeGuestId('  abc123  ') === 'abc123');

// pickRejoinRole
const grace = { userIds: { p1: 'guest:aaa', p2: 'user-xyz' } };
check('認得 p1 的使用者識別', fns.pickRejoinRole(grace, 'guest:aaa') === 'p1');
check('認得 p2 的使用者識別', fns.pickRejoinRole(grace, 'user-xyz') === 'p2');
check('不認得的使用者識別回傳 null', fns.pickRejoinRole(grace, 'guest:zzz') === null);
check('寬限不存在或識別為空回傳 null', fns.pickRejoinRole(null, 'guest:aaa') === null &&
    fns.pickRejoinRole(grace, null) === null);

// startDisconnectGrace：暫停計時、排程 30 秒
const room1 = {
    timerId: 111, shopTimerId: 222, shopEndTime: Date.now() + 20000,
    gameState: { isShopPhase: false }, battleLogs: [], roundsCount: 3,
};
clearedIds = [];
let expired = false;
fns.startDisconnectGrace(room1, 'p1', 'guest:aaa', () => { expired = true; });
check('寬限開始清除回合計時器', room1.timerId === null && clearedIds.includes(111));
check('寬限開始清除商店計時器並記下剩餘時間', room1.shopTimerId === null && clearedIds.includes(222) &&
    room1.shopRemainingMs > 15000 && room1.shopRemainingMs <= 20000);
check('寬限排程為 30000 毫秒', capturedTimer && capturedTimer.ms === 30000);
check('寬限記錄斷線方與識別', room1.grace.firstRole === 'p1' && room1.grace.userIds.p1 === 'guest:aaa');
check('寬限結束時間約為 30 秒後', room1.grace.endsAt - Date.now() > 25000 && room1.grace.endsAt - Date.now() <= 30000);
capturedTimer.fn();
check('寬限逾時回呼會觸發', expired === true);

// clearDisconnectGrace
clearedIds = [];
fns.clearDisconnectGrace(room1);
check('清除寬限會清除計時器並清空狀態', room1.grace === null && clearedIds.includes(999));

// settleDisconnect：按原本規則結算
rooms = { r1: { grace: { timerId: 999 }, battleLogs: [], roundsCount: 2 } };
endGameCalls = [];
const fns2 = buildGrace(rooms, fakeIo, (...args) => { endGameCalls.push(args); },
    fakeTimers.startRoomTimer, fakeTimers.startShopTimer, fakeTimers.handleShopTimeout);
clearedIds = [];
fns2.settleDisconnect('r1', 'p1');
check('逾時結算前清除寬限計時器', clearedIds.includes(999) && rooms.r1.grace === null);
check('逾時結算回合數加一', rooms.r1.roundsCount === 3);
check('逾時結算日誌記載斷線', rooms.r1.battleLogs.join('').includes('藍方與伺服器斷開連線'));
check('逾時結算判對方獲勝', endGameCalls.length === 1 && endGameCalls[0][3] === 'p2' &&
    endGameCalls[0][2] === '藍方斷線');
fns2.settleDisconnect('no-such-room', 'p1');
check('房間已不存在時結算不報錯', endGameCalls.length === 1);

// rejoinRoom：回到同一局
rooms = {};
const joined = [];
const emitted = [];
const newSocket = {
    id: 'new-socket',
    join: (id) => { joined.push(id); },
    emit: (ev, data) => { emitted.push({ ev, data }); },
};
const oppEmitted = [];
fakeIo.sockets.sockets.set('opp-socket', { user: { username: '對手', avatarUrl: '', mmr: 950 }, emit: (ev, data) => { oppEmitted.push({ ev, data }); } });
const room2 = {
    grace: { timerId: 999, userIds: { p1: 'guest:aaa' } },
    p1: 'old-socket', p2: 'opp-socket',
    p1Name: '訪客-aaa', p2Name: '對手',
    gameState: { isShopPhase: false, p1: { ap: 4 }, p2: { ap: 4 } },
    battleLogs: [], roundsCount: 5,
};
roomTimerCalls = [];
clearedIds = [];
const fns3 = buildGrace(rooms, fakeIo, (...args) => { endGameCalls.push(args); },
    fakeTimers.startRoomTimer, fakeTimers.startShopTimer, fakeTimers.handleShopTimeout);
fns3.rejoinRoom(fakeIo, room2, 'match_1', 'p1', newSocket, fakeTimers);
check('重連後位置換成新的 socket', room2.p1 === 'new-socket');
check('重連後加入房間', joined.includes('match_1'));
check('重連後清除寬限計時器', room2.grace === null && clearedIds.includes(999));
check('重連後重新啟動回合計時器', roomTimerCalls.includes('match_1'));
check('重連後收到同一局的 gameStart', emitted.some((e) => e.ev === 'gameStart' &&
    e.data.roomId === 'match_1' && e.data.role === 'p1' && e.data.state === room2.gameState));
check('重連後通知對手', oppEmitted.some((e) => e.ev === 'opponentReconnected' && e.data.role === 'p1'));

// rejoinRoom：商店階段用剩餘時間重啟商店計時
const room3 = {
    grace: { timerId: 999, userIds: { p2: 'user-xyz' } },
    p1: 'opp-socket', p2: 'old-socket',
    p1Name: '對手', p2Name: '會員',
    gameState: { isShopPhase: true, p1: { ap: 4 }, p2: { ap: 4 } },
    shopRemainingMs: 12000, battleLogs: [], roundsCount: 15,
};
shopTimerCalls = [];
shopTimeoutCalls = [];
roomTimerCalls = [];
fns3.rejoinRoom(fakeIo, room3, 'match_2', 'p2', newSocket, fakeTimers);
check('商店階段重連用剩餘時間重啟商店計時', shopTimerCalls.some((c) => c.id === 'match_2' && c.ms === 12000));
check('商店階段重連不重啟回合計時器', roomTimerCalls.length === 0);
room3.grace = { timerId: 999, userIds: { p2: 'user-xyz' } };
room3.shopRemainingMs = 0;
shopTimerCalls = [];
shopTimeoutCalls = [];
fns3.rejoinRoom(fakeIo, room3, 'match_2', 'p2', newSocket, fakeTimers);
check('商店剩餘時間為零時直接走商店逾時', shopTimeoutCalls.includes('match_2'));

// tryRejoinGame
rooms = {
    match_9: {
        grace: { timerId: 999, userIds: { p1: 'guest:aaa' }, endsAt: Date.now() + 10000, firstRole: 'p1' },
        p1: 'old-socket', p2: 'opp-socket',
        p1Name: '訪客-aaa', p2Name: '對手',
        gameState: { isShopPhase: false }, battleLogs: [], roundsCount: 1,
    },
};
fakeIo.sockets.sockets.delete('old-socket');
const emitted2 = [];
const returningSocket = {
    id: 'new-socket', user: { id: 'guest:aaa' },
    join: () => {}, emit: (ev, data) => { emitted2.push({ ev, data }); },
};
const fns4 = buildGrace(rooms, fakeIo, (...args) => { endGameCalls.push(args); },
    fakeTimers.startRoomTimer, fakeTimers.startShopTimer, fakeTimers.handleShopTimeout);
fns4.tryRejoinGame(returningSocket);
check('寬限內回連會回到同一局', emitted2.some((e) => e.ev === 'gameStart' && e.data.roomId === 'match_9'));
check('回連後房間位置已換新 socket', rooms.match_9.p1 === 'new-socket');

// 不同使用者不會被接回別人的局
rooms.match_9.grace = { timerId: 999, userIds: { p1: 'guest:aaa' }, endsAt: Date.now() + 10000, firstRole: 'p1' };
rooms.match_9.p1 = 'old-socket';
const emitted3 = [];
const strangerSocket = {
    id: 'other-socket', user: { id: 'guest:zzz' },
    join: () => {}, emit: (ev, data) => { emitted3.push({ ev, data }); },
};
fns4.tryRejoinGame(strangerSocket);
check('陌生使用者不會被接回別人的局', emitted3.length === 0);

// 該位置已有 live 連線時不搶
fakeIo.sockets.sockets.set('old-socket', { user: { id: 'guest:aaa' } });
const emitted4 = [];
const dupSocket = {
    id: 'dup-socket', user: { id: 'guest:aaa' },
    join: () => {}, emit: (ev, data) => { emitted4.push({ ev, data }); },
};
fns4.tryRejoinGame(dupSocket);
check('位置已有 live 連線時不搶', emitted4.length === 0);
fakeIo.sockets.sockets.delete('old-socket');

global.setTimeout = realSetTimeout;
global.clearTimeout = realClearTimeout;

// ---------- 3. 靜態檢查：前端 ----------
check('前端產生並保存持久訪客識別', script.includes("localStorage.getItem('matrix-duel-guest-id')") &&
    script.includes("localStorage.setItem('matrix-duel-guest-id'"));
check('前端連線時帶上 guestId', script.includes('guestId: getGuestId()'));
check('前端監聽對方斷線', script.includes("socket.on('opponentDisconnected'"));
check('前端監聽對方回來', script.includes("socket.on('opponentReconnected'"));
check('前端顯示對方斷線等待重連倒數', script.includes('對方已斷線，等待重連（剩餘 ${left} 秒）'));
check('對方回來後恢復行動提示', script.includes('對方已回來，請選擇本回合行動'));
check('自己斷線時提示重新連線', script.includes('連線中斷，嘗試重新連線'));
check('結算與開局時清除斷線倒數', script.includes('clearOpponentGraceDisplay();'));
const newClientText = (script.match(/對方已斷線，等待重連（剩餘 \$\{left\} 秒）/) || [''])[0] +
    (script.match(/對方已回來，請選擇本回合行動/) || [''])[0] +
    (script.match(/連線中斷，嘗試重新連線…/) || [''])[0];
check('新增的前端提示文字不含 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(newClientText));

// ---------- 4. 功能檢查：前端倒數顯示 ----------
const realSetInterval = global.setInterval;
const realClearInterval = global.clearInterval;
const realDateNow = Date.now;
let fakeNow = 1000000;
Date.now = () => fakeNow;
let capturedInterval = null;
let clearedIntervals = [];
global.setInterval = (fn, ms) => { capturedInterval = { fn, ms }; return 888; };
global.clearInterval = (id) => { clearedIntervals.push(id); };

const statusEl = { innerText: '', style: {} };
const fakeDocument = { getElementById: (id) => (id === 'action-status' ? statusEl : null) };
const displaySlice = slice(script, '// 對方斷線寬限：顯示等待重連倒數', 'function bindSocketEvents() {');
const buildDisplay = new Function('document',
    displaySlice +
    '\nreturn { showOpponentDisconnected, clearOpponentGraceDisplay };');
const disp = buildDisplay(fakeDocument);
disp.showOpponentDisconnected(fakeNow + 30000);
check('倒數顯示剩餘 30 秒', statusEl.innerText === '對方已斷線，等待重連（剩餘 30 秒）');
check('倒數以 500 毫秒更新', capturedInterval && capturedInterval.ms === 500);
fakeNow += 25000;
capturedInterval.fn();
check('25 秒後倒數顯示剩餘 5 秒', statusEl.innerText === '對方已斷線，等待重連（剩餘 5 秒）');
fakeNow += 5000;
capturedInterval.fn();
check('倒數歸零時停止更新', clearedIntervals.includes(888));
disp.clearOpponentGraceDisplay();
check('清除顯示不會重複清除已清的 interval', clearedIntervals.filter((id) => id === 888).length === 1);

global.setInterval = realSetInterval;
global.clearInterval = realClearInterval;
Date.now = realDateNow;

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
