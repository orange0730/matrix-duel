// tests/spectate-list.test.js — 大廳進行中對局觀戰區（製作人循環 17）
// 用法：node tests/spectate-list.test.js（不需套件、不需啟動伺服器、不需 Supabase）
// 觀戰入口本來就有，這次補的是缺的資訊：AI 局不再列入、補對局類型與進行時間。
// 列表只含公開資訊，不含棋盤、隱形單位位置、雙方行動等隱藏資訊。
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

// ---- 後端：取出 getActiveGamesList 實際執行 ----
let rooms = {};
const listStart = server.indexOf('function getActiveGamesList');
const listEnd = server.indexOf('function broadcastActiveGames', listStart);
eval(server.slice(listStart, listEnd));

rooms = {
    'match_1': { p1: 'sockA', p2: 'sockB', p1Name: '阿明', p2Name: '小華', roundsCount: 5, spectators: ['s1', 's2'], startedAt: Date.now() - 90000 },
    'private_2': { p1: 'sockC', p2: 'sockD', p1Name: '阿哲', p2Name: '小美', roundsCount: 12, spectators: [], startedAt: Date.now() - 3661000 },
    'ai_3': { p1: 'sockE', p2: 'ai_robot', p1Name: '阿強', p2Name: '電腦 AI (單人練習)', roundsCount: 3, spectators: [], startedAt: Date.now() - 30000 },
    'private_4': { p1: 'sockF', p2: null, p1Name: '阿凱', p2Name: null, roundsCount: 0, spectators: [], startedAt: null }
};
const list = getActiveGamesList();

check('只列出真人對局，共 2 局', list.length === 2);
check('AI 局不列入', list.every(g => g.p2 !== 'ai_robot' && !g.roomId.startsWith('ai_')));
check('還沒開始的房間（p2 為空）不列入', list.every(g => g.roomId !== 'private_4'));
check('隨機匹配局類型是 matchmaking', list.find(g => g.roomId === 'match_1').type === 'matchmaking');
check('好友房類型是 private', list.find(g => g.roomId === 'private_2').type === 'private');
check('隨機匹配局進行時間約 90 秒', (() => { const s = list.find(g => g.roomId === 'match_1').elapsedSeconds; return Number.isFinite(s) && s >= 89 && s <= 91; })());
check('好友房進行時間約 3661 秒', (() => { const s = list.find(g => g.roomId === 'private_2').elapsedSeconds; return Number.isFinite(s) && s >= 3660 && s <= 3662; })());
check('回合數與觀眾數正確帶出', list.find(g => g.roomId === 'match_1').roundsCount === 5 && list.find(g => g.roomId === 'match_1').spectatorCount === 2);
check('回傳物件只有公開欄位，沒有隱藏資訊', list.every(g => {
    const keys = Object.keys(g).sort().join(',');
    return keys === 'elapsedSeconds,p1,p2,roomId,roundsCount,spectatorCount,type';
}));
check('沒有開始時間的房間進行時間回 0，不報錯', (() => {
    rooms = { 'match_9': { p1: 'a', p2: 'b', p1Name: '甲', p2Name: '乙', roundsCount: 1, spectators: [] } };
    return getActiveGamesList()[0].elapsedSeconds === 0;
})());

// ---- 後端：開局時記開始時間 ----
check('隨機匹配開局記 startedAt', server.includes("startedAt: Date.now()"));
check('好友房邀請接受時記 startedAt', server.includes('room.startedAt = Date.now()'));
check('AI 局也記 startedAt（一致性，雖不列入列表）', (server.match(/startedAt: Date\.now\(\)/g) || []).length >= 3);

// ---- 前端：取出三個顯示函式實際執行 ----
const fmtStart = script.indexOf('function formatGameType');
const fmtEnd = script.indexOf('function spectateGame', fmtStart);
eval(script.slice(fmtStart, fmtEnd));

check('類型標籤：隨機匹配', formatGameType('matchmaking') === '隨機匹配');
check('類型標籤：好友房', formatGameType('private') === '好友房');
check('類型標籤：未知類型回傳對局', formatGameType('weird') === '對局');
check('進行時間：0 秒是不到 1 分鐘', formatElapsedTime(0) === '不到 1 分鐘');
check('進行時間：30 秒是不到 1 分鐘', formatElapsedTime(30) === '不到 1 分鐘');
check('進行時間：60 秒是 1 分 0 秒', formatElapsedTime(60) === '1 分 0 秒');
check('進行時間：90 秒是 1 分 30 秒', formatElapsedTime(90) === '1 分 30 秒');
check('進行時間：3661 秒是 1 時 1 分', formatElapsedTime(3661) === '1 時 1 分');
check('進行時間：缺失時回傳空字串', formatElapsedTime(undefined) === '' && formatElapsedTime(NaN) === '');

const item = formatActiveGameItem({ roomId: 'match_1', p1: '阿明', p2: '小華', roundsCount: 5, spectatorCount: 2, type: 'matchmaking', elapsedSeconds: 90 });
check('一局顯示雙方名稱與回合數', item.includes('阿明') && item.includes('小華') && item.includes('第 5 回合'));
check('一局顯示類型與進行時間', item.includes('隨機匹配') && item.includes('1 分 30 秒'));
check('觀戰按鈕帶正確房間編號', item.includes("spectateGame('match_1')"));
check('一局顯示觀眾數', item.includes('觀眾: 2人'));
check('顯示內容不含隱藏資訊字眼', !item.includes('gameState') && !item.includes('stealth') && !item.includes('undefined') && !item.includes('NaN'));
check('沒有房間編號時回傳空字串', formatActiveGameItem({ p1: '甲', p2: '乙' }) === '');
check('缺進行時間時不顯示 undefined，只顯示回合數', (() => {
    const s = formatActiveGameItem({ roomId: 'match_2', p1: '甲', p2: '乙', roundsCount: 2, spectatorCount: 0, type: 'private' });
    return s.includes('第 2 回合') && !s.includes('undefined') && !s.includes('已進行');
})());
check('新寫的顯示文字沒有 emoji', !/[🎮👁️⚔️👀]/.test(item) && formatGameType('matchmaking') === '隨機匹配');

// ---- 前端：列表更新走新函式，大廳本來就有觀戰區 ----
check('activeGamesUpdate 用 formatActiveGameItem 渲染', script.includes("item.innerHTML = formatActiveGameItem(game)"));
check('沒對局時顯示空狀態', script.includes('目前沒有進行中的對局'));
check('大廳有進行中對局區塊', indexHtml.includes('id="active-games-list"'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
