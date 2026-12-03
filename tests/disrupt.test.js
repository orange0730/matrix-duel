// 干擾者（時空干擾者）結算測試
//
// 背景：executeDisrupt 在命中「部隊」時會呼叫 isCellOccupied(tx, ty) 來找國王
// 周圍的空格，但舊版 server.js 沒有定義這個函式，結果是 ReferenceError，
// 回合顯示「結算時發生內部錯誤」，2 AP 照扣、行動無效。
// 修復方式：在 executeDisrupt 內以 getOccupiedGrids（雙方棋子）補上
// isCellOccupied；命中國王的分支完全沒動。
//
// 用法（不需安裝任何套件、不需啟動伺服器）：
//   node tests/disrupt.test.js
//   node tests/disrupt.test.js --source /tmp/server-orig.js   # 對舊版跑，應失敗
//
// 做法：直接從 server.js 原始碼抽出 executeDisrupt 及其相依函式
// （getOccupiedGrids / hasCollision / getChineseName）來執行，
// 不啟動 Express / Socket.io / Supabase。Math.random 以固定值取代，
// 讓「隨機傳送」的落點可預期。

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const sourceFlag = args.indexOf('--source');
const sourcePath = sourceFlag !== -1
    ? path.resolve(args[sourceFlag + 1])
    : path.join(__dirname, '..', 'server.js');
const source = fs.readFileSync(sourcePath, 'utf8');

// 從原始碼中抽出一個 function 宣告（以大括號配對找結尾）
function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    if (start === -1) throw new Error(`在 ${sourcePath} 找不到 function ${name}`);
    const braceStart = src.indexOf('{', start);
    let depth = 0;
    for (let i = braceStart; i < src.length; i++) {
        if (src[i] === '{') depth++;
        if (src[i] === '}') {
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    throw new Error(`function ${name} 的大括號不配對`);
}

const code = [
    'getOccupiedGrids',
    'hasCollision',
    'getChineseName',
    'executeDisrupt'
].map(name => extractFunction(source, name)).join('\n\n');

// 固定隨機數：傳送永遠選第一個合法空格，落點可預期
const realRandom = Math.random;
Math.random = () => 0;

const executeDisrupt = new Function(`${code}; return executeDisrupt;`)();

// ---- 測試小工具 ----
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
    if (cond) {
        passed++;
        console.log(`  PASS ${name}`);
    } else {
        failed++;
        console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
    }
}
function makeState(king, piece1, piece2) {
    return { king, piece1, piece2, ap: 4, stealthTurns: 0, decoyState: null };
}
function piece(type, x, y, extra = {}) {
    return { type, x, y, ...extra };
}

console.log(`測試來源：${sourcePath}`);

// ---- 測試 1：干擾者命中部隊，應正常傳送、不報錯（舊版在此拋 ReferenceError） ----
// 攻擊方（藍）：國王 (4,8)、干擾者 (4,5)、突擊兵放在 (5,1)（佔住紅王周圍一格，
//   傳送目的地必須避開它，驗證 isCellOccupied 同時檢查雙方棋子）
// 被攻擊方（紅）：國王 (4,0)、突擊兵 (4,3) 在干擾波路徑上、防禦兵 (5,0)
// 干擾波由 (4,5) 向 (0,-1) 發射，依序經過 (4,4)、(4,3) 命中突擊兵。
// 紅王周圍合法空格依序為 (3,0)、(3,1)、(4,1)，隨機固定取第一個 (3,0)。
{
    const logs = [];
    const pState = makeState(piece('king', 4, 8), piece('disrupter', 4, 5), piece('assault', 5, 1));
    const oppState = makeState(piece('king', 4, 0), piece('assault', 4, 3), piece('defense', 5, 0, { shieldCharges: 1 }));
    let threw = null;
    try {
        executeDisrupt(pState.piece1, 0, -1, pState, oppState, false, logs, '藍方', '紅方');
    } catch (err) {
        threw = err;
    }
    check('命中部隊：不拋出錯誤', threw === null, threw ? String(threw) : '');
    check('命中部隊：突擊兵被傳送到 (3,0)',
        oppState.piece1.x === 3 && oppState.piece1.y === 0,
        `實際位置 (${oppState.piece1.x}, ${oppState.piece1.y})`);
    check('命中部隊：傳送目的地避開攻擊方棋子 (5,1)',
        !(oppState.piece1.x === 5 && oppState.piece1.y === 1));
    check('命中部隊：日誌有傳送紀錄', logs.some(l => l.includes('傳送')));
}

