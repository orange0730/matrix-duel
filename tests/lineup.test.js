// tests/lineup.test.js — 推薦陣容一鍵選取（v1.06，提案 2 低風險切片）
// 用法：node tests/lineup.test.js（不需套件、不需啟動伺服器）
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

// 1. HTML 有三顆推薦按鈕與說明文字區
check('HTML 有均衡開局按鈕', html.includes(`applyRecommendedLineup('assault', 'defense')`));
check('HTML 有刺殺快攻按鈕', html.includes(`applyRecommendedLineup('assassin', 'disrupter')`));
check('HTML 有鐵壁防守按鈕', html.includes(`applyRecommendedLineup('bastion', 'defense')`));
check('HTML 有 lineup-desc 說明區', html.includes('id="lineup-desc"'));

// 2. script.js 有三組推薦陣容與說明
check('script 有三組推薦陣容', ['assault,defense', 'assassin,disrupter', 'bastion,defense']
    .every(k => script.includes(`'${k}'`)));
check('applyRecommendedLineup 會擋重複選角', script.includes('if (!p1Select || !p2Select || p1 === p2) return;'));
check('applyRecommendedLineup 會呼叫 onPieceSelectChange', script.includes('onPieceSelectChange();'));

// 3. 功能測試：用假 document 執行抽出的函式
const constStart = script.indexOf('const RECOMMENDED_LINEUPS');
const constEnd = script.indexOf('};', constStart) + 2;
const funcStart = script.indexOf('function applyRecommendedLineup');
const funcEnd = script.indexOf('\nfunction onPieceSelectChange', funcStart);
const extracted = script.slice(constStart, constEnd) + '\n' +
    'globalThis.globalThis.__onPieceCalled = false;\n' +
    'function onPieceSelectChange() { globalThis.__onPieceCalled = true; }\n' +
    script.slice(funcStart, funcEnd) + '\n';

const elements = {
    'piece1-select': { value: 'assault' },
    'piece2-select': { value: 'defense' },
    'lineup-desc': { innerText: '' },
};
global.document = { getElementById: (id) => elements[id] || null };
eval(extracted);

applyRecommendedLineup('assassin', 'disrupter');
check('點刺殺快攻後第一部隊變刺客', elements['piece1-select'].value === 'assassin');
check('點刺殺快攻後第二部隊變干擾者', elements['piece2-select'].value === 'disrupter');
check('點刺殺快攻後說明文字更新', elements['lineup-desc'].innerText.includes('刺殺快攻'));
check('點推薦陣容會觸發去重檢查', globalThis.__onPieceCalled === true);

globalThis.__onPieceCalled = false;
applyRecommendedLineup('defense', 'defense');
check('重複選角時不改下拉選單', elements['piece1-select'].value === 'assassin' && elements['piece2-select'].value === 'disrupter');
check('重複選角時不觸發去重檢查', globalThis.__onPieceCalled === false);

console.log(`\n${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
