// tests/tutorial-game.test.js — 新手教學對局入口（製作人循環 20）
// 用法：node tests/tutorial-game.test.js（不需套件、不需啟動伺服器）
// 大廳有「新手教學」按鈕，點開一個三行說明（目標、30 秒蓋牌、AP 規則），
// 按「開始教學對局」就用簡單難度開一局電腦 AI；教學對局本身就是簡單
// AI 局，不另外做教學模式、不改 AI。關閉說明不開局。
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
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

// 教學彈窗那段 HTML：從 tutorial-modal 到下一個彈窗註解為止
const modalStart = html.indexOf('id="tutorial-modal"');
const modalEnd = html.indexOf('<!-- 好友對局邀請彈窗 -->', modalStart);
const modalHtml = html.slice(modalStart, modalEnd);
const bodyStart = modalHtml.indexOf('<div class="modal-body">');
const bodyEnd = modalHtml.indexOf('</div>', bodyStart);
const bodyHtml = modalHtml.slice(bodyStart, bodyEnd);
const lines = [...bodyHtml.matchAll(/<p>(.*?)<\/p>/g)].map(m => m[1]);

// 1. 大廳有新手教學按鈕，點開教學彈窗
check('大廳有新手教學按鈕，點開教學彈窗',
    html.includes('id="tutorial-btn"') && html.includes('onclick="toggleTutorial(true)"') && html.includes('新手教學'));
check('教學彈窗存在，預設隱藏',
    modalStart !== -1 && modalHtml.includes('style="display: none;"'));

// 2. 說明最多三行
check('說明只有三行', lines.length === 3);

// 3. 規則正確：目標、30 秒、AP
check('第一行寫目標是衝鋒撞國王',
    lines[0] && lines[0].includes('衝鋒') && lines[0].includes('國王'));
check('第二行寫每回合 30 秒同時蓋牌',
    lines[1] && lines[1].includes('30 秒') && lines[1].includes('蓋牌'));
check('第三行寫 AP 開局 4 點、每回合加 2、上限 10',
    lines[2] && lines[2].includes('AP') && lines[2].includes('4 點') &&
    lines[2].includes('加 2') && lines[2].includes('上限 10'));

// 4. 說明文字與規則說明對得上（規則說明裡同一組數字）
check('規則說明也寫 30 秒同時提交與 AP 開局 4、上限 10',
    html.includes('每回合雙方有 30 秒思考並') && html.includes('初始擁有 4 AP') &&
    html.includes('上限為 10 AP'));

// 5. 說明文字沒有 emoji
const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
check('教學說明與按鈕文字沒有 emoji',
    !emojiRe.test(modalHtml) && !emojiRe.test('新手教學'));

// 6. 開始與關閉按鈕
check('開始按鈕叫 startTutorialGame',
    modalHtml.includes('onclick="startTutorialGame()"') && modalHtml.includes('開始教學對局'));
check('關閉按鈕只關彈窗，不開局',
    modalHtml.includes('onclick="toggleTutorial(false)"') && modalHtml.includes('先不打'));

// ---- 抽出 startAIGame 與教學函式，用假 DOM 跑行為 ----
function makeEl(value) {
    return { innerText: '', innerHTML: '', style: {}, value: value ?? '' };
}
let emitted = [];
const els = {
    'piece1-select': makeEl('assault'),
    'piece2-select': makeEl('defense'),
    'ai-difficulty-select': makeEl('hard'),
    'lobby-status': makeEl(),
    'tutorial-modal': makeEl(),
};
global.document = { getElementById: (id) => els[id] || null };
global.alert = () => { throw new Error('不該跳 alert'); };
global.socket = { emit: (ev, data) => emitted.push({ ev, data }) };

const fnStart = script.indexOf('function startAIGame()');
const fnEnd = script.indexOf('// ---- 投降機制 ----', fnStart);
eval(script.slice(fnStart, fnEnd));

// 7. 關閉說明不開局
els['tutorial-modal'].style.display = 'flex';
emitted = [];
toggleTutorial(false);
check('關閉說明只藏起彈窗，不發開局請求',
    els['tutorial-modal'].style.display === 'none' && emitted.length === 0);
toggleTutorial(true);
check('打開說明顯示彈窗', els['tutorial-modal'].style.display === 'flex');

// 8. 開始教學對局用簡單難度開 AI 局
els['ai-difficulty-select'].value = 'hard';
els['tutorial-modal'].style.display = 'flex';
emitted = [];
startTutorialGame();
check('開始教學對局把難度選單切回簡單',
    els['ai-difficulty-select'].value === 'easy');
check('開始教學對局關掉彈窗',
    els['tutorial-modal'].style.display === 'none');
check('開始教學對局發 joinAIRoom，難度是 easy',
    emitted.length === 1 && emitted[0].ev === 'joinAIRoom' &&
    emitted[0].data.difficulty === 'easy');
check('教學對局用大廳選好的陣容開局',
    JSON.stringify(emitted[0].data.pieces) === JSON.stringify(['assault', 'defense']));

// 9. 難度選單本來就是簡單時，教學對局一樣開簡單
els['ai-difficulty-select'].value = 'easy';
emitted = [];
startTutorialGame();
check('難度本來就是簡單，教學對局還是 easy',
    emitted.length === 1 && emitted[0].data.difficulty === 'easy');

// 10. startAIGame 的難度白名單還在，教學沒有繞過它
check('startAIGame 仍用 easy/normal/hard 白名單驗證',
    script.includes("['easy', 'normal', 'hard'].includes(difficultyEl.value)"));

// 11. 後端沒動：server.js 沒有教學相關程式
check('server.js 沒有教學相關程式，AI 邏輯沒改',
    !server.includes('tutorial') && !server.includes('Tutorial'));

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