// ---- 測試 2：干擾者命中國王，整個敵陣隨機平移（此分支舊版即正常，迴歸測試） ----
// 干擾波由 (4,5) 向 (0,-1) 發射，路徑上無部隊，直達紅王 (4,0)。
// 合法偏移依序為 (-1,0)（國王→(3,0)），隨機固定取第一個。
{
    const logs = [];
    const pState = makeState(piece('king', 4, 8), piece('disrupter', 4, 5), piece('assault', 3, 8));
    const oppState = makeState(piece('king', 4, 0), piece('assault', 3, 0), piece('defense', 5, 0, { shieldCharges: 1 }));
    let threw = null;
    try {
        executeDisrupt(pState.piece1, 0, -1, pState, oppState, false, logs, '藍方', '紅方');
    } catch (err) {
        threw = err;
    }
    check('命中國王：不拋出錯誤', threw === null, threw ? String(threw) : '');
    check('命中國王：國王整體平移至 (3,0)',
        oppState.king.x === 3 && oppState.king.y === 0,
        `實際位置 (${oppState.king.x}, ${oppState.king.y})`);
    check('命中國王：部隊跟著平移', oppState.piece1.x === 2 && oppState.piece2.x === 4);
}

// ---- 測試 3：干擾波被防禦兵盾牌擋下，扣 1 次充能、不報錯 ----
// 防禦兵 (4,3) 在路徑上且有 1 次充能。
{
    const logs = [];
    const pState = makeState(piece('king', 4, 8), piece('disrupter', 4, 5), piece('assault', 3, 8));
    const oppState = makeState(piece('king', 4, 0), piece('defense', 4, 3, { shieldCharges: 1 }), piece('assault', 5, 0));
    let threw = null;
    try {
        executeDisrupt(pState.piece1, 0, -1, pState, oppState, false, logs, '藍方', '紅方');
    } catch (err) {
        threw = err;
    }
    check('防禦阻擋：不拋出錯誤', threw === null, threw ? String(threw) : '');
    check('防禦阻擋：充能由 1 扣到 0', oppState.piece1.shieldCharges === 0);
    check('防禦阻擋：國王與部隊位置不變',
        oppState.king.x === 4 && oppState.king.y === 0 && oppState.piece1.x === 4 && oppState.piece1.y === 3);
}

// ---- 測試 4：干擾波被鋼鐵堡壘擋下，不報錯、位置不變 ----
// 堡壘在路徑上時 checkBlock 會先擋下，所以傳送分支的堡壘處理實際上走不到，
// 這裡只確認阻擋分支本身正常。
{
    const logs = [];
    const pState = makeState(piece('king', 4, 8), piece('disrupter', 4, 5), piece('assault', 3, 8));
    const oppState = makeState(piece('king', 4, 0), piece('bastion', 4, 3, { extraX: 3, extraY: 3 }), piece('assault', 5, 0));
    let threw = null;
    try {
        executeDisrupt(pState.piece1, 0, -1, pState, oppState, false, logs, '藍方', '紅方');
    } catch (err) {
        threw = err;
    }
    check('堡壘阻擋：不拋出錯誤', threw === null, threw ? String(threw) : '');
    check('堡壘阻擋：日誌有阻擋紀錄', logs.some(l => l.includes('阻擋')));
    check('堡壘阻擋：堡壘位置不變',
        oppState.piece1.x === 4 && oppState.piece1.y === 3 && oppState.piece1.extraX === 3);
}

Math.random = realRandom;

console.log(`\n結果：${passed} 通過，${failed} 失敗`);
process.exit(failed === 0 ? 0 : 1);
