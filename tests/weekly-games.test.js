// tests/weekly-games.test.js — 大廳顯示本週對局數（製作人循環 33）
// 用法：node tests/weekly-games.test.js（不需套件、不需啟動伺服器）
// 本週從星期一算到星期日，用玩家當地時間算；只算我打的局，歷史紀錄是
// 全站最近 20 筆，觀戰的局我不是對局方所以不算。沒有歷史紀錄顯示 0 局，
// 缺日期的紀錄跳過不當掉。只寫數字，不寫勝負歸因、不比較、不寫評語。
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
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

// 假 DOM
function makeEl() {
    return { innerText: '', innerHTML: '', className: '', style: {} };
}
const els = { 'weekly-games': makeEl() };
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
};

// 抽出本週對局數那段程式（從標記註解到結算畫面函式）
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
function game(dateIso, p1, p2) {
    return { gameId: 'g' + Math.random(), date: dateIso, p1: p1 || ME, p2: p2 || OTHER };
}

// 2026-12-07 是星期一，本週是 12/07（一）到 12/13（日）
const wed = new Date(2026, 11, 9, 12, 0); // 星期三
const sunday = new Date(2026, 11, 13, 12, 0); // 星期日

// 1. 本週起訖
check('星期三的本週起點是星期一 12/07', getWeekStart(wed).getTime() === new Date(2026, 11, 7, 0, 0, 0, 0).getTime());
check('星期日的本週起點還是星期一 12/07', getWeekStart(sunday).getTime() === new Date(2026, 11, 7, 0, 0, 0, 0).getTime());
check('星期一當天的本週起點就是當天', getWeekStart(new Date(2026, 11, 7, 9, 0)).getTime() === new Date(2026, 11, 7, 0, 0, 0, 0).getTime());

// 2. 本週計算：星期一到星期日都算
currentUser = { username: ME };
socket = { id: 'zzzzzz000000' };
const weekGames = [
    game(iso(2026, 11, 7, 10)),   // 星期一
    game(iso(2026, 11, 8, 10)),   // 星期二
    game(iso(2026, 11, 13, 23, 59)), // 星期日深夜
    game(iso(2026, 11, 13, 10), OTHER, ME), // 我是紅方也算
];
check('本週四局都算進去', countWeeklyGames(weekGames, ME, wed) === 4);

// 3. 上週、下週不算
const outGames = [
    game(iso(2026, 11, 6, 23, 0)),  // 上週日
    game(iso(2026, 11, 14, 0, 0)),  // 下週一
    game(iso(2026, 10, 30, 10)),    // 更早之前
];
check('上週與下週的局不算', countWeeklyGames(outGames, ME, wed) === 0);
check('本週與非本週混在一起只算本週', countWeeklyGames(weekGames.concat(outGames), ME, wed) === 4);

// 4. 邊界：星期一 00:00 算，星期日 23:59:59 算
const edgeGames = [
    game(new Date(2026, 11, 7, 0, 0, 0).toISOString()),
    game(new Date(2026, 11, 13, 23, 59, 59).toISOString()),
    game(new Date(2026, 11, 6, 23, 59, 59).toISOString()),
];
check('週一 00:00 與週日 23:59 算，上週日 23:59 不算', countWeeklyGames(edgeGames, ME, wed) === 2);

// 5. 跨月跨年的週
check('跨月週：11/30（一）到 12/06（日）都算',
    countWeeklyGames([
        game(iso(2026, 10, 30, 10)),
        game(iso(2026, 11, 6, 10)),
        game(iso(2026, 10, 29, 10)),
    ], ME, new Date(2026, 11, 2, 12, 0)) === 2);
check('跨年週：12/28（一）到 2027/01/03（日）都算',
    countWeeklyGames([
        game(iso(2026, 11, 28, 10)),
        game(iso(2027, 0, 1, 10)),
        game(iso(2027, 0, 3, 10)),
        game(iso(2026, 11, 27, 10)),
    ], ME, new Date(2026, 11, 30, 12, 0)) === 3);

