// tests/queue-countdown.test.js — 排隊倒數顯示（v1.06，提案 1 低風險切片）
// 用法：node tests/queue-countdown.test.js（不需套件、不需啟動伺服器）
// 只測前端 updateMatchmakingStatus 的顯示文字；後端 QUEUE_AI_TIMEOUT_MS
// 與前端 QUEUE_AI_WAIT_SECONDS 的 18 秒契約不變，計時器邏輯不動。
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

// 1. 18 秒契約沒被動到
check('前端 QUEUE_AI_WAIT_SECONDS 仍為 18', script.includes('const QUEUE_AI_WAIT_SECONDS = 18;'));
check('後端 QUEUE_AI_TIMEOUT_MS 仍為 18000', server.includes('const QUEUE_AI_TIMEOUT_MS = 18000;'));
check('倒數用 Math.max 夾在 0 秒', script.includes('Math.max(0, QUEUE_AI_WAIT_SECONDS - matchmakingWaitSeconds)'));

// 2. 功能測試：抽出 updateMatchmakingStatus，用假 document 執行
const funcStart = script.indexOf('function updateMatchmakingStatus');
const funcEnd = script.indexOf('\nfunction stopMatchmakingTimer', funcStart);
// 注意：eval 內的 let 宣告不會漏到外層作用域，測試賦值會寫到另一個變數
// （上一版測試就是這樣誤判），所以這裡用 var，讓外層賦值真的改到函式讀的值。
const extracted = 'var matchmakingWaitSeconds = 0;\n' +
    'var onlineCount = 0;\n' +
    'const QUEUE_AI_WAIT_SECONDS = 18;\n' +
    script.slice(funcStart, funcEnd) + '\n';

const statusEl = { innerText: '' };
global.document = { getElementById: (id) => (id === 'lobby-status' ? statusEl : null) };
eval(extracted);

function statusAt(waited, online) {
    matchmakingWaitSeconds = waited;
    onlineCount = online;
    updateMatchmakingStatus();
    return statusEl.innerText;
}

// 用整句比對，不用 includes：'18 秒後' 包含 '8 秒後' 子字串，includes 會誤判。
function expected(waited, online, countdown) {
    return `進入隊列，等待對手中...（已等待 ${waited} 秒，目前在線 ${online} 人，${countdown} 秒後會問你要不要打 AI）`;
}

let text = statusAt(0, 3);
check('等待 0 秒整句正確', text === expected(0, 3, 18));

text = statusAt(10, 5);
check('等待 10 秒整句正確（倒數 8 秒）', text === expected(10, 5, 8));

text = statusAt(17, 1);
check('等待 17 秒整句正確（倒數 1 秒）', text === expected(17, 1, 1));

text = statusAt(18, 2);
check('等待 18 秒整句正確（倒數 0 秒）', text === expected(18, 2, 0));
check('等待 18 秒不顯示負數', !text.includes('-'));

text = statusAt(25, 2);
check('伺服器延遲、等待 25 秒仍倒數 0 秒', text === expected(25, 2, 0));
check('等待 25 秒不顯示負數', !text.includes('-'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
