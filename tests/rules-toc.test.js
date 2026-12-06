// tests/rules-toc.test.js — 規則 modal 資訊分層（v1.06，提案 2 剩餘切片）
// 用法：node tests/rules-toc.test.js（不需套件、不需啟動伺服器）
// 只測靜態結構與 toggleRules 的捲動重置；不動 server.js、
// 不動配對與結算、不動 18 秒計時器契約。
const fs = require('fs');
const path = require('path');

let pass = 0;
let fail = 0;
function check(name, ok) {
    if (ok) { pass++; console.log(`PASS ${name}`); }
    else { fail++; console.log(`FAIL ${name}`); }
}

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

// 1. 目錄存在，5 個錨點連結齊全
check('目錄 nav#rules-toc 存在', html.includes('<nav id="rules-toc" class="rules-toc">'));
const targets = ['rules-core', 'rules-pieces', 'rules-ap', 'rules-priority', 'rules-win'];
for (const id of targets) {
    check(`目錄有連結到 #${id}`, html.includes(`href="#${id}"`));
    check(`區段 id="${id}" 恰好出現一次`, html.split(`id="${id}"`).length - 1 === 1);
}

// 2. 每個區段末尾都有回目錄連結（5 個；目錄的 5 條連結指到各區，不算在內）
check('回目錄連結共 5 個', html.split('class="rules-back-link"').length - 1 === 5);
check('回目錄都指回 #rules-toc', html.split('href="#rules-toc"').length - 1 === 5);

// 3. 過期標題已修正：6 種，不是 5 種
check('兵種標題已改為 6 種選 2 種', html.includes('兵種能力 (6種選2種'));
check('不再有 5 種選 2 種的舊標題', !html.includes('5種選2種'));

// 4. CSS：平滑捲動、錨點不被標題遮住、目錄樣式
check('modal-body 有 scroll-behavior: smooth', css.includes('scroll-behavior: smooth'));
check('rules-section 有 scroll-margin-top', css.includes('scroll-margin-top: 10px'));
check('有 .rules-toc 樣式', css.includes('.rules-toc {'));
check('有 .rules-back-link 樣式', css.includes('.rules-back-link {'));

// 5. toggleRules：打開時把 modal-body 捲回頂部（目錄）
const funcStart = script.indexOf('function toggleRules');
const funcEnd = script.indexOf('\nfunction backToLobby', funcStart);
check('toggleRules 函式存在', funcStart !== -1 && funcEnd !== -1);
const extracted = script.slice(funcStart, funcEnd);
check('toggleRules 開啟時重置 scrollTop', extracted.includes("body.scrollTop = 0"));
check('toggleRules 只在開啟時重置（關閉不重置）', extracted.includes('if (show)'));

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