// 6. 只算我的局：別人的局、觀戰的局不算
const mixedGames = [
    game(iso(2026, 11, 8, 10), OTHER, '第三人'), // 別人的局
    game(iso(2026, 11, 8, 11), '第三人', '第四人'), // 我觀戰的局
    game(iso(2026, 11, 8, 12), ME, OTHER), // 我的局
];
check('別人的局與觀戰的局不算，只算我的局', countWeeklyGames(mixedGames, ME, wed) === 1);

// 7. 缺日期、日期不合法不當掉
const badGames = [
    { gameId: 'x1', p1: ME, p2: OTHER }, // 沒有 date
    { gameId: 'x2', date: '不是日期', p1: ME, p2: OTHER },
    { gameId: 'x3', date: null, p1: ME, p2: OTHER },
    null,
    game(iso(2026, 11, 8, 10)),
];
check('缺日期或日期不合法的紀錄跳過，不當掉', countWeeklyGames(badGames, ME, wed) === 1);
check('歷史不是陣列回 0', countWeeklyGames(null, ME, wed) === 0);
check('歷史是空陣列回 0', countWeeklyGames([], ME, wed) === 0);

// 8. 名字判斷：登入看 username，訪客看 socket id 前 6 碼
currentUser = { username: ME };
check('登入玩家名字是 username', getWeeklyPlayerName() === ME);
currentUser = null;
socket = { id: 'abcdef123456' };
check('訪客名字是 socket id 前 6 碼', getWeeklyPlayerName() === '訪客-abcdef');
check('訪客自己的局算進去',
    countWeeklyGames([game(iso(2026, 11, 8, 10), '訪客-abcdef', OTHER)], getWeeklyPlayerName(), wed) === 1);
socket = null;
check('沒有登入也沒有 socket 時名字是 null', getWeeklyPlayerName() === null);
check('沒有名字時本週對局是 0', countWeeklyGames(weekGames, getWeeklyPlayerName(), wed) === 0);

// 9. 大廳顯示
currentUser = { username: ME };
socket = { id: 'zzzzzz000000' };
localHistory = weekGames;
renderWeeklyGames(wed);
check('大廳顯示本週對局 4 局', els['weekly-games'].innerText === '本週對局：4 局，勝 0、敗 0、平手 0');
localHistory = [];
renderWeeklyGames(wed);
check('沒有歷史紀錄顯示 0 局', els['weekly-games'].innerText === '本週對局：0 局，勝 0、敗 0、平手 0');
localHistory = mixedGames;
renderWeeklyGames(wed);
check('大廳只顯示我的局數', els['weekly-games'].innerText === '本週對局：1 局，勝 0、敗 0、平手 0');

// 10. 接線：index.html 有元素與說明、script.js 在歷史更新與進大廳時重畫、後端沒動
check('index.html 有 weekly-games 元素', html.includes('id="weekly-games"'));
check('index.html 說明只算最近 20 筆歷史紀錄', html.includes('只算最近 20 筆歷史紀錄'));
check('index.html 本週對局文字沒有 emoji', !/[\u{1F300}-\u{1FAFF}]/u.test(html.slice(html.indexOf('weekly-games') - 200, html.indexOf('weekly-games') + 200)));
check('script.js 歷史更新時重畫本週對局', script.includes('renderWeeklyGames();') && script.indexOf('renderWeeklyGames();') !== script.lastIndexOf('renderWeeklyGames();'));
check('script.js 進大廳時重畫本週對局', script.includes('renderDailyGameStatus();\nrenderDailyQuests();\nrenderWeeklyGames();'));
check('server.js 沒動（沒有本週對局相關程式）', !server.includes('weekly') && !server.includes('本週對局'));
check('本週對局程式沒有 emoji', !/[\u{1F300}-\u{1FAFF}]/u.test(script.slice(blockStart, blockEnd)));
check('style.css 有 weekly-games 樣式', css.includes('.weekly-games'));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail === 0 ? 0 : 1);
