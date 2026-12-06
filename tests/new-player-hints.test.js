// tests/new-player-hints.test.js — 新手開局引導（製作人循環 8）
// 用法：node tests/new-player-hints.test.js（不需套件、不需啟動伺服器）
// 前三回合在行動區上方顯示一句情境提示，第四回合起不顯示，觀戰者不顯示。
// 純前端：本機計回合數（gameStart 新局歸 1、每結算一回合加 1、斷線重回同一局不重算），
// 後端結算邏輯不動，不另起計時器。提示文字不用 emoji，一句話講完。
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
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

// 0. 後端沒被動到
check('後端沒有新手提示相關程式', !server.includes('new-player-hint') && !server.includes('getNewPlayerHint') && !server.includes('currentRound'));

// 1. 抽出 getNewPlayerHint，用假全域執行
const hintStart = script.indexOf('function getNewPlayerHint()');
const hintEnd = script.indexOf('\nfunction renderActionButtons', hintStart);
const extracted = 'var myRole = "p1";\nvar currentRound = 1;\nvar controlsLocked = false;\nvar isGameOver = false;\n' +
    script.slice(hintStart, hintEnd) + '\n';
eval(extracted);

const EXPECTED = {
    r1NotSubmitted: '先選一個行動，30 秒內要蓋牌，超時沒蓋牌可能直接判輸。',
    r1Submitted: '你已經蓋牌了，等對方蓋牌，兩邊都蓋好才結算。',
    r2: 'AP 每回合加 2，上限 10，花掉的 AP 下回合不會回來。',
    r3: '國王被衝鋒撞到就輸，留意對方突擊兵的位置。',
};

function hintAt(round, locked, role, over) {
    currentRound = round;
    controlsLocked = locked;
    myRole = role;
    isGameOver = over;
    return getNewPlayerHint();
}

check('第 1 回合未出牌提示整句正確', hintAt(1, false, 'p1', false) === EXPECTED.r1NotSubmitted);
check('第 1 回合已蓋牌提示整句正確', hintAt(1, true, 'p1', false) === EXPECTED.r1Submitted);
check('第 2 回合提示整句正確', hintAt(2, false, 'p1', false) === EXPECTED.r2);
check('第 2 回合已蓋牌仍顯示第 2 回合提示', hintAt(2, true, 'p1', false) === EXPECTED.r2);
check('第 3 回合提示整句正確', hintAt(3, false, 'p2', false) === EXPECTED.r3);
check('第 4 回合不顯示', hintAt(4, false, 'p1', false) === '');
check('第 5 回合不顯示', hintAt(5, false, 'p1', false) === '');
check('觀戰者第 1 回合不顯示', hintAt(1, false, 'spectator', false) === '');
check('觀戰者第 2 回合不顯示', hintAt(2, false, 'spectator', false) === '');
check('對局結束不顯示', hintAt(1, false, 'p1', true) === '');

// 2. 文字規範：不用 emoji、一句話
const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/u;
for (const [key, text] of Object.entries(EXPECTED)) {
    check(`提示 ${key} 不含 emoji`, !emojiRe.test(text));
    check(`提示 ${key} 只有一句話`, (text.match(/。/g) || []).length === 1 && text.endsWith('。'));
}

// 3. renderActionButtons 整合：提示真的出現在行動區上方
const btnStart = script.indexOf('function renderActionButtons()');
const btnEnd = script.indexOf('\nfunction getPieceLabelName', btnStart);
const labelStart = script.indexOf('function getPieceLabelName');
const labelEnd = script.indexOf('\n// 執行首頁部隊選擇去重檢查', labelStart);
const extracted2 = 'var myRole = "p1";\nvar currentRound = 1;\nvar controlsLocked = false;\nvar isGameOver = false;\n' +
    'var gameState = null;\nvar selectedPiece = null;\n' +
    script.slice(hintStart, hintEnd) + '\n' +
    script.slice(btnStart, btnEnd) + '\n' +
    script.slice(labelStart, labelEnd) + '\n';

const groupEl = { innerHTML: '' };
global.document = { getElementById: (id) => (id === 'action-buttons-group' ? groupEl : null) };
eval(extracted2);

function renderAt(round, role) {
    currentRound = round;
    myRole = role;
    isGameOver = false;
    gameState = {
        p1: { ap: 4, piece1: { type: 'assault' }, piece2: { type: 'defense', shieldCharges: 1 } },
        p2: { ap: 4, piece1: { type: 'assault' }, piece2: { type: 'defense', shieldCharges: 1 } },
    };
    groupEl.innerHTML = '';
    renderActionButtons();
    return groupEl.innerHTML;
}

let html = renderAt(1, 'p1');
check('第 1 回合行動區有提示區塊', html.includes('class="new-player-hint"') && html.includes(EXPECTED.r1NotSubmitted));
check('提示在行動按鈕上方', html.indexOf('new-player-hint') < html.indexOf('btn-charge'));
html = renderAt(2, 'p1');
check('第 2 回合行動區換成第 2 回合提示', html.includes(EXPECTED.r2) && !html.includes(EXPECTED.r1NotSubmitted));
html = renderAt(4, 'p1');
check('第 4 回合行動區沒有提示區塊', !html.includes('new-player-hint'));
html = renderAt(1, 'spectator');
check('觀戰者行動區沒有提示區塊', !html.includes('new-player-hint'));

// 4. 回合計數掛在現成的更新點：gameStart 歸 1、roundResolved 結算後加 1、重回同一局不重算
check('gameStart 新局把 currentRound 歸 1', script.includes('if (!isRejoin) currentRound = 1;'));
check('roundResolved 結算後 currentRound 加 1', script.includes('currentRound += 1;'));
const hintRegion = script.slice(hintStart, btnEnd);
check('提示邏輯內沒有另起計時器', !hintRegion.includes('setInterval') && !hintRegion.includes('setTimeout'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
