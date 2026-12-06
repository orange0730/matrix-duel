// tests/battle-report-rounds.test.js — 戰報每回合 AP 明細（製作人循環 18）
// 用法：node tests/battle-report-rounds.test.js（不需套件、不需啟動伺服器）
// 後端在每回合結算時記下雙方花掉的 AP（行動扣費與商店購買都算進該回合），
// 結算畫面的戰報下方用可收合區塊顯示明細，預設收合；沒有明細的舊戰報不顯示。
// 明細只寫數字，不做勝負歸因、不比較、不寫評語；明細加總要等於累計總數。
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

// 1. server 端：記錄點與回傳欄位
check('有 recordRoundApSpent 輔助函式', server.includes('function recordRoundApSpent(room, round, p1Cost, p2Cost)'));
check('行動結算處記每回合明細', server.includes('recordRoundApSpent(room, room.roundsCount || 0, p1Cost, p2Cost)'));
check('商店購買處記每回合明細', server.includes("recordRoundApSpent(room, room.roundsCount || 0,") &&
    server.includes("playerRole === 'p1' ? cost : 0"));
check('endGame 戰報帶 apSpentByRound', server.includes('battleReport.apSpentByRound = validRounds'));
check('歷史紀錄也存 apSpentByRound', server.includes('historyEntry.apSpentByRound ='));

// 2. recordRoundApSpent 行為：抽出函式直接跑
const helperStart = server.indexOf('function recordRoundApSpent');
const helperEnd = server.indexOf('function resolveGameLogic', helperStart);
eval(server.slice(helperStart, helperEnd));

let room = {};
recordRoundApSpent(room, 1, 2, 0);
check('第 1 回合記下行動花費', room.apSpentByRound.length === 1 &&
    room.apSpentByRound[0].round === 1 && room.apSpentByRound[0].p1 === 2 && room.apSpentByRound[0].p2 === 0);
recordRoundApSpent(room, 1, 0, 3);
check('同一回合商店購買累加進同一筆', room.apSpentByRound.length === 1 &&
    room.apSpentByRound[0].p1 === 2 && room.apSpentByRound[0].p2 === 3);
recordRoundApSpent(room, 2, 0, 0);
check('雙方都空過的回合也有紀錄', room.apSpentByRound.length === 2 &&
    room.apSpentByRound[1].round === 2 && room.apSpentByRound[1].p1 === 0 && room.apSpentByRound[1].p2 === 0);
recordRoundApSpent(room, 15, 6, 0);
check('第 15 回合商店購買算進第 15 回合', room.apSpentByRound.length === 3 &&
    room.apSpentByRound[2].round === 15 && room.apSpentByRound[2].p1 === 6);
recordRoundApSpent(room, 0, 5, 5);
recordRoundApSpent(room, NaN, 5, 5);
check('回合號無效時不記錄', room.apSpentByRound.length === 3);
recordRoundApSpent(null, 1, 5, 5);
check('room 為 null 時不報錯', true);

// 3. 前端：用假 DOM 執行 showGameOverModal
function makeEl() {
    return { innerText: '', innerHTML: '', className: '', style: {} };
}
const els = {
    'game-over-modal': makeEl(),
    'game-over-title': makeEl(),
    'game-over-body': makeEl(),
    'rematch-btn': makeEl(),
    'rematch-note': makeEl(),
};
global.document = { getElementById: (id) => els[id] || null };
const funcStart = script.indexOf('function showGameOverModal');
const funcEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', funcStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "match_abc";\nvar currentUser = { isGuest: true };\n' +
    'function resetRematchUI() {}\nfunction formatCoinsAwardedLine() { return \'\'; }\n' + script.slice(funcStart, funcEnd);
eval(extracted);

const report = {
    rounds: 2,
    apSpent: { p1: 8, p2: 3 },
    apSpentByRound: [
        { round: 1, p1: 2, p2: 0 },
        { round: 2, p1: 6, p2: 3 },
    ],
};
showGameOverModal('p1', '測試結束', 'log', 5, -3, report);
let body = els['game-over-body'].innerHTML;
check('戰報下方有每回合明細區塊', body.includes('<details class="battle-report-rounds">'));
check('明細預設收合（無 open 屬性）', body.includes('<details class="battle-report-rounds">') &&
    !body.includes('<details class="battle-report-rounds" open'));
check('明細顯示第 1 回合', body.includes('第 1 回合：藍方 2 AP、紅方 0 AP'));
check('明細顯示第 2 回合（含商店購買）', body.includes('第 2 回合：藍方 6 AP、紅方 3 AP'));
check('明細標題是每回合 AP 明細', body.includes('每回合 AP 明細'));
check('總數仍顯示', body.includes('藍方累計消耗 AP：8') && body.includes('紅方累計消耗 AP：3'));
const detailsBlock = body.split('<details class="battle-report-rounds">')[1] || '';
check('明細不做比較（無「較多」）', !detailsBlock.includes('較多'));
check('明細不顯示差值或百分比', !detailsBlock.includes('差') && !detailsBlock.includes('%'));

// 明細加總等於累計總數
const sumP1 = report.apSpentByRound.reduce((s, e) => s + e.p1, 0);
const sumP2 = report.apSpentByRound.reduce((s, e) => s + e.p2, 0);
check('明細加總等於累計總數', sumP1 === report.apSpent.p1 && sumP2 === report.apSpent.p2);

// 沒有明細的舊戰報不顯示明細區塊
showGameOverModal('p1', '測試結束', 'log', 0, 0, { rounds: 3, apSpent: { p1: 4, p2: 4 } });
body = els['game-over-body'].innerHTML;
check('沒有 apSpentByRound 時不顯示明細', !body.includes('battle-report-rounds'));
check('沒有明細時總數仍顯示', body.includes('藍方累計消耗 AP：4'));

showGameOverModal('p1', '測試結束', 'log', 0, 0, { rounds: 1, apSpent: { p1: 0, p2: 0 }, apSpentByRound: [] });
check('明細為空陣列時不顯示明細', !els['game-over-body'].innerHTML.includes('battle-report-rounds'));

// 亂序輸入照回合號排序，無效回合跳過
showGameOverModal('p1', '測試結束', 'log', 0, 0, {
    rounds: 3,
    apSpent: { p1: 5, p2: 5 },
    apSpentByRound: [
        { round: 3, p1: 3, p2: 1 },
        { round: 'x', p1: 9, p2: 9 },
        { round: 1, p1: 2, p2: 4 },
        { round: 2, p1: 0 },
    ],
});
body = els['game-over-body'].innerHTML;
check('亂序明細照回合號排序', body.indexOf('第 1 回合') < body.indexOf('第 3 回合'));
check('無效回合跳過不顯示', !body.includes('9 AP') && body.includes('第 3 回合：藍方 3 AP、紅方 1 AP'));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail === 0 ? 0 : 1);
