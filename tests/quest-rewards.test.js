// tests/quest-rewards.test.js — 每日任務獎勵領取（製作人循環 41）
// 用法：node tests/quest-rewards.test.js（不需套件、不需啟動伺服器）
// 完成每日任務後，在大廳按按鈕領金幣：打一局 10、贏一局 20、
// 打一局電腦 5，每天最多從任務拿 35 金幣。不自動發放。
// 任務獎勵不計入 AI 局每日上限 50，因為每個任務每天只能領一次。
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
    return { innerText: '', innerHTML: '', className: '', style: {}, disabled: false };
}
const els = {
    'daily-quest-play': makeEl(),
    'daily-quest-win': makeEl(),
    'daily-quest-ai': makeEl(),
    'daily-quest-play-claim': makeEl(),
    'daily-quest-win-claim': makeEl(),
    'daily-quest-ai-claim': makeEl(),
    'coins-balance': makeEl(),
};
global.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
};

// showToast 不在擷取範圍內（定義在每日任務段落之前），測試用假的記下訊息。
let lastToast = null;
global.showToast = (m) => { lastToast = m; };

const blockStart = script.indexOf('const DAILY_GAME_KEY');
const blockEnd = script.indexOf('function showGameOverModal', blockStart);
const extracted = 'var myRole = "p1";\nvar currentRoomId = "ai_123";\n' +
    script.slice(blockStart, blockEnd);
eval(extracted);

const d7 = new Date(2026, 11, 7);
const d8 = new Date(2026, 11, 8);

function resetEls() {
    for (const el of Object.values(els)) {
        el.innerText = '';
        el.style.display = '';
        el.disabled = false;
    }
}
function balance() {
    return getCoinBalance(d7);
}
function questsDoneStore(dateStr) {
    return {
        'matrix-duel-daily-quests': JSON.stringify({
            date: dateStr, played: true, won: true, vsAI: true,
            claimed: { played: false, won: false, vsAI: false },
        }),
    };
}

// 1. 三種任務的獎勵數額：打一局 10、贏一局 20、打一局電腦 5
store = questsDoneStore('2026-12-07');
check('打一局領 10 金幣', claimDailyQuestReward('played', d7) === 10 && balance() === 10);
check('領打一局後 toast 寫已領取 10 金幣', lastToast === '已領取 10 金幣');
check('贏一局領 20 金幣', claimDailyQuestReward('won', d7) === 20 && balance() === 30);
check('領贏一局後 toast 寫已領取 20 金幣', lastToast === '已領取 20 金幣');
check('打一局電腦領 5 金幣', claimDailyQuestReward('vsAI', d7) === 5 && balance() === 35);
check('領打電腦後 toast 寫已領取 5 金幣', lastToast === '已領取 5 金幣');
check('三項全領剛好是每天上限 35',
    JSON.parse(store['matrix-duel-daily-quests']).claimed.played === true &&
    JSON.parse(store['matrix-duel-daily-quests']).claimed.won === true &&
    JSON.parse(store['matrix-duel-daily-quests']).claimed.vsAI === true);

// 2. 領取後大廳顯示立刻更新
store = questsDoneStore('2026-12-07');
resetEls();
claimDailyQuestReward('played', d7);
check('領打一局後餘額行顯示金幣：10', els['coins-balance'].innerText === '金幣：10');
check('領打一局後那行寫已領取',
    els['daily-quest-play'].innerText === '今日任務：打一局（已領取）');
check('領打一局後那行的領取按鈕藏起',
    els['daily-quest-play-claim'].style.display === 'none');
check('還沒領的兩行仍寫已完成',
    els['daily-quest-win'].innerText === '今日任務：贏一局（已完成）' &&
    els['daily-quest-ai'].innerText === '今日任務：打一局電腦 AI（已完成）');

// 3. 重複領取不重發
store = questsDoneStore('2026-12-07');
check('第一次領打一局拿 10', claimDailyQuestReward('played', d7) === 10 && balance() === 10);
check('第二次領打一局回 false 且餘額不變',
    claimDailyQuestReward('played', d7) === false && balance() === 10);
check('重複領取後 claimed 還是 true',
    JSON.parse(store['matrix-duel-daily-quests']).claimed.played === true);

// 4. 未完成不能領
store = {};
lastToast = null;
check('沒打過就領打一局回 false 且餘額 0',
    claimDailyQuestReward('played', d7) === false && balance() === 0);
check('沒贏過就領贏一局回 false',
    claimDailyQuestReward('won', d7) === false && balance() === 0);
check('沒打電腦就領打電腦回 false',
    claimDailyQuestReward('vsAI', d7) === false && balance() === 0);
