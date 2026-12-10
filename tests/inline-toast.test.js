// tests/inline-toast.test.js — alert() 換成頁面內提示（製作人循環 23）
// 用法：node tests/inline-toast.test.js（不需套件、不需啟動伺服器）
// 所有 alert() 都改走共用 toast：畫面下方出現一行文字，幾秒後自動消失，
// 不擋操作；提示文字沿用原本 alert() 的文字，後端不動。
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
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

// 1. script.js 不再呼叫瀏覽器 alert()（註解裡提到不算）；index.html 也沒有
const codeOnly = script.split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
check('script.js 程式碼裡沒有 alert(', !codeOnly.includes('alert('));
check('script.js 沒有 window.alert', !codeOnly.includes('window.alert'));
const htmlCodeOnly = html.replace(/<!--[\s\S]*?-->/g, '');
check('index.html 程式碼裡沒有 alert(（註解不算）', !htmlCodeOnly.includes('alert('));

// 2. 共用 toast 只有一個定義，33 處呼叫都走它（1 定義 + 33 呼叫；
// 循環 39 的商店共用裝備流程多了一個「已使用」提示，所以從 31 處變成 32 處；
// 循環 41 的任務獎勵領取多了一個「已領取」提示，所以從 32 處變成 33 處）；
// 循環 38 的金幣商店加了 12 處提示）
check('共用 toast 只有一個 showToast 定義', (codeOnly.match(/function showToast\(/g) || []).length === 1);
check('showToast 呼叫共 33 處', (codeOnly.match(/showToast\(/g) || []).length === 34);
check('hideToast 函式存在', codeOnly.includes('function hideToast()'));
check('toast 幾秒後自動消失的秒數有定義', codeOnly.includes('TOAST_DURATION_MS'));

// 3. 提示文字沿用原本 alert() 的文字，沒有改寫
check('伺服器未連線文字保留', codeOnly.includes('showToast("伺服器未連線")'));
check('部隊不可重複文字保留', codeOnly.includes('showToast("第一部隊與第二部隊不可重複")'));
check('Supabase 未配置文字保留', codeOnly.includes('showToast("Supabase 尚未配置或加載失敗")'));
check('錯誤提示文字保留', codeOnly.includes('showToast("⚠️ 錯誤提示：" + msg)'));
check('好友錯誤與成功沿用 msg', (codeOnly.match(/showToast\(msg\)/g) || []).length === 2);
check('成為好友文字保留', codeOnly.includes('showToast(`與 ${friendName} 已經成為好友！`)'));
check('邀請被拒文字保留', codeOnly.includes('showToast(`好友 ${friendName} 拒絕了您的對決邀請。`)'));
check('邀請陣容重複文字保留', codeOnly.includes('showToast("第一部隊與第二部隊不可重複，請先去大廳修正！")'));
check('商店先選卡片文字保留', codeOnly.includes('showToast("請先選取您想要購買的兵種卡片！")'));
check('商店先選替換目標文字保留', codeOnly.includes('showToast("請選擇將被替換的部隊！")'));

// 4. HTML 有 toast 元素，預設隱藏；CSS 不擋操作
check('HTML 有 toast 元素', html.includes('id="toast"'));
check('HTML 有 toast 文字元素', html.includes('id="toast-text"'));
check('HTML toast 預設隱藏', html.includes('id="toast" class="toast" style="display: none;"'));
check('CSS 有 .toast 樣式', css.includes('.toast'));
check('CSS toast 固定在畫面下方', css.includes('.toast') && css.includes('position: fixed') && css.includes('bottom:'));
check('CSS toast 不擋操作', /\.toast\s*\{[^}]*pointer-events:\s*none/.test(css));

// 5. 功能測試：抽出 toast 程式碼，用假 DOM 與假計時器執行
const toastBlock = script.slice(script.indexOf('const TOAST_DURATION_MS'), script.indexOf('\nfunction backToLobby()'));

const toastEl = { style: { display: 'none' } };
const toastTextEl = { innerText: '' };
let requestedIds = [];
global.document = {
    getElementById: (id) => {
        requestedIds.push(id);
        if (id === 'toast') return toastEl;
        if (id === 'toast-text') return toastTextEl;
        return null;
    }
};

// 假計時器：記下排程，不真的等
let timers = new Map();
let nextTimerId = 1;
let clearedIds = [];
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
global.setTimeout = (fn, ms) => { const id = nextTimerId++; timers.set(id, { fn, ms }); return id; };
global.clearTimeout = (id) => { clearedIds.push(id); timers.delete(id); };
function fireTimer(id) { const t = timers.get(id); if (t) { timers.delete(id); t.fn(); } }

eval(toastBlock);

function reset() {
    toastEl.style.display = 'none';
    toastTextEl.innerText = '';
    requestedIds = [];
    timers.clear();
    clearedIds = [];
    // toastTimerId 留在 eval 作用域內，這裡不碰它；殘留的舊 id 清掉也無害。
}

reset();
showToast('測試訊息');
check('顯示提示時提示出現', toastEl.style.display === 'block');
check('顯示提示時文字正確', toastTextEl.innerText === '測試訊息');
check('顯示提示時只排一個計時器', timers.size === 1);
const timerId = [...timers.keys()][0];
check('計時器是 3500 毫秒', timers.get(timerId).ms === 3500);
check('顯示提示只碰 toast 兩個元素', requestedIds.length === 2 && requestedIds.includes('toast') && requestedIds.includes('toast-text'));
fireTimer(timerId);
check('計時器到時提示消失', toastEl.style.display === 'none');

reset();
showToast('第一則');
const firstTimerId = [...timers.keys()][0];
showToast('第二則');
check('第二則提示蓋掉第一則', toastTextEl.innerText === '第二則');
check('第二則提示出現', toastEl.style.display === 'block');
check('第二則提示清掉第一個計時器', clearedIds.includes(firstTimerId));
check('第二則提示只剩一個計時器', timers.size === 1);

reset();
showToast('測試訊息');
const onlyTimerId = [...timers.keys()][0];
hideToast();
check('直接隱藏時提示消失', toastEl.style.display === 'none');
check('直接隱藏時計時器清掉', clearedIds.includes(onlyTimerId));
check('直接隱藏後沒有待排計時器', timers.size === 0);

reset();
showToast('測試訊息');
showToast('測試訊息');
showToast('測試訊息');
check('連續三則提示只剩一個計時器', timers.size === 1);

global.setTimeout = realSetTimeout;
global.clearTimeout = realClearTimeout;

// 6. 元素不存在時不報錯：換一組假 DOM 再執行一次
global.document = { getElementById: () => null };
let threw = false;
try { showToast('沒有元素也不報錯'); hideToast(); } catch (e) { threw = true; }
check('toast 元素不存在時不報錯', !threw);

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
