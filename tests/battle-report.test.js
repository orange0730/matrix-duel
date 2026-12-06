// tests/battle-report.test.js — 戰後客觀戰報（v1.06，提案 3）
// 用法：node tests/battle-report.test.js（不需套件、不需啟動伺服器）
// 只顯示可算出的事實：總回合數、藍方與紅方各自累計消耗 AP（行動＋商店購買）。
// 不做勝負歸因、不比較、不顯示差值或百分比；battleReport 缺失時整塊不顯示。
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

// 1. server 端：累計點與回傳欄位
check('行動結算處累加 AP', server.includes('room.apSpent.p1 += p1Cost') && server.includes('room.apSpent.p2 += p2Cost'));
check('商店購買成功處累加 AP', server.includes('room.apSpent[playerRole] += cost'));
check('endGame 回傳 battleReport', server.includes('battleReport') && server.includes('rounds: room.roundsCount || 0'));
check('battleReport 含雙方 apSpent', server.includes('p1: room.apSpent ? room.apSpent.p1 || 0 : 0'));
check('歷史紀錄也存 apSpent', server.includes('apSpent: room.apSpent ?'));
check('roundResolved 結算時帶 battleReport 給前端', script.includes('result.battleReport'));

// 2. 前端：用假 DOM 執行 showGameOverModal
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

showGameOverModal('p1', '測試結束', 'log', 5, -3, { rounds: 7, apSpent: { p1: 12, p2: 9 } });
const body = els['game-over-body'].innerHTML;
check('戰報顯示總回合數', body.includes('總回合數：7 回合'));
check('戰報顯示藍方累計 AP', body.includes('藍方累計消耗 AP：12'));
check('戰報顯示紅方累計消耗 AP', body.includes('紅方累計消耗 AP：9'));
check('戰報標題寫僅統計', body.includes('客觀戰報（僅統計）'));
const reportBox = body.split('battle-report-box')[1] || '';
check('戰報不做比較（無「較多」）', !reportBox.includes('較多'));
check('戰報不顯示差值或百分比', !reportBox.includes('差') && !reportBox.includes('%'));

// battleReport 缺失時整塊不顯示
showGameOverModal('p2', '測試結束', 'log', 0, 0, null);
check('battleReport 為 null 時不顯示戰報', !els['game-over-body'].innerHTML.includes('battle-report-box'));
showGameOverModal('draw', '測試結束', 'log', 0, 0, undefined);
check('battleReport 為 undefined 時不顯示戰報', !els['game-over-body'].innerHTML.includes('battle-report-box'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
