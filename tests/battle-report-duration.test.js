// tests/battle-report-duration.test.js — 戰報加對局用時（製作人循環 24）
// 用法：node tests/battle-report-duration.test.js（不需套件、不需啟動伺服器）
// 後端在 endGame 用結束時間減 startedAt 算出對局用時（秒），放進 battleReport
// 的 durationSeconds，歷史紀錄也存一份；前端結算畫面的戰報區塊加一行
// 「對局用時：X 分 Y 秒」，不到一分鐘寫秒，超過一小時再加小時。
// 沒有 startedAt 的舊對局不帶用時，戰報不顯示用時、不顯示 0。
// 用時只寫數字，不做勝負歸因、不比較、不寫評語；複製戰報文字維持只有總數。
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

// 1. server 端：輔助函式、回傳欄位、歷史紀錄
check('有 computeGameDurationSeconds 輔助函式',
    server.includes('function computeGameDurationSeconds(startedAt, nowMs)'));
check('endGame 戰報帶 durationSeconds',
    server.includes('battleReport.durationSeconds = durationSeconds'));
check('endGame 用 startedAt 算用時',
    server.includes('computeGameDurationSeconds(room.startedAt, Date.now())'));
check('歷史紀錄也存 durationSeconds',
    server.includes('historyEntry.durationSeconds = room.durationSeconds'));

// 2. computeGameDurationSeconds 行為：抽出函式直接跑
const helperStart = server.indexOf('function computeGameDurationSeconds');
const helperEnd = server.indexOf('function recordRoundApSpent', helperStart);
eval(server.slice(helperStart, helperEnd));

check('45 秒算 45', computeGameDurationSeconds(1000000, 1045000) === 45);
check('90 秒算 90（顯示時才換成分秒）', computeGameDurationSeconds(1000000, 1090000) === 90);
check('3661 秒算 3661（顯示時才換成時分秒）', computeGameDurationSeconds(1000000, 4661000) === 3661);
check('毫秒以下無條件捨去', computeGameDurationSeconds(1000000, 1045999) === 45);
check('沒有 startedAt 回傳 null', computeGameDurationSeconds(undefined, 1045000) === null);
check('startedAt 不是數字回傳 null', computeGameDurationSeconds('x', 1045000) === null);
check('startedAt 在未來算 0，不出現負數', computeGameDurationSeconds(2000000, 1000000) === 0);
check('nowMs 不合法回傳 null', computeGameDurationSeconds(1000000, NaN) === null);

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

// formatGameDuration 在 showGameOverModal 之後定義，同一段抽出範圍內有它
check('有 formatGameDuration 輔助函式', typeof formatGameDuration === 'function');
check('不到一分鐘寫秒', formatGameDuration(45) === '45 秒');
check('剛好一分鐘寫分秒', formatGameDuration(60) === '1 分 0 秒');
check('90 秒寫 1 分 30 秒', formatGameDuration(90) === '1 分 30 秒');
check('超過一小時加小時', formatGameDuration(3661) === '1 小時 1 分 1 秒');
check('剛好一小時寫 1 小時 0 分 0 秒', formatGameDuration(3600) === '1 小時 0 分 0 秒');
check('小數秒數先捨去', formatGameDuration(45.9) === '45 秒');
check('不是數字不顯示', formatGameDuration(undefined) === '' && formatGameDuration('x') === '');
check('負數不顯示', formatGameDuration(-5) === '');

showGameOverModal('p1', '測試結束', 'log', 0, 0,
    { rounds: 2, apSpent: { p1: 2, p2: 3 }, durationSeconds: 45 });
let body = els['game-over-body'].innerHTML;
check('戰報顯示對局用時 45 秒', body.includes('對局用時：45 秒'));
check('總數仍顯示', body.includes('藍方累計消耗 AP：2') && body.includes('紅方累計消耗 AP：3'));

showGameOverModal('p1', '測試結束', 'log', 0, 0,
    { rounds: 2, apSpent: { p1: 2, p2: 3 }, durationSeconds: 90 });
check('戰報顯示對局用時 1 分 30 秒', els['game-over-body'].innerHTML.includes('對局用時：1 分 30 秒'));

showGameOverModal('p1', '測試結束', 'log', 0, 0,
    { rounds: 2, apSpent: { p1: 2, p2: 3 }, durationSeconds: 3661 });
check('戰報顯示對局用時 1 小時 1 分 1 秒',
    els['game-over-body'].innerHTML.includes('對局用時：1 小時 1 分 1 秒'));

// 沒有 durationSeconds 的舊戰報：不顯示用時、不顯示 0
showGameOverModal('p1', '測試結束', 'log', 0, 0, { rounds: 3, apSpent: { p1: 4, p2: 4 } });
body = els['game-over-body'].innerHTML;
check('沒有 durationSeconds 時不顯示用時', !body.includes('對局用時'));
check('沒有用時也不顯示 0 秒', !body.includes('0 秒'));
check('沒有用時總數仍顯示', body.includes('藍方累計消耗 AP：4'));

showGameOverModal('p1', '測試結束', 'log', 0, 0,
    { rounds: 3, apSpent: { p1: 4, p2: 4 }, durationSeconds: 'x' });
check('durationSeconds 不是數字時不顯示用時', !els['game-over-body'].innerHTML.includes('對局用時'));

// 複製戰報文字維持只有總數：抽出 formatBattleReportText 驗證
const textStart = script.indexOf('function formatBattleReportText');
const textEnd = script.indexOf('// 複製戰報到剪貼簿', textStart);
eval(script.slice(textStart, textEnd));
const copied = formatBattleReportText({
    rounds: 2, apSpent: { p1: 2, p2: 3 }, durationSeconds: 90,
});
check('複製文字有總回合數與雙方 AP',
    copied.includes('總回合數：2 回合') &&
    copied.includes('藍方累計消耗 AP：2') &&
    copied.includes('紅方累計消耗 AP：3'));
check('複製文字不含用時', !copied.includes('對局用時') && !copied.includes('90'));
check('複製文字沒有比較或評語字眼',
    !copied.includes('較') && !copied.includes('贏') && !copied.includes('輸') && !copied.includes('快'));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail === 0 ? 0 : 1);
