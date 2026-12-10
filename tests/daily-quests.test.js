// tests/daily-quests.test.js — 每日任務（製作人循環 36，設計由 Qwen 出）
// 用法：node tests/daily-quests.test.js（不需套件、不需啟動伺服器）
// 每天三個小目標：打一局、贏一局、打一局電腦 AI。只用瀏覽器 localStorage 記，
// 不動後端。沒有獎勵，只寫完成狀態。大廳顯示三行文字。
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
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

// 假 localStorage
let store = {};
let getThrows = false;
let setThrows = false;
global.localStorage = {
    getItem: (k) => { if (getThrows) throw new Error('blocked'); return store[k] ?? null; },
    setItem: (k, v) => { if (setThrows) throw new Error('quota'); store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
};

// 假 DOM
function makeEl() {
    return { innerText: '', innerHTML: '', className: '', style: {} };
}
const els = {
    'daily-game-status': makeEl(),
    'daily-quest-play': makeEl(),
    'daily-quest-win': makeEl(),
    'daily-quest-ai': makeEl(),
};
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
};

const blockStart = script.indexOf('const DAILY_GAME_KEY');
const blockEnd = script.indexOf('function showGameOverModal', blockStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "ai_123";\n' +
    script.slice(blockStart, blockEnd);
eval(extracted);

const d7 = new Date(2026, 11, 7);
const d8 = new Date(2026, 11, 8);

function resetEls() {
    for (const el of Object.values(els)) el.innerText = '';
}
function questTexts() {
    return [els['daily-quest-play'].innerText, els['daily-quest-win'].innerText, els['daily-quest-ai'].innerText];
}

// 1. 首次載入無 key，三個目標都未完成
store = {};
myRole = 'p1';
currentRoomId = 'ai_123';
check('首次載入 played 未完成', isDailyQuestDone('play', d7) === false);
check('首次載入 won 未完成', isDailyQuestDone('win', d7) === false);
check('首次載入 vsAI 未完成', isDailyQuestDone('ai', d7) === false);
resetEls();
renderDailyQuests(d7);
check('首次載入大廳三行都寫未完成',
    JSON.stringify(questTexts()) === JSON.stringify([
        '今日任務：打一局（未完成）',
        '今日任務：贏一局（未完成）',
        '今日任務：打一局電腦 AI（未完成）',
    ]));

// 2. AI 局平手：打一局與打一局電腦完成，贏一局不完成
store = {};
check('AI 局平手結算回傳 true', markDailyQuestsOnGameOver('draw', d7) === true);
check('平手後 played 完成', isDailyQuestDone('play', d7) === true);
check('平手後 won 未完成', isDailyQuestDone('win', d7) === false);
check('平手後 vsAI 完成', isDailyQuestDone('ai', d7) === true);
resetEls();
renderDailyQuests(d7);
check('平手後大廳顯示兩項已完成、一項未完成',
    JSON.stringify(questTexts()) === JSON.stringify([
        '今日任務：打一局（已完成）',
        '今日任務：贏一局（未完成）',
        '今日任務：打一局電腦 AI（已完成）',
    ]));

// 3. 贏一局 AI：三項全完成
store = {};
check('贏 AI 局結算回傳 true', markDailyQuestsOnGameOver('p1', d7) === true);
check('贏 AI 局後三項全完成',
    isDailyQuestDone('play', d7) === true &&
    isDailyQuestDone('win', d7) === true &&
    isDailyQuestDone('ai', d7) === true);
resetEls();
renderDailyQuests(d7);
check('贏 AI 局後大廳三行都寫已完成',
    questTexts().every((t) => t.endsWith('（已完成）')));

// 4. 輸了不標 won；匹配局不標 vsAI
store = {};
currentRoomId = 'match_123';
check('匹配局輸了結算回傳 true', markDailyQuestsOnGameOver('p2', d7) === true);
check('輸了 played 完成', isDailyQuestDone('play', d7) === true);
check('輸了 won 未完成', isDailyQuestDone('win', d7) === false);
check('匹配局 vsAI 未完成', isDailyQuestDone('ai', d7) === false);
currentRoomId = 'ai_123';

// 5. 我是紅方時贏了也算
store = {};
myRole = 'p2';
check('我是紅方，winnerKey 是 p2 也算贏',
    markDailyQuestsOnGameOver('p2', d7) === true && isDailyQuestDone('win', d7) === true);
myRole = 'p1';

// 6. 觀戰不標任何一項
store = {};
myRole = 'spectator';
check('觀戰結算回傳 false',
    markDailyQuestsOnGameOver('p1', d7) === false);
check('觀戰後三項都未完成',
    isDailyQuestDone('play', d7) === false &&
    isDailyQuestDone('win', d7) === false &&
    isDailyQuestDone('ai', d7) === false);
myRole = 'p1';

// 7. 跨日後全部回到未完成
store = {
    'matrix-duel-daily-quests': JSON.stringify({ date: '2026-12-07', played: true, won: true, vsAI: true }),
};
check('跨日後 load 回傳今天全未完成',
    (() => { const q = loadDailyQuests(d8); return q.date === '2026-12-08' && !q.played && !q.won && !q.vsAI; })());
resetEls();
renderDailyQuests(d8);
check('跨日後大廳三行都寫未完成',
    questTexts().every((t) => t.endsWith('（未完成）')));
check('跨日後打完只標今天',
    markDailyQuestsOnGameOver('p1', d8) === true && isDailyQuestDone('win', d8) === true);

// 8. 舊 key 回填遷移
store = { 'matrix-duel-daily-game': '2026-12-07' };
check('舊 key 今天有打過，遷移後 played 為真',
    (() => { const q = loadDailyQuests(d7); return q.played === true && q.won === false && q.vsAI === false; })());
resetEls();
renderDailyQuests(d7);
check('遷移後大廳只寫打一局已完成',
    els['daily-quest-play'].innerText === '今日任務：打一局（已完成）' &&
    els['daily-quest-win'].innerText === '今日任務：贏一局（未完成）' &&
    els['daily-quest-ai'].innerText === '今日任務：打一局電腦 AI（未完成）');
store = { 'matrix-duel-daily-game': '2026-12-06' };
check('舊 key 是昨天，遷移後 played 還是未完成',
    loadDailyQuests(d7).played === false);
store = {};
check('沒有舊 key 時遷移後三項都未完成',
    (() => { const q = loadDailyQuests(d7); return !q.played && !q.won && !q.vsAI; })());

// 9. 資料損壞時不當掉
store = { 'matrix-duel-daily-quests': 'garbage{' };
check('任務資料是亂碼時回今天全未完成',
    (() => { const q = loadDailyQuests(d7); return q.date === '2026-12-07' && !q.played && !q.won && !q.vsAI; })());
check('資料損壞後打完能正常標記',
    markDailyQuestsOnGameOver('p1', d7) === true && isDailyQuestDone('win', d7) === true);
store = { 'matrix-duel-daily-quests': JSON.stringify({ date: '2026-12-07', played: 'yes' }) };
check('欄位型別不對時視為沒有資料',
    loadDailyQuests(d7).played === false);
store = { 'matrix-duel-daily-quests': JSON.stringify({ date: '2026-12-07', played: true }) };
check('缺欄位時視為沒有資料',
    loadDailyQuests(d7).played === false);

// 10. 同一天打多局只算一次
store = {};
check('同一天打兩局還是完成狀態',
    markDailyQuestsOnGameOver('p2', d7) === true &&
    markDailyQuestsOnGameOver('p1', d7) === true &&
    isDailyQuestDone('play', d7) === true && isDailyQuestDone('win', d7) === true);
check('單一標記用錯 kind 時不寫入',
    markDailyQuest('bogus', d7) === false);

// 11. localStorage 不能用時降級
store = {};
getThrows = true;
check('localStorage 讀不到時 load 回 null', loadDailyQuests(d7) === null);
check('localStorage 讀不到時 isDailyQuestDone 回 false', isDailyQuestDone('play', d7) === false);
els['daily-quest-play'].innerText = '原本的文字';
els['daily-quest-win'].innerText = '原本的文字';
els['daily-quest-ai'].innerText = '原本的文字';
renderDailyQuests(d7);
check('localStorage 讀不到時大廳三行清空，不顯示進度',
    questTexts().every((t) => t === ''));
check('localStorage 讀不到時標記回 false 且不丟錯',
    markDailyQuest('play', d7) === false);
getThrows = false;
setThrows = true;
check('localStorage 寫不進去時標記回 false 且不丟錯',
    markDailyQuest('play', d7) === false);
setThrows = false;
check('localStorage 恢復後能正常標記',
    markDailyQuest('play', d7) === true && isDailyQuestDone('play', d7) === true);

// 12. 接線與文案
check('結算事件有呼叫每日任務標記',
    script.includes('markDailyQuestsOnGameOver(result.winnerKey)'));
check('回大廳會重畫每日任務', script.includes('renderDailyQuests()'));
check('index.html 有三個任務元素',
    html.includes('id="daily-quest-play"') &&
    html.includes('id="daily-quest-win"') &&
    html.includes('id="daily-quest-ai"'));
check('index.html 任務預設文字三行都寫未完成',
    html.includes('今日任務：打一局（未完成）') &&
    html.includes('今日任務：贏一局（未完成）') &&
    html.includes('今日任務：打一局電腦 AI（未完成）'));
check('style.css 有 daily-quest 樣式', css.includes('.daily-quest'));
check('後端沒有為每日任務加東西',
    !server.includes('daily-quest') && !server.includes('DAILY_QUESTS_KEY'));
const questBlock = script.slice(script.indexOf('const DAILY_QUESTS_KEY'), script.indexOf('// ---- 本週對局數'));
check('任務顯示不用符號徽章',
    !/[▣◎⊙✓✕★☆]/.test(questBlock));
check('任務顯示沒有 emoji',
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(questBlock));
check('任務獎勵數額寫在程式裡（循環 41：打一局 10、贏一局 20、打電腦 5）',
    questBlock.includes('played: 10') &&
    questBlock.includes('won: 20') &&
    questBlock.includes('vsAI: 5') &&
    questBlock.includes('領取 ${QUEST_REWARDS[field]} 金幣'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
