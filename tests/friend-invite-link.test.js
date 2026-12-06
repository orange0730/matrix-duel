// tests/friend-invite-link.test.js — 好友房間邀請連結（製作人循環 11）
// 用法：node tests/friend-invite-link.test.js（不需套件、不需啟動伺服器）
// 創建好友房後顯示邀請連結（遊戲網址加 ?room=房間碼），點按鈕複製；
// 對方打開連結進站後，房間碼自動填進加入欄位，提醒他按加入，不直接幫他加入，
// 讓他先選好自己的陣容。連結只帶房間碼，不帶任何個人資料。新文字不用 emoji。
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

// 假 DOM
function makeEl() {
    return { innerText: '', innerHTML: '', value: '', className: '', style: {} };
}
let els = {};
function resetEls() {
    els = {
        'room-input': makeEl(),
        'lobby-status': makeEl(),
    };
}
resetEls();
let execCommandResult = true;
let lastTextarea = null;
global.document = {
    getElementById: (id) => els[id] || null,
    createElement: () => {
        lastTextarea = { value: '', select() {} };
        return lastTextarea;
    },
    body: { appendChild() {}, removeChild() {} },
    execCommand: () => execCommandResult,
};
global.window = { location: { search: '', origin: 'https://matrix.wudodo.me' } };
let clipboardText = null;
let clipboardShouldFail = false;
Object.defineProperty(globalThis, 'navigator', {
    value: {
        clipboard: {
            writeText: (t) => {
                if (clipboardShouldFail) return Promise.reject(new Error('denied'));
                clipboardText = t;
                return Promise.resolve();
            },
        },
    },
    configurable: true,
});

// 攔截 setTimeout：只記下回呼，不立刻執行，測試再手動觸發
let timers = [];
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn) => { timers.push(fn); return 0; };
function runTimers() { const t = timers; timers = []; t.forEach((fn) => fn()); }

var currentInviteLink = null;
const funcStart = script.indexOf('function buildInviteLink');
const funcEnd = script.indexOf('// ---- 遊戲操作與提交 ----', funcStart);
const extracted = script.slice(funcStart, funcEnd);
eval(extracted);

// 1. 連結格式
check('連結格式正確',
    buildInviteLink('https://matrix.wudodo.me', '123456') === 'https://matrix.wudodo.me/?room=123456');
check('連結網址尾端斜線不重複',
    buildInviteLink('https://matrix.wudodo.me/', '123456') === 'https://matrix.wudodo.me/?room=123456');
check('本機網址也能組連結',
    buildInviteLink('http://localhost:3000', '654321') === 'http://localhost:3000/?room=654321');
check('連結只有房間碼，沒有其他參數與個人資料',
    buildInviteLink('https://matrix.wudodo.me', '123456') === 'https://matrix.wudodo.me/?room=123456');

// 2. 房間碼驗證
check('房間碼少於 6 位不組連結', buildInviteLink('https://matrix.wudodo.me', '12345') === null);
check('房間碼多於 6 位不組連結', buildInviteLink('https://matrix.wudodo.me', '1234567') === null);
check('房間碼含字母不組連結', buildInviteLink('https://matrix.wudodo.me', 'abcdef') === null);
check('房間碼含字母數字混合不組連結', buildInviteLink('https://matrix.wudodo.me', '12345a') === null);
check('房間碼空字串不組連結', buildInviteLink('https://matrix.wudodo.me', '') === null);
check('房間碼不是字串不組連結', buildInviteLink('https://matrix.wudodo.me', 123456) === null);
check('網址缺失不組連結',
    buildInviteLink('', '123456') === null && buildInviteLink(null, '123456') === null);

// 3. 從網址參數讀房間碼
check('讀到正確的房間碼', parseInviteRoomCode('?room=654321') === '654321');
check('房間碼後面還有其他參數也讀得到', parseInviteRoomCode('?room=123456&x=1') === '123456');
check('房間碼不在第一個參數也讀得到', parseInviteRoomCode('?x=1&room=999999') === '999999');
check('房間碼少於 6 位當作沒有', parseInviteRoomCode('?room=123') === null);
check('房間碼是字母當作沒有', parseInviteRoomCode('?room=abcdef') === null);
check('沒有參數當作沒有', parseInviteRoomCode('') === null && parseInviteRoomCode('?x=1') === null);

