// tests/my-rank.test.js — 大廳顯示我的排名（製作人循環 14）
// 用法：node tests/my-rank.test.js（不需套件、不需啟動伺服器、不需 Supabase）
// 排名定義：名次 = Elo 嚴格高於我的玩家數 + 1；同分並列同一名。
// 排行榜只取前 10 名，10 名外與總人數由後端另外查；訪客不顯示這行。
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
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// ---- 後端：取出 computeMyRank 實際執行 ----
const fnStart = server.indexOf('function computeMyRank');
const fnEnd = server.indexOf('async function getMyRank', fnStart);
eval(server.slice(fnStart, fnEnd));

check('第 1 名：沒有人 Elo 比我高', JSON.stringify(computeMyRank(1500, 0, 40)) === JSON.stringify({ rank: 1, total: 40, mmr: 1500 }));
check('第 10 名：9 人 Elo 比我高', computeMyRank(1000, 9, 40).rank === 10);
check('第 10 名外：第 26 名', JSON.stringify(computeMyRank(850, 25, 40)) === JSON.stringify({ rank: 26, total: 40, mmr: 850 }));
check('平手 Elo：只算嚴格高於我的，同分並列同一名', computeMyRank(900, 5, 40).rank === 6);
check('資料不完整時回傳 null（mmr 缺失）', computeMyRank(null, 0, 40) === null);
check('資料不完整時回傳 null（高於我的人數缺失）', computeMyRank(900, null, 40) === null);
check('資料不完整時回傳 null（總人數缺失）', computeMyRank(900, 0, null) === null);
check('資料不完整時回傳 null（mmr 不是數字）', computeMyRank(NaN, 0, 40) === null);

// ---- 後端：排名從真實資料查，不是寫死 ----
check('getMyRank 用大於我的 Elo 計數', server.includes(".gt('mmr', profile.mmr)"));
check('getMyRank 另外查玩家總數', server.includes("from('profiles')") && server.includes("count: 'exact'"));
check('訪客不發排名，發 null', server.includes("socket.user.isGuest") && server.includes("socket.emit('myRankUpdate', null)"));
check('連線時傳自己的排名', server.includes('sendMyRank(socket)'));
check('對局結束 Elo 變動後重算排名', server.includes('sendMyRank(s1)') && server.includes('sendMyRank(s2)'));

// ---- 前端：取出 formatMyRank 實際執行 ----
const fmtStart = script.indexOf('function formatMyRank');
const fmtEnd = script.indexOf('function initSocket', fmtStart);
eval(script.slice(fmtStart, fmtEnd));

check('顯示文字格式正確', formatMyRank({ rank: 26, total: 40, mmr: 850 }) === '我的排名：第 26 名，共 40 名，Elo 850');
check('第 1 名顯示文字正確', formatMyRank({ rank: 1, total: 40, mmr: 1500 }) === '我的排名：第 1 名，共 40 名，Elo 1500');
check('沒資料時回傳 null，不顯示錯誤數字', formatMyRank(null) === null);
check('沒資料時回傳 null（空物件）', formatMyRank({}) === null);
check('資料不完整時回傳 null（缺 Elo）', formatMyRank({ rank: 3, total: 40 }) === null);
check('資料不完整時回傳 null（名次不是數字）', formatMyRank({ rank: '3', total: 40, mmr: 900 }) === null);

// ---- 前端：顯示邏輯與 HTML ----
check('收到 myRankUpdate 時更新那行', script.includes("socket.on('myRankUpdate'"));
check('沒資料時把那行藏起來', script.includes("el.style.display = 'none'"));
check('大廳排行榜下方有我的排名位置，預設隱藏', indexHtml.includes('id="my-rank"') && indexHtml.includes('style="display: none;"'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
