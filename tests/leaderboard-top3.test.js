// tests/leaderboard-top3.test.js — 排行榜前三名標記（製作人循環 26）
// 用法：node tests/leaderboard-top3.test.js（不需套件、不需啟動伺服器、不需 Supabase）
// 前三名的那行加左側邊線顏色（第 1 名金色、第 2 名銀色、第 3 名銅色），
// 第 4 名起維持原樣；只改樣式，不改排名數字與 Elo 文字，不加 emoji 與獎牌圖示。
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
const style = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

// ---- 取出 leaderboardRowClass 實際執行 ----
const fnStart = script.indexOf('function leaderboardRowClass');
const fnEnd = script.indexOf('function initSocket', fnStart);
eval(script.slice(fnStart, fnEnd));

check('第 1 名回傳金色樣式類別', leaderboardRowClass(1) === ' leaderboard-top1');
check('第 2 名回傳銀色樣式類別', leaderboardRowClass(2) === ' leaderboard-top2');
check('第 3 名回傳銅色樣式類別', leaderboardRowClass(3) === ' leaderboard-top3');
check('第 4 名沒有額外類別', leaderboardRowClass(4) === '');
check('第 10 名沒有額外類別', leaderboardRowClass(10) === '');
check('名次 0 沒有額外類別', leaderboardRowClass(0) === '');
check('負名次沒有額外類別', leaderboardRowClass(-1) === '');
check('名次不是數字時沒有額外類別（字串）', leaderboardRowClass('1') === '');
check('名次不是數字時沒有額外類別（null）', leaderboardRowClass(null) === '');
check('名次不是數字時沒有額外類別（undefined）', leaderboardRowClass(undefined) === '');

// ---- 渲染迴圈有把類別接上那行 ----
check('排行榜那行把類別接上 className', script.includes("item.className = 'leaderboard-item' + leaderboardRowClass(rank);"));

// ---- 用假 DOM 實際跑一次渲染迴圈 ----
function extractForEach(src) {
    const start = src.indexOf('leaderboard.forEach((entry, index) => {');
    let depth = 0, i = start;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) break; }
    }
    return src.slice(start, i + 1) + ');'; // 補上 forEach 結尾的右括號
}

class FakeEl {
    constructor() { this.className = ''; this.innerHTML = ''; this.children = []; }
    appendChild(c) { this.children.push(c); }
}
// 渲染迴圈也用到 formatLeaderboardStats（循環 27），一起傳進假 DOM
const statsFnStart = script.indexOf('function formatLeaderboardStats');
const statsFnEnd = script.indexOf('function leaderboardRowClass', statsFnStart);
eval(script.slice(statsFnStart, statsFnEnd));

function renderWithFakeDom(leaderboard) {
    const listEl = new FakeEl();
    const document = { createElement: () => new FakeEl() };
    const snippet = extractForEach(script);
    const run = new Function('leaderboard', 'listEl', 'document', 'leaderboardRowClass', 'formatLeaderboardStats', snippet + '; return listEl;');
    return run(leaderboard, listEl, document, leaderboardRowClass, formatLeaderboardStats);
}

const three = [
    { username: '阿哲', mmr: 1500, wins: 8, losses: 2 },
    { username: '小美', mmr: 1400, wins: 6, losses: 4 },
    { username: '阿凱', mmr: 1300, wins: 5, losses: 5 },
];
const rendered3 = renderWithFakeDom(three);
check('3 人排行榜：3 行都畫出來', rendered3.children.length === 3);
check('3 人排行榜：第 1 名那行是金色類別', rendered3.children[0].className === 'leaderboard-item leaderboard-top1');
check('3 人排行榜：第 2 名那行是銀色類別', rendered3.children[1].className === 'leaderboard-item leaderboard-top2');
check('3 人排行榜：第 3 名那行是銅色類別', rendered3.children[2].className === 'leaderboard-item leaderboard-top3');
check('3 人排行榜：第 1 名排名數字與 Elo 不變', rendered3.children[0].innerHTML.includes('1500 Elo') && rendered3.children[0].innerHTML.includes('8勝 / 2敗 (勝率 80%)'));
check('3 人排行榜：沒有新增 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(rendered3.children.map(c => c.className).join('')));

const ten = Array.from({ length: 10 }, (_, i) => ({ username: '玩家' + (i + 1), mmr: 1500 - i * 10, wins: 1, losses: 1 }));
const rendered10 = renderWithFakeDom(ten);
check('10 人排行榜：第 4 名起沒有額外類別', rendered10.children[3].className === 'leaderboard-item');
check('10 人排行榜：第 10 名沒有額外類別', rendered10.children[9].className === 'leaderboard-item');
check('10 人排行榜：第 4 名排名數字正確', rendered10.children[3].innerHTML.includes('#4'));

const one = [{ username: '阿哲', mmr: 1500, wins: 1, losses: 0 }];
let oneOk = true;
try { const r = renderWithFakeDom(one); oneOk = r.children.length === 1 && r.children[0].className === 'leaderboard-item leaderboard-top1'; } catch (e) { oneOk = false; }
check('只有 1 人時不報錯，且第 1 名標記正確', oneOk);

const two = [{ username: '阿哲', mmr: 1500, wins: 1, losses: 0 }, { username: '小美', mmr: 1400, wins: 0, losses: 1 }];
let twoOk = true;
try { const r = renderWithFakeDom(two); twoOk = r.children.length === 2 && r.children[1].className === 'leaderboard-item leaderboard-top2'; } catch (e) { twoOk = false; }
check('只有 2 人時不報錯，且第 2 名標記正確', twoOk);

// 空排行榜走原本的空狀態分支，不進迴圈
check('空排行榜有原本的空狀態分支', script.includes("leaderboard.length === 0") && script.includes('leaderboard-empty'));

// ---- CSS：三個邊線顏色正確 ----
check('CSS：第 1 名左側邊線金色', /\.leaderboard-item\.leaderboard-top1\s*\{[^}]*border-left:\s*3px solid #fbbf24;/s.test(style));
check('CSS：第 2 名左側邊線銀色', /\.leaderboard-item\.leaderboard-top2\s*\{[^}]*border-left:\s*3px solid #cbd5e1;/s.test(style));
check('CSS：第 3 名左側邊線銅色', /\.leaderboard-item\.leaderboard-top3\s*\{[^}]*border-left:\s*3px solid #d97706;/s.test(style));
check('CSS：前三名只改邊線，不改其他樣式', !/\.leaderboard-top[123]\s*\{[^}]*(background|font-size|color:)/s.test(style.replace(/border-left:[^;]+;/g, '')));

// ---- 沒有改排名數字與 Elo 文字 ----
check('排名數字與 Elo 文字寫法沒變', script.includes('${entry.mmr} Elo') && script.includes("medal = `#${rank}`"));

// ---- 後端沒動 ----
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
check('後端沒有排行榜前三名的程式', !server.includes('leaderboard-top') && !server.includes('leaderboardRowClass'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
