// tests/gameover-lineups.test.js — 結算畫面顯示雙方陣容（製作人循環 28）
// 用法：node tests/gameover-lineups.test.js（不需套件、不需啟動伺服器）
// 後端在 endGame 從結算時的 gameState 取雙方兵種，放進 battleReport 的 lineups；
// 前端結算畫面的戰報區塊在雙方 AP 下面加兩行「藍方陣容：X、Y」「紅方陣容：X、Y」。
// 陣容是公開資訊，對局中棋盤上本來就看得到；只寫兵種名稱，不做勝負歸因、
// 不比較、不寫評語。沒有陣容資料時不顯示陣容行，不顯示未知或 undefined。
// 複製戰報文字維持只有總數。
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

// 1. server 端：輔助函式與 endGame 接線
check('有 getRoomLineups 輔助函式',
    server.includes('function getRoomLineups(gameState)'));
check('endGame 戰報帶 lineups',
    server.includes('battleReport.lineups = lineups'));
check('endGame 從 gameState 取陣容',
    server.includes('getRoomLineups(room.gameState)'));

// 2. getRoomLineups 行為：抽出函式直接跑
const helperStart = server.indexOf("const LINEUP_PIECE_TYPES");
const helperEnd = server.indexOf('// 客觀戰報每回合明細', helperStart);
eval(server.slice(helperStart, helperEnd));

function fullState() {
    return {
        p1: { piece1: { type: 'assault' }, piece2: { type: 'defense' } },
        p2: { piece1: { type: 'assassin' }, piece2: { type: 'disrupter' } }
    };
}
let got = getRoomLineups(fullState());
check('完整 gameState 回傳雙方陣容',
    got && got.p1.join(',') === 'assault,defense' && got.p2.join(',') === 'assassin,disrupter');
check('沒有 gameState 回傳 null', getRoomLineups(null) === null);
check('缺 p2 回傳 null', getRoomLineups({ p1: fullState().p1 }) === null);
check('缺一個兵種回傳 null',
    getRoomLineups({ p1: { piece1: { type: 'assault' } }, p2: fullState().p2 }) === null);
check('兵種不在六種內回傳 null',
    getRoomLineups({ p1: { piece1: { type: 'assault' }, piece2: { type: 'king' } }, p2: fullState().p2 }) === null);
check('兵種不是字串回傳 null',
    getRoomLineups({ p1: { piece1: { type: 'assault' }, piece2: { type: 3 } }, p2: fullState().p2 }) === null);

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
// getChineseName 定義在抽出範圍之後，另外抽出來
const nameStart = script.indexOf('function getChineseName');
const nameEnd = script.indexOf('const RECOMMENDED_LINEUPS', nameStart);
eval(script.slice(nameStart, nameEnd));

