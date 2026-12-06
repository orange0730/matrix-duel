// tests/queue-ai-prompt.test.js — 排隊轉 AI 提示改成頁面內按鈕（製作人循環 21）
// 用法：node tests/queue-ai-prompt.test.js（不需套件、不需啟動伺服器）
// 排隊 18 秒沒人時，後端 queueTimeout 觸發提示列，不再用瀏覽器 confirm()。
// 18 秒合約不動，後端不動；不按按鈕就一直留在排隊，不會自動轉 AI。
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
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

// 1. 18 秒契約沒被動到，後端沒動到計時邏輯
check('前端 QUEUE_AI_WAIT_SECONDS 仍為 18', script.includes('const QUEUE_AI_WAIT_SECONDS = 18;'));
check('後端 QUEUE_AI_TIMEOUT_MS 仍為 18000', server.includes('const QUEUE_AI_TIMEOUT_MS = 18000;'));

// 2. 提示流程裡沒有 confirm()，只有其他地方的投降、刪好友等 confirm 還在
const promptStart = script.indexOf('let queueAiPromptData = null;');
const promptEnd = script.indexOf('\nfunction startMatchmaking(', promptStart);
const promptBlock = script.slice(promptStart, promptEnd);
check('提示流程程式碼裡沒有 confirm(', !promptBlock.includes('confirm('));
check('提示流程仍有 promptSwitchToAI', promptBlock.includes('function promptSwitchToAI'));
check('提示流程仍有 acceptQueueAiPrompt', promptBlock.includes('function acceptQueueAiPrompt'));
check('提示流程仍有 declineQueueAiPrompt', promptBlock.includes('function declineQueueAiPrompt'));

// 3. queueTimeout 只接 promptSwitchToAI，提示只在這裡出現
check('queueTimeout 事件接 promptSwitchToAI', script.includes("socket.on('queueTimeout'"));
const promptCalls = (script.match(/promptSwitchToAI\(/g) || []).length;
check('promptSwitchToAI 只在定義、queueTimeout、重問計時三處出現', promptCalls === 3);

// 4. HTML 有提示列與兩個按鈕，CSS 有樣式
check('HTML 有 queue-ai-prompt 區塊', html.includes('id="queue-ai-prompt"'));
check('HTML 有提示文字元素', html.includes('id="queue-ai-prompt-text"'));
check('HTML 有打電腦按鈕', html.includes('onclick="acceptQueueAiPrompt()"') && html.includes('>打電腦<'));
check('HTML 有繼續等按鈕', html.includes('onclick="declineQueueAiPrompt()"') && html.includes('>繼續等<'));
check('HTML 提示列預設隱藏', html.includes('id="queue-ai-prompt" class="queue-ai-prompt" style="display: none;"'));
check('CSS 有 queue-ai-prompt 樣式', css.includes('.queue-ai-prompt'));
check('CSS 有按鈕排列樣式', css.includes('.queue-ai-prompt-actions'));

// 5. 功能測試：抽出提示流程，用假 document 與假 socket 執行
const gameStageEl = { style: { display: 'none' } };
const promptEl = { style: { display: 'none' } };
const promptTextEl = { innerText: '' };
const emitted = [];
let aiGameStarted = 0;
let timerRestarted = 0;
let timerStopped = 0;
let scheduled = [];
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms) => { scheduled.push({ fn, ms }); return scheduled.length; };

const extracted = 'var onlineCount = 5;\n' +
    'var matchmakingAiPromptTimer = null;\n' +
    'const QUEUE_AI_WAIT_SECONDS = 18;\n' +
    'var socket = { emit: (ev) => { emitted.push(ev); } };\n' +
    'function stopMatchmakingTimer() { timerStopped++; }\n' +
    'function startMatchmakingTimer() { timerRestarted++; }\n' +
    'function startAIGame() { aiGameStarted++; }\n' +
    promptBlock + '\n';

global.document = {
    getElementById: (id) => {
        if (id === 'game-stage') return gameStageEl;
        if (id === 'queue-ai-prompt') return promptEl;
        if (id === 'queue-ai-prompt-text') return promptTextEl;
        return null;
    }
};
eval(extracted);

