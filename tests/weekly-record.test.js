// tests/weekly-record.test.js — 本週對局加勝敗（製作人循環 34）
// 用法：node tests/weekly-record.test.js（不需套件、不需啟動伺服器）
// 勝負從歷史紀錄的 winner 欄位判（'p1' / 'p2' / 'draw'），winner 缺失或
// 不合法的那局只算局數、不算進勝敗。沿用循環 33 的本週計算（星期一到
// 星期日、p1 或 p2 是我的局），後端沒動。只寫數字，不寫勝負歸因、
// 不比較、不寫評語。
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

// 假 DOM
function makeEl() {
    return { innerText: '', innerHTML: '', className: '', style: {} };
}
const els = { 'weekly-games': makeEl() };
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
};

// 抽出本週對局那段程式（從標記註解到結算畫面函式）
const blockStart = script.indexOf('// ---- 本週對局數');
const blockEnd = script.indexOf('function showGameOverModal', blockStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "match_123";\n' +
    'var currentUser = null;\nvar socket = null;\nvar localHistory = [];\n' +
    script.slice(blockStart, blockEnd);
eval(extracted);

function iso(y, m, d, h = 12, min = 0) {
    return new Date(y, m, d, h, min).toISOString();
}
const ME = '東橙';
const OTHER = '別人';
function game(dateIso, p1, p2, winner) {
    const e = { gameId: 'g' + Math.random(), date: dateIso, p1: p1 || ME, p2: p2 || OTHER };
    if (winner !== undefined) e.winner = winner;
    return e;
}

// 2026-12-07 是星期一，本週是 12/07（一）到 12/13（日）
const wed = new Date(2026, 11, 9, 12, 0); // 星期三
currentUser = { username: ME };
socket = { id: 'zzzzzz000000' };

// 1. 勝敗平手計算：我是藍方、我是紅方都正確
const recordGames = [
    game(iso(2026, 11, 7, 10), ME, OTHER, 'p1'),  // 我是藍方，藍方贏，我勝
    game(iso(2026, 11, 8, 10), OTHER, ME, 'p2'),  // 我是紅方，紅方贏，我勝
    game(iso(2026, 11, 8, 11), ME, OTHER, 'p2'),  // 我是藍方，紅方贏，我敗
    game(iso(2026, 11, 9, 10), OTHER, ME, 'p1'),  // 我是紅方，藍方贏，我敗
    game(iso(2026, 11, 9, 11), ME, OTHER, 'draw'), // 平手
];
const r1 = countWeeklyRecord(recordGames, ME, wed);
check('5 局：勝 2、敗 2、平手 1', r1.games === 5 && r1.wins === 2 && r1.losses === 2 && r1.draws === 1);
check('勝敗平手加總等於局數', r1.wins + r1.losses + r1.draws === r1.games);

// 2. 平手只算平手，不算勝敗
const drawOnly = [game(iso(2026, 11, 8, 10), ME, OTHER, 'draw')];
const r2 = countWeeklyRecord(drawOnly, ME, wed);
check('平手一局：勝 0、敗 0、平手 1', r2.games === 1 && r2.wins === 0 && r2.losses === 0 && r2.draws === 1);

// 3. winner 缺失或不合法：只算局數
const unknownGames = [
    game(iso(2026, 11, 8, 10), ME, OTHER),              // 沒有 winner 欄位
    game(iso(2026, 11, 8, 11), ME, OTHER, null),         // winner 是 null
    game(iso(2026, 11, 8, 12), ME, OTHER, 'win'),        // winner 是不合法的字串
    game(iso(2026, 11, 8, 13), ME, OTHER, 'p1'),         // 這局判得出來，我勝
];
const r3 = countWeeklyRecord(unknownGames, ME, wed);
check('判不出勝負的局只算局數', r3.games === 4 && r3.wins === 1 && r3.losses === 0 && r3.draws === 0);

// 4. 別人的局、上週的局不算
const mixedGames = [
    game(iso(2026, 11, 8, 10), OTHER, '第三人', 'p1'),   // 別人的局
    game(iso(2026, 11, 8, 11), '第三人', '第四人', 'p2'), // 我觀戰的局
    game(iso(2026, 11, 6, 10), ME, OTHER, 'p1'),         // 上週日，我勝
    game(iso(2026, 11, 8, 12), ME, OTHER, 'p1'),         // 本週，我勝
];
const r4 = countWeeklyRecord(mixedGames, ME, wed);
check('別人的局、上週的局不算', r4.games === 1 && r4.wins === 1 && r4.losses === 0 && r4.draws === 0);

// 5. 沒有歷史紀錄
check('沒有歷史紀錄：0 局、勝敗平手都是 0',
    JSON.stringify(countWeeklyRecord([], ME, wed)) === JSON.stringify({ games: 0, wins: 0, losses: 0, draws: 0 }));
check('歷史不是陣列回 0 局', countWeeklyRecord(null, ME, wed).games === 0);
check('沒有名字時回 0 局', countWeeklyRecord(recordGames, null, wed).games === 0);

// 6. countWeeklyGames 還是只回局數（循環 33 的行為不變）
check('countWeeklyGames 還是回局數', countWeeklyGames(recordGames, ME, wed) === 5);

// 7. 大廳顯示
localHistory = recordGames;
renderWeeklyGames(wed);
check('大廳顯示本週對局 5 局，勝 2、敗 2、平手 1',
    els['weekly-games'].innerText === '本週對局：5 局，勝 2、敗 2、平手 1');
localHistory = [];
renderWeeklyGames(wed);
check('沒有歷史紀錄顯示 0 局', els['weekly-games'].innerText === '本週對局：0 局，勝 0、敗 0、平手 0');
localHistory = unknownGames;
renderWeeklyGames(wed);
check('判不出勝負的局大廳只算局數', els['weekly-games'].innerText === '本週對局：4 局，勝 1、敗 0、平手 0');

// 8. 訪客名字路徑
currentUser = null;
socket = { id: 'abcdef123456' };
const guestGames = [game(iso(2026, 11, 8, 10), '訪客-abcdef', OTHER, 'p1')];
const r8 = countWeeklyRecord(guestGames, getWeeklyPlayerName(), wed);
check('訪客自己的勝局算進去', r8.games === 1 && r8.wins === 1);

// 9. 接線：本週對局程式沒有 emoji、後端沒動
check('本週對局程式沒有 emoji', !/[\u{1F300}-\u{1FAFF}]/u.test(script.slice(blockStart, blockEnd)));
check('server.js 沒動（沒有本週對局相關程式）', !server.includes('weekly') && !server.includes('本週對局'));
check('大廳顯示文字沒有 emoji',
    !/[\u{1F300}-\u{1FAFF}]/u.test(els['weekly-games'].innerText));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail === 0 ? 0 : 1);