const funcStart = script.indexOf('function showGameOverModal');
const funcEnd = script.indexOf('// ---- 全新兵種輔助函式 ----', funcStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "match_abc";\nvar currentUser = { isGuest: true };\n' +
    'function resetRematchUI() {}\nfunction formatCoinsAwardedLine() { return \'\'; }\n' + script.slice(funcStart, funcEnd);
eval(extracted);

check('有 formatGameOverLineups 輔助函式', typeof formatGameOverLineups === 'function');
check('六種兵種名稱正確',
    getChineseName('assault') === '突擊兵' && getChineseName('defense') === '防禦兵' &&
    getChineseName('assassin') === '影曜刺客' && getChineseName('bastion') === '鋼鐵堡壘' &&
    getChineseName('disrupter') === '時空干擾者' && getChineseName('specter') === '幽隱行者');
check('雙方陣容顯示中文名稱',
    formatGameOverLineups({ lineups: { p1: ['assault', 'defense'], p2: ['assassin', 'disrupter'] } }) ===
    '<p>藍方陣容：突擊兵、防禦兵</p><p>紅方陣容：影曜刺客、時空干擾者</p>');
check('全部六種兵種都顯示得出來',
    formatGameOverLineups({ lineups: { p1: ['bastion', 'specter'], p2: ['assault', 'defense'] } })
        .includes('鋼鐵堡壘、幽隱行者'));
check('沒有 lineups 回傳空字串', formatGameOverLineups({ rounds: 2 }) === '');
check('lineups 只有一邊回傳空字串',
    formatGameOverLineups({ lineups: { p1: ['assault', 'defense'] } }) === '');
check('陣容只有一個兵種回傳空字串',
    formatGameOverLineups({ lineups: { p1: ['assault'], p2: ['assassin', 'disrupter'] } }) === '');
check('兵種不合法回傳空字串',
    formatGameOverLineups({ lineups: { p1: ['assault', 'king'], p2: ['assassin', 'disrupter'] } }) === '');
check('陣容行沒有比較或評語字眼',
    !formatGameOverLineups({ lineups: { p1: ['assault', 'defense'], p2: ['assassin', 'disrupter'] } })
        .match(/較|贏|輸|克制|強|弱/));

const report = {
    rounds: 3,
    apSpent: { p1: 5, p2: 4 },
    lineups: { p1: ['assault', 'defense'], p2: ['assassin', 'disrupter'] }
};
showGameOverModal('p1', '測試結束', 'log', 0, 0, report);
let body = els['game-over-body'].innerHTML;
check('結算畫面顯示藍方陣容', body.includes('藍方陣容：突擊兵、防禦兵'));
check('結算畫面顯示紅方陣容', body.includes('紅方陣容：影曜刺客、時空干擾者'));
check('陣容行在 AP 行之後', body.indexOf('藍方陣容') > body.indexOf('藍方累計消耗 AP'));
check('總數仍顯示', body.includes('藍方累計消耗 AP：5') && body.includes('紅方累計消耗 AP：4'));

// 沒有 lineups 的舊戰報：不顯示陣容行，不顯示未知或 undefined
showGameOverModal('p1', '測試結束', 'log', 0, 0, { rounds: 3, apSpent: { p1: 4, p2: 4 } });
body = els['game-over-body'].innerHTML;
check('沒有 lineups 時不顯示陣容', !body.includes('陣容'));
check('沒有陣容也不顯示未知或 undefined',
    !body.includes('未知') && !body.includes('undefined'));
check('沒有陣容總數仍顯示', body.includes('藍方累計消耗 AP：4'));

// 陣容只有一邊：整塊不顯示
showGameOverModal('p1', '測試結束', 'log', 0, 0,
    { rounds: 3, apSpent: { p1: 4, p2: 4 }, lineups: { p1: ['assault', 'defense'] } });
check('陣容只有一邊時不顯示陣容',
    !els['game-over-body'].innerHTML.includes('陣容'));

// 觀戰者結算也看得到陣容
myRole = 'spectator';
showGameOverModal('p2', '測試結束', 'log', 0, 0, report);
body = els['game-over-body'].innerHTML;
check('觀戰者結算顯示雙方陣容',
    body.includes('藍方陣容：突擊兵、防禦兵') && body.includes('紅方陣容：影曜刺客、時空干擾者'));
myRole = 'p1';

// 複製戰報文字維持只有總數：抽出 formatBattleReportText 驗證
const textStart = script.indexOf('function formatBattleReportText');
const textEnd = script.indexOf('// 複製戰報到剪貼簿', textStart);
eval(script.slice(textStart, textEnd));
const copied = formatBattleReportText(report);
check('複製文字有總回合數與雙方 AP',
    copied.includes('總回合數：3 回合') &&
    copied.includes('藍方累計消耗 AP：5') &&
    copied.includes('紅方累計消耗 AP：4'));
check('複製文字不含陣容', !copied.includes('陣容') && !copied.includes('突擊兵'));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail === 0 ? 0 : 1);