function reset() {
    emitted.length = 0;
    scheduled = [];
    aiGameStarted = 0;
    timerRestarted = 0;
    timerStopped = 0;
    promptEl.style.display = 'none';
    promptTextEl.innerText = '';
    gameStageEl.style.display = 'none';
    socket = { emit: (ev) => { emitted.push(ev); } };
}

// 提示出現：顯示提示列，文字正確，不開局、不離開排隊、不排重問
reset();
promptSwitchToAI({ waitedMs: 18000, onlineCount: 3 });
check('提示出現時提示列顯示', promptEl.style.display === 'block');
check('提示文字是等了一陣子還沒人', promptTextEl.innerText.startsWith('等了一陣子還沒人，要不要先打電腦？'));
check('提示文字有已排隊秒數', promptTextEl.innerText.includes('已排隊 18 秒'));
check('提示文字有目前在線人數', promptTextEl.innerText.includes('目前在線 3 人'));
check('提示文字說明 AI 局不計 Elo', promptTextEl.innerText.includes('不計 Elo 積分'));
check('提示出現時沒有離開排隊', !emitted.includes('leaveMatchmaking'));
check('提示出現時沒有開 AI 局', aiGameStarted === 0);
check('提示出現時沒有排重問計時', scheduled.length === 0);

// 按「打電腦」：關提示、離開排隊、開 AI 局
reset();
promptSwitchToAI({ waitedMs: 18000, onlineCount: 3 });
acceptQueueAiPrompt();
check('按打電腦後提示列藏起來', promptEl.style.display === 'none');
check('按打電腦後離開排隊', emitted.includes('leaveMatchmaking'));
check('按打電腦後開 AI 局', aiGameStarted === 1);

// 按「繼續等」：關提示、留在排隊、18 秒後再問一次
reset();
promptSwitchToAI({ waitedMs: 18000, onlineCount: 3 });
declineQueueAiPrompt();
check('按繼續等後提示列藏起來', promptEl.style.display === 'none');
check('按繼續等後沒有離開排隊', !emitted.includes('leaveMatchmaking'));
check('按繼續等後沒有開 AI 局', aiGameStarted === 0);
check('按繼續等後排隊計時重啟', timerRestarted === 1);
check('按繼續等後 18 秒重問', scheduled.length === 1 && scheduled[0].ms === 18000);
check('重問計時到時再顯示提示', (() => { scheduled[0].fn(); return promptEl.style.display === 'block'; })());

// 不按任何按鈕：一直留在排隊，不會自動轉 AI
reset();
promptSwitchToAI({ waitedMs: 18000, onlineCount: 3 });
check('不按按鈕時提示列還顯示著', promptEl.style.display === 'block');
check('不按按鈕時沒有離開排隊', !emitted.includes('leaveMatchmaking'));
check('不按按鈕時沒有開 AI 局', aiGameStarted === 0);

// 正在對局中收到 queueTimeout：不顯示提示
reset();
gameStageEl.style.display = 'block';
promptSwitchToAI({ waitedMs: 18000, onlineCount: 3 });
check('對局中收到 queueTimeout 不顯示提示', promptEl.style.display === 'none');
check('對局中收到 queueTimeout 沒有開 AI 局', aiGameStarted === 0);

// 沒有 socket：不顯示提示、不報錯
reset();
socket = null;
promptSwitchToAI({ waitedMs: 18000, onlineCount: 3 });
check('沒有 socket 時不顯示提示', promptEl.style.display === 'none');

// 缺資料時用預設值，不顯示 undefined
reset();
socket = { emit: (ev) => { emitted.push(ev); } };
promptSwitchToAI(undefined);
check('缺資料時提示仍顯示', promptEl.style.display === 'block');
check('缺資料時文字沒有 undefined', !promptTextEl.innerText.includes('undefined'));
check('缺資料時秒數用 18 秒預設', promptTextEl.innerText.includes('已排隊 18 秒'));

// 對局開始與重新排隊時提示會藏起來（字串檢查：hideQueueAiPrompt 接在兩處）
check('對局開始時藏起提示', script.includes('stopMatchmakingTimer();\n        hideQueueAiPrompt();'));
check('重新排隊計時時藏起提示', script.includes('function startMatchmakingTimer() {\n    stopMatchmakingTimer();\n    hideQueueAiPrompt();'));

global.setTimeout = realSetTimeout;

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