// 4. 自動填入加入欄位
resetEls();
global.window.location.search = '?room=246810';
const applied = applyInviteRoomCode();
check('自動填入回傳房間碼', applied === '246810');
check('自動填入寫進加入欄位', els['room-input'].value === '246810');
check('自動填入後提示按加入', els['lobby-status'].innerText === '已填入好友給的房間碼，按加入就可以開局。');

resetEls();
global.window.location.search = '';
check('沒有邀請參數不填欄位', applyInviteRoomCode() === null && els['room-input'].value === '');
resetEls();
global.window.location.search = '?room=12';
check('無效房間碼不填欄位', applyInviteRoomCode() === null && els['room-input'].value === '');
resetEls();
delete els['room-input'];
global.window.location.search = '?room=246810';
check('加入欄位不存在時不報錯', applyInviteRoomCode() === null);

// 5. 複製邀請連結
(async () => {
    currentInviteLink = 'https://matrix.wudodo.me/?room=123456';
    const btn = makeEl();
    btn.innerText = '複製邀請連結';
    clipboardText = null;
    clipboardShouldFail = false;
    const ok = await copyInviteLink(btn);
    check('複製成功回傳 true', ok === true);
    check('複製成功寫入的文字是邀請連結', clipboardText === 'https://matrix.wudodo.me/?room=123456');
    check('複製成功按鈕顯示已複製', btn.innerText === '已複製');
    runTimers();
    check('兩秒後按鈕恢復複製邀請連結', btn.innerText === '複製邀請連結');

    const btn2 = makeEl();
    btn2.innerText = '複製邀請連結';
    clipboardShouldFail = true;
    const ok2 = await copyInviteLink(btn2);
    check('複製失敗回傳 false', ok2 === false);
    check('複製失敗按鈕顯示複製失敗，不假裝成功', btn2.innerText === '複製失敗');
    runTimers();
    check('複製失敗兩秒後按鈕恢復', btn2.innerText === '複製邀請連結');

    const btn3 = makeEl();
    btn3.innerText = '複製邀請連結';
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    execCommandResult = true;
    lastTextarea = null;
    const ok3 = await copyInviteLink(btn3);
    check('備用路徑複製成功回傳 true', ok3 === true);
    check('備用路徑寫入的文字正確', lastTextarea && lastTextarea.value === 'https://matrix.wudodo.me/?room=123456');
    check('備用路徑按鈕顯示已複製', btn3.innerText === '已複製');

    const btn4 = makeEl();
    btn4.innerText = '複製邀請連結';
    execCommandResult = false;
    const ok4 = await copyInviteLink(btn4);
    check('備用路徑失敗回傳 false', ok4 === false);
    check('備用路徑失敗按鈕顯示複製失敗', btn4.innerText === '複製失敗');

    currentInviteLink = null;
    const btn5 = makeEl();
    btn5.innerText = '複製邀請連結';
    const ok5 = await copyInviteLink(btn5);
    check('沒有邀請連結時複製回傳 false', ok5 === false);
    check('沒有邀請連結時按鈕顯示複製失敗', btn5.innerText === '複製失敗');

    // 6. 接線：創建房間後顯示連結與複製按鈕，進站時自動填入
    check('創建房間後用網址與房間碼組邀請連結',
        script.includes('buildInviteLink(window.location.origin, roomId)'));
    check('創建房間後顯示邀請連結文字',
        script.includes('invite-link-text'));
    check('創建房間後顯示複製按鈕',
        script.includes('copy-invite-btn') && script.includes('onclick="copyInviteLink(this)"'));
    check('進站時執行自動填入',
        script.includes('applyInviteRoomCode();'));
    check('加入房間仍用輸入欄位的房間碼送出',
        script.includes("socket.emit('joinPrivateRoom', { roomId: code, pieces: [p1, p2] })"));

    // 7. 新文字不用 emoji
    check('邀請連結相關新文字沒有 emoji',
        !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(extracted));

    global.setTimeout = realSetTimeout;
    console.log(`\n${pass} 通過，${fail} 失敗`);
    process.exit(fail ? 1 : 0);
})();
