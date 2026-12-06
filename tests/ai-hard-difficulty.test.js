// tests/ai-hard-difficulty.test.js — 電腦 AI 困難難度（v1.06，製作人循環 15）
// 用法：node tests/ai-hard-difficulty.test.js（不需套件、不需啟動伺服器）
// 困難只調普通決策的機率：衝鋒、干擾、隱形或充能從 25% 提高到 40%，
// 大移動區間從 0.25-0.65 移到 0.40-0.80（機率仍是 40%），變陣從 35% 降到 20%。
// 斬首檢查、受威脅閃避、簡單模式的 35% 軟行動都不動。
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
check('大廳難度選單有困難選項', html.includes('value="hard"') && html.includes('困難'));
check('前端把困難難度傳給 joinAIRoom', script.includes("['easy', 'normal', 'hard'].includes(difficultyEl.value)"));
check('後端驗證難度，只接受 easy / normal / hard', server.includes("['easy', 'normal', 'hard'].includes(payload.difficulty) ? payload.difficulty : 'normal'"));
check('困難模式的攻擊門檻是 0.40', server.includes('const attackThreshold = isHard ? 0.40 : 0.25;'));
check('困難模式的大移動門檻是 0.80', server.includes('const moveThreshold = isHard ? 0.80 : 0.65;'));

// 2. 功能檢查：抽出 generateAIAction，用假房間與可控的 Math.random 測邊界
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
global.checkChargeHit = () => false; // 沒有斬首命中，只看普通決策的機率邊界
eval(server.slice(start, end));
const isMove = (a) => typeof a === 'string' && a.startsWith('MOVE_');
const isFormation = (a) => a && typeof a === 'object' && a.type === 'INNER';

// 機率邊界：rand 0.30 落在普通的大移動區間，困難的攻擊區間
check('rand 0.30：普通走大移動', runWithRandom([0.30, 0.0], () => isMove(generateAIAction(makeRoom('normal', 4)))));
check('rand 0.30：困難走衝鋒', runWithRandom([0.30], () => generateAIAction(makeRoom('hard', 4)) === 'CHARGE_piece1'));
check('rand 0.39：困難仍走衝鋒', runWithRandom([0.39], () => generateAIAction(makeRoom('hard', 4)) === 'CHARGE_piece1'));
check('rand 0.40：困難離開攻擊區間，走大移動', runWithRandom([0.40, 0.0], () => isMove(generateAIAction(makeRoom('hard', 4)))));

// 大移動區間：rand 0.70 在普通已是變陣，在困難仍是大移動
check('rand 0.70：普通走變陣', runWithRandom([0.70, 0.0, 0.0], () => isFormation(generateAIAction(makeRoom('normal', 4)))));
check('rand 0.70：困難走大移動', runWithRandom([0.70, 0.0], () => isMove(generateAIAction(makeRoom('hard', 4)))));
check('rand 0.80：困難離開大移動區間，走變陣', runWithRandom([0.80, 0.0, 0.0], () => isFormation(generateAIAction(makeRoom('hard', 4)))));
check('rand 0.90：困難與普通都走變陣', runWithRandom([0.90, 0.0, 0.0], () => isFormation(generateAIAction(makeRoom('hard', 4)))));

// 困難不走簡單模式的軟行動：rand 0.10 在簡單會觸發軟行動，困難直接進攻擊分支
check('rand 0.10：困難不走軟行動，直接衝鋒', runWithRandom([0.10], () => generateAIAction(makeRoom('hard', 4)) === 'CHARGE_piece1'));

// 斬首檢查照常：checkChargeHit 為 true 時，困難與普通都直接斬首
global.checkChargeHit = () => true;
check('斬首命中時困難照常斬首', runWithRandom([], () => generateAIAction(makeRoom('hard', 4)) === 'CHARGE_piece1'));
check('斬首命中時普通照常斬首', runWithRandom([], () => generateAIAction(makeRoom('normal', 4)) === 'CHARGE_piece1'));

// 簡單模式不動：rand 0.10 觸發軟行動
global.checkChargeHit = () => false;
check('簡單模式軟行動不變：AP 夠時回傳國王大移動', runWithRandom([0.10, 0.0], () => generateAIAction(makeRoom('easy', 4)) === 'MOVE_LEFT'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
