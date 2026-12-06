// tests/leaderboard-winrate.test.js — 排行榜顯示勝率（製作人循環 27）
// 用法：node tests/leaderboard-winrate.test.js（不需套件、不需啟動伺服器、不需 Supabase）
// 排行榜每一行在 Elo 後面顯示勝率（勝場除以總場次，四捨五入到整數）。
// 總場次是 0 或 wins/losses 缺失時不顯示勝率，不顯示 0% 或 NaN。
// 備註：勝率本來就有顯示（「8勝 / 2敗 (80%)」），這次補的是兩個邊界
// （0 場顯示 0%、缺欄位顯示 NaN）與「勝率」標籤，後端不用動。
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

// ---- 取出 formatLeaderboardStats 實際執行 ----
const fnStart = script.indexOf('function formatLeaderboardStats');
const fnEnd = script.indexOf('function leaderboardRowClass', fnStart);
eval(script.slice(fnStart, fnEnd));

// ---- 勝率計算正確 ----
check('8 勝 2 敗是勝率 80%', formatLeaderboardStats({ wins: 8, losses: 2 }) === '8勝 / 2敗 (勝率 80%)');
check('3 勝 2 敗是勝率 60%', formatLeaderboardStats({ wins: 3, losses: 2 }) === '3勝 / 2敗 (勝率 60%)');
check('1 勝 2 敗是勝率 33%（四捨五入）', formatLeaderboardStats({ wins: 1, losses: 2 }) === '1勝 / 2敗 (勝率 33%)');
check('2 勝 3 敗是勝率 40%', formatLeaderboardStats({ wins: 2, losses: 3 }) === '2勝 / 3敗 (勝率 40%)');
check('5 勝 5 敗是勝率 50%', formatLeaderboardStats({ wins: 5, losses: 5 }) === '5勝 / 5敗 (勝率 50%)');
check('1 勝 6 敗是勝率 14%（四捨五入邊界）', formatLeaderboardStats({ wins: 1, losses: 6 }) === '1勝 / 6敗 (勝率 14%)');
check('全勝是勝率 100%', formatLeaderboardStats({ wins: 7, losses: 0 }) === '7勝 / 0敗 (勝率 100%)');
check('全敗是勝率 0%', formatLeaderboardStats({ wins: 0, losses: 4 }) === '0勝 / 4敗 (勝率 0%)');
check('只打一場且贏了是勝率 100%', formatLeaderboardStats({ wins: 1, losses: 0 }) === '1勝 / 0敗 (勝率 100%)');

// ---- 總場次 0 時不顯示勝率 ----
check('0 勝 0 敗只顯示勝敗，不顯示勝率', formatLeaderboardStats({ wins: 0, losses: 0 }) === '0勝 / 0敗');
check('0 勝 0 敗不含百分號', !formatLeaderboardStats({ wins: 0, losses: 0 }).includes('%'));

// ---- 缺欄位時不顯示錯誤數字 ----
check('缺 wins 欄位時回傳空字串', formatLeaderboardStats({ losses: 2 }) === '');
check('缺 losses 欄位時回傳空字串', formatLeaderboardStats({ wins: 3 }) === '');
check('wins、losses 都缺時回傳空字串', formatLeaderboardStats({}) === '');
check('entry 是 null 時回傳空字串', formatLeaderboardStats(null) === '');
check('entry 是 undefined 時回傳空字串', formatLeaderboardStats(undefined) === '');
check('wins 是字串時回傳空字串', formatLeaderboardStats({ wins: '8', losses: 2 }) === '');
check('losses 是字串時回傳空字串', formatLeaderboardStats({ wins: 8, losses: '2' }) === '');
check('wins 是 NaN 時回傳空字串', formatLeaderboardStats({ wins: NaN, losses: 2 }) === '');
check('負數勝場時回傳空字串', formatLeaderboardStats({ wins: -1, losses: 2 }) === '');
check('缺欄位時結果不含 undefined 或 NaN', !/undefined|NaN/.test(formatLeaderboardStats({ wins: 3 })) && !/undefined|NaN/.test(formatLeaderboardStats({ losses: 2 })));

// ---- 渲染迴圈有接上勝率文字 ----
check('排行榜渲染用 formatLeaderboardStats', script.includes('formatLeaderboardStats(entry)'));
check('排行榜渲染不再直接算 rate', !script.includes('Math.round((entry.wins / total) * 100)'));

// ---- 用假 DOM 實際跑一次渲染迴圈 ----
function extractForEach(src) {
    const start = src.indexOf('leaderboard.forEach((entry, index) => {');
    let depth = 0, i = start;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) break; }
    }
    return src.slice(start, i + 1) + ');';
}

class FakeEl {
    constructor() { this.className = ''; this.innerHTML = ''; this.children = []; }
    appendChild(c) { this.children.push(c); }
}
const leaderboardRowClass = (rank) => (rank === 1 ? ' leaderboard-top1' : rank === 2 ? ' leaderboard-top2' : rank === 3 ? ' leaderboard-top3' : '');
function renderWithFakeDom(leaderboard) {
    const listEl = new FakeEl();
    const document = { createElement: () => new FakeEl() };
    const snippet = extractForEach(script);
    const run = new Function('leaderboard', 'listEl', 'document', 'leaderboardRowClass', 'formatLeaderboardStats', snippet + '; return listEl;');
    return run(leaderboard, listEl, document, leaderboardRowClass, formatLeaderboardStats);
}

const rows = [
    { username: '阿哲', mmr: 1500, wins: 8, losses: 2 },
    { username: '小美', mmr: 1400, wins: 0, losses: 0 },
    { username: '阿凱', mmr: 1300, wins: 3 },
];
const rendered = renderWithFakeDom(rows);
check('假 DOM：3 行都畫出來', rendered.children.length === 3);
check('假 DOM：第 1 名顯示勝率 80%', rendered.children[0].innerHTML.includes('8勝 / 2敗 (勝率 80%)'));
check('假 DOM：第 1 名排名數字與 Elo 不變', rendered.children[0].innerHTML.includes('1500 Elo') && rendered.children[0].innerHTML.includes('🥇'));
check('假 DOM：0 場玩家不顯示勝率', rendered.children[1].innerHTML.includes('0勝 / 0敗') && !rendered.children[1].innerHTML.includes('%'));
check('假 DOM：缺欄位玩家不顯示錯誤數字', !/undefined|NaN/.test(rendered.children[2].innerHTML));
check('假 DOM：缺欄位玩家的勝敗欄是空的', rendered.children[2].innerHTML.includes('<span class="leaderboard-stats"></span>'));

// ---- 後端不用動：getLeaderboard 本來就回傳 wins、losses ----
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
check('後端 getLeaderboard 本來就選 wins、losses', server.includes(".select('username, mmr, wins, losses, avatar_url')"));
check('後端沒有新增勝率查詢', !server.includes('winrate') && !server.includes('winRate'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
