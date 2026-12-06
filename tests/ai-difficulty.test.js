// tests/ai-difficulty.test.js — 電腦 AI 難度選擇（v1.06，製作人循環 5）
// 用法：node tests/ai-difficulty.test.js（不需套件、不需啟動伺服器）
// 簡單（預設）：35% 機率走軟行動（隨機國王大移動，AP 不夠就空過），跳過斬首檢查。
// 普通：維持現有 AI 行為。困難見 tests/ai-hard-difficulty.test.js。
// 難度只接受 easy / normal / hard，其餘一律視為 normal。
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
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// 1. 靜態檢查：接線正確
check('大廳有難度選單，預設簡單', html.includes('id="ai-difficulty-select"') && html.includes('value="easy" selected'));
check('前端把難度傳給 joinAIRoom', script.includes("difficulty") && script.includes("joinAIRoom', { pieces: [p1, p2], difficulty }"));
check('後端驗證難度，只接受 easy / normal / hard', server.includes("['easy', 'normal', 'hard'].includes(payload.difficulty) ? payload.difficulty : 'normal'"));
check('後端把難度存進房間', server.includes('aiDifficulty,'));
check('簡單模式有 35% 軟行動', server.includes("room.aiDifficulty === 'easy' && Math.random() < 0.35"));

// 2. 功能檢查：抽出 generateAIAction，用假房間與可控的 Math.random 測試
const start = server.indexOf('function generateAIAction(room)');
const end = server.indexOf('const PORT', start);
const realRandom = Math.random;
function runWithRandom(values, fn) {
    let i = 0;
    Math.random = () => (i < values.length ? values[i++] : 0.5);
    try { return fn(); } finally { Math.random = realRandom; }
}
function makeRoom(difficulty, ap) {
    const state = (kingX, kingY) => ({
        king: { x: kingX, y: kingY },
        piece1: { type: 'assault', x: kingX + 1, y: kingY },
        piece2: { type: 'defense', x: kingX - 1, y: kingY, shieldCharges: 1 },
        ap,
        stealthTurns: 0,
    });
    return { aiDifficulty: difficulty, gameState: { p1: state(4, 4), p2: state(4, 7) } };
}
global.checkChargeHit = () => false; // 假設沒有斬首命中，讓測試只看難度分支
eval(server.slice(start, end));

check('簡單模式軟行動：AP 夠時回傳國王大移動', runWithRandom([0.1, 0.0], () => generateAIAction(makeRoom('easy', 4)) === 'MOVE_LEFT'));
check('簡單模式軟行動：AP 不夠時回傳 PASS', runWithRandom([0.1], () => generateAIAction(makeRoom('easy', 0)) === 'PASS'));
check('普通模式不走軟行動，跑完整決策樹', runWithRandom([0.9, 0.0, 0.0], () => {
    const a = generateAIAction(makeRoom('normal', 4));
    return a && typeof a === 'object' && a.type === 'INNER';
}));
check('簡單模式沒觸發軟行動時，行為與普通一致', runWithRandom([0.9, 0.9, 0.0, 0.0], () => {
    const a = generateAIAction(makeRoom('easy', 4));
    return a && typeof a === 'object' && a.type === 'INNER';
}));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