check('未完成時 toast 沒跳', lastToast === null);

// 5. 舊存檔沒有 claimed 欄位時可以補領
store = {
    'matrix-duel-daily-quests': JSON.stringify(
        { date: '2026-12-07', played: true, won: false, vsAI: false }),
};
check('舊存檔讀進來 claimed 預設全 false',
    (() => { const q = loadDailyQuests(d7); return q.claimed.played === false && q.claimed.won === false && q.claimed.vsAI === false; })());
check('舊存檔已完成的打一局可以補領 10',
    claimDailyQuestReward('played', d7) === 10 && balance() === 10);
check('舊存檔未完成的贏一局不能領',
    claimDailyQuestReward('won', d7) === false && balance() === 10);

// 6. 換日重置 claimed
store = {
    'matrix-duel-daily-quests': JSON.stringify({
        date: '2026-12-07', played: true, won: true, vsAI: true,
        claimed: { played: true, won: true, vsAI: true },
    }),
};
check('換日後 load 回今天全未完成且 claimed 全 false',
    (() => { const q = loadDailyQuests(d8); return q.date === '2026-12-08' && !q.played && !q.won && !q.vsAI && !q.claimed.played && !q.claimed.won && !q.claimed.vsAI; })());
resetEls();
renderDailyQuests(d8);
check('換日後大廳三行都寫未完成且按鈕藏起',
    els['daily-quest-play'].innerText === '今日任務：打一局（未完成）' &&
    els['daily-quest-win'].innerText === '今日任務：贏一局（未完成）' &&
    els['daily-quest-ai'].innerText === '今日任務：打一局電腦 AI（未完成）' &&
    els['daily-quest-play-claim'].style.display === 'none' &&
    els['daily-quest-win-claim'].style.display === 'none' &&
    els['daily-quest-ai-claim'].style.display === 'none');

// 7. 金幣寫入失敗不標已領取，之後還能領
store = questsDoneStore('2026-12-07');
setThrows = true;
check('金幣寫不進去時領取回 false',
    claimDailyQuestReward('played', d7) === false);
check('金幣寫入失敗後 claimed 還是 false',
    JSON.parse(store['matrix-duel-daily-quests']).claimed.played === false);
setThrows = false;
check('儲存恢復後同一任務還能領 10',
    claimDailyQuestReward('played', d7) === 10 && balance() === 10);

// 8. localStorage 讀不到時領取回 false 且不丟錯
store = questsDoneStore('2026-12-07');
getThrows = true;
check('localStorage 讀不到時領取回 false',
    claimDailyQuestReward('played', d7) === false);
getThrows = false;
check('localStorage 恢復後能正常領',
    claimDailyQuestReward('played', d7) === 10 && balance() === 10);

// 9. 資料損壞時重建預設值
store = { 'matrix-duel-daily-quests': 'garbage{' };
check('任務資料是亂碼時 load 回今天全未完成且 claimed 全 false',
    (() => { const q = loadDailyQuests(d7); return q.date === '2026-12-07' && !q.played && !q.won && !q.vsAI && !q.claimed.played && !q.claimed.won && !q.claimed.vsAI; })());
check('資料損壞後打完能正常標記再領',
    markDailyQuestsOnGameOver('p1', d7) === true &&
    claimDailyQuestReward('played', d7) === 10 && balance() === 10);
store = { 'matrix-duel-coins': 'garbage{' };
check('金幣資料是亂碼時餘額 0', balance() === 0);
check('金幣資料損壞後領任務照常加進餘額',
    (() => {
        store = {
            'matrix-duel-coins': 'garbage{',
            'matrix-duel-daily-quests': JSON.stringify(
                { date: '2026-12-07', played: false, won: true, vsAI: false,
                  claimed: { played: false, won: false, vsAI: false } }),
        };
        return claimDailyQuestReward('won', d7) === 20 && balance() === 20;
    })());

// 10. 任務獎勵不計入 AI 局每日上限 50
store = {
    'matrix-duel-coins': JSON.stringify({ balance: 0, date: '2026-12-07', aiEarnedToday: 50 }),
    'matrix-duel-daily-quests': JSON.stringify(
        { date: '2026-12-07', played: false, won: false, vsAI: true,
          claimed: { played: false, won: false, vsAI: false } }),
};
check('AI 計數已滿 50 時，領打電腦任務仍拿 5',
    claimDailyQuestReward('vsAI', d7) === 5 && balance() === 5);
check('領任務獎勵後 AI 計數還是 50',
    JSON.parse(store['matrix-duel-coins']).aiEarnedToday === 50);
lastCoinAwardRoomId = null;
currentRoomId = 'ai_1';
check('領完任務獎勵後 AI 局結算還是發 0（上限沒被任務獎勵吃掉）',
    awardCoinsForGame('win', true, d7) === 0 && balance() === 5);
currentRoomId = 'ai_123';

// 11. 投降算敗：只標 played，不標 won
store = {};
currentRoomId = 'match_1';
check('投降結算（winnerKey 是對方）標 played 不標 won',
    markDailyQuestsOnGameOver('p2', d7) === true &&
    isDailyQuestDone('play', d7) === true && isDailyQuestDone('win', d7) === false);
check('投降後打一局能領 10',
    claimDailyQuestReward('played', d7) === 10 && balance() === 10);
check('投降後贏一局不能領',
    claimDailyQuestReward('won', d7) === false && balance() === 10);

// 12. 觀戰不標任務，所以領不到
store = {};
myRole = 'spectator';
currentRoomId = 'match_1';
check('觀戰結算回 false',
    markDailyQuestsOnGameOver('p1', d7) === false);
check('觀戰後打一局不能領',
    claimDailyQuestReward('played', d7) === false && balance() === 0);
myRole = 'p1';

// 13. key 不合法不做事
store = questsDoneStore('2026-12-07');
check('questKey 不是 played/won/vsAI 時回 false',
    claimDailyQuestReward('bogus', d7) === false && balance() === 0);
check('questKey 用舊的 kind 名 play 時回 false',
    claimDailyQuestReward('play', d7) === false && balance() === 0);

// 14. 按鈕三種狀態
store = questsDoneStore('2026-12-07');
resetEls();
renderDailyQuests(d7);
check('已完成未領取時按鈕顯示且寫領取 10 金幣',
    els['daily-quest-play-claim'].style.display === '' &&
    els['daily-quest-play-claim'].disabled === false &&
    els['daily-quest-play-claim'].innerText === '領取 10 金幣');
check('已完成未領取時贏一局按鈕寫領取 20 金幣',
    els['daily-quest-win-claim'].innerText === '領取 20 金幣');
check('已完成未領取時打電腦按鈕寫領取 5 金幣',
    els['daily-quest-ai-claim'].innerText === '領取 5 金幣');
claimDailyQuestReward('played', d7);
check('領取後按鈕藏起且那行寫已領取',
    els['daily-quest-play-claim'].style.display === 'none' &&
    els['daily-quest-play'].innerText === '今日任務：打一局（已領取）');
store = {};
resetEls();
renderDailyQuests(d7);
check('未完成時三個按鈕都藏起',
    els['daily-quest-play-claim'].style.display === 'none' &&
    els['daily-quest-win-claim'].style.display === 'none' &&
    els['daily-quest-ai-claim'].style.display === 'none');
store = {};
getThrows = true;
resetEls();
renderDailyQuests(d7);
check('localStorage 讀不到時大廳三行清空且按鈕藏起',
    els['daily-quest-play'].innerText === '' &&
    els['daily-quest-win'].innerText === '' &&
    els['daily-quest-ai'].innerText === '' &&
    els['daily-quest-play-claim'].style.display === 'none');
getThrows = false;

// 15. 接線與文案
check('獎勵數額寫在程式裡（打一局 10、贏一局 20、打電腦 5）',
    script.includes('played: 10') && script.includes('won: 20') && script.includes('vsAI: 5'));
check('index.html 有三個領取按鈕且 onclick 帶正確 questKey',
    html.includes('id="daily-quest-play-claim"') &&
    html.includes("onclick=\"claimDailyQuestReward('played')\"") &&
    html.includes('id="daily-quest-win-claim"') &&
    html.includes("onclick=\"claimDailyQuestReward('won')\"") &&
    html.includes('id="daily-quest-ai-claim"') &&
    html.includes("onclick=\"claimDailyQuestReward('vsAI')\""));
check('index.html 領取按鈕預設藏起', html.includes('id="daily-quest-play-claim" class="daily-quest-claim" type="button" style="display:none"'));
check('style.css 有領取按鈕與任務行樣式',
    css.includes('.daily-quest-claim') && css.includes('.daily-quest-row'));
check('後端沒有為任務獎勵加東西',
    !server.includes('daily-quest') && !server.includes('QUEST_REWARDS') && !server.includes('claimDailyQuest'));
const questBlock = script.slice(script.indexOf('const DAILY_QUESTS_KEY'), script.indexOf('// ---- 本週對局數'));
check('任務顯示不用符號徽章',
    !/[▣◎⊙✓✕★☆]/.test(questBlock));
check('任務顯示沒有 emoji',
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(questBlock));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
