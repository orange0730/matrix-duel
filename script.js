// script.js
const SUPABASE_URL = "https://rhngwabcxhpgujgdwyrw.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJobmd3YWJjeGhwZ3VqZ2R3eXJ3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA5MjA2NTAsImV4cCI6MjA5NjQ5NjY1MH0.BFR_VCch3bnMy6NRJ7ARGcAgFyHRlcU_h8ZoCsMh6DU";
const supabaseClient = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

let socket = null;
let currentUser = null; // 儲存登入會員資訊

let myRole = null;
let currentRoomId = null;
let gameState = null;
let isGameOver = false;
let selectedPiece = null; // 'king' | 'assault' | 'defense' | null
let controlsLocked = false;
let currentRound = 1; // 新手提示用：本機計的回合數，gameStart 新局歸 1，每結算一回合加 1
let timerInterval = null;
let localHistory = [];

// 排隊轉 AI 用：目前在線人數、已等待秒數、等待文字計時器、改打 AI 的再次詢問計時器
let onlineCount = 0;
let matchmakingWaitSeconds = 0;
let matchmakingWaitInterval = null;
let matchmakingAiPromptTimer = null;
const QUEUE_AI_WAIT_SECONDS = 18; // 與後端 QUEUE_AI_TIMEOUT_MS 一致

// 訪客識別：存在 localStorage，重連後仍認得同一名訪客，才能回到同一局
function getGuestId() {
    try {
        let id = localStorage.getItem('matrix-duel-guest-id');
        if (!id) {
            id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
            localStorage.setItem('matrix-duel-guest-id', id);
        }
        return id;
    } catch (e) {
        return null;
    }
}

// ---- Socket 連線與監聽器重構 ----
// 我的排名顯示文字；資料不完整時回傳 null，前端把那行藏起來
function formatMyRank(data) {
    if (!data || !Number.isFinite(data.rank) || !Number.isFinite(data.total) || !Number.isFinite(data.mmr)) return null;
    return `我的排名：第 ${data.rank} 名，共 ${data.total} 名，Elo ${data.mmr}`;
}

// 排行榜前三名那行加左側邊線顏色（製作人循環 26）：只回傳樣式類別，不改數字與文字。
// 排行榜勝率文字（製作人循環 27）：勝場除以總場次，四捨五入到整數。
// 總場次是 0 或 wins/losses 缺失時不顯示勝率，不顯示 0% 或 NaN。
function formatLeaderboardStats(entry) {
    const wins = entry && entry.wins;
    const losses = entry && entry.losses;
    if (!Number.isFinite(wins) || !Number.isFinite(losses) || wins < 0 || losses < 0) return '';
    const total = wins + losses;
    if (total <= 0) return `${wins}勝 / ${losses}敗`;
    const rate = Math.round((wins / total) * 100);
    return `${wins}勝 / ${losses}敗 (勝率 ${rate}%)`;
}

function leaderboardRowClass(rank) {
    if (rank === 1) return ' leaderboard-top1';
    if (rank === 2) return ' leaderboard-top2';
    if (rank === 3) return ' leaderboard-top3';
    return '';
}

function initSocket(initialToken = null) {
    if (socket) {
        socket.disconnect();
    }
    const socketUrl = window.location.protocol === 'file:' ? "http://localhost:3000" : undefined;
    socket = io(socketUrl, {
        auth: (cb) => {
            if (supabaseClient) {
                supabaseClient.auth.getSession().then(({ data: { session } }) => {
                    cb({ token: session ? session.access_token : null, guestId: getGuestId() });
                }).catch(() => {
                    cb({ token: null, guestId: getGuestId() });
                });
            } else {
                cb({ token: null, guestId: getGuestId() });
            }
        }
    });
    bindSocketEvents();
}

// ---- 導覽與說明控制 ----
function toggleRules(show) {
    document.getElementById('rules-modal').style.display = show ? 'flex' : 'none';
    // 每次打開規則都從目錄開始，不沿用上次捲到的位置
    if (show) {
        const body = document.querySelector('#rules-modal .modal-body');
        if (body) body.scrollTop = 0;
    }
}

// 共用頁面內確認彈窗（製作人循環 22）：投降、返回大廳、刪除好友
// 都走這裡，不再用瀏覽器 confirm()。確認才執行傳進來的動作，
// 取消什麼都不做；彈窗關閉後動作會清掉，不會留著被誤觸。
let inlineConfirmAction = null;

function showInlineConfirm(message, onConfirm) {
    inlineConfirmAction = typeof onConfirm === 'function' ? onConfirm : null;
    const textEl = document.getElementById('inline-confirm-text');
    if (textEl) textEl.innerText = message;
    const el = document.getElementById('inline-confirm-modal');
    if (el) el.style.display = 'flex';
}

function hideInlineConfirm() {
    const el = document.getElementById('inline-confirm-modal');
    if (el) el.style.display = 'none';
    inlineConfirmAction = null;
}

function confirmInlineConfirm() {
    const action = inlineConfirmAction;
    hideInlineConfirm();
    if (action) action();
}

function cancelInlineConfirm() {
    hideInlineConfirm();
}

// 共用頁面內提示（製作人循環 23）：取代瀏覽器 alert()。
// 畫面下方出現一行文字，幾秒後自動消失；提示本身不接點擊，
// 出現時其他按鈕照樣能按。所有提示都走這裡，不再用 alert()。
const TOAST_DURATION_MS = 3500;
let toastTimerId = null;

function showToast(message) {
    const textEl = document.getElementById('toast-text');
    if (textEl) textEl.innerText = message;
    const el = document.getElementById('toast');
    if (el) el.style.display = 'block';
    if (toastTimerId !== null) clearTimeout(toastTimerId);
    toastTimerId = setTimeout(hideToast, TOAST_DURATION_MS);
}

function hideToast() {
    if (toastTimerId !== null) { clearTimeout(toastTimerId); toastTimerId = null; }
    const el = document.getElementById('toast');
    if (el) el.style.display = 'none';
}

function backToLobby() {
    // 離開大廳等待狀態：停止排隊等待計時與改打 AI 的再次詢問
    stopMatchmakingTimer();

    // 如果正在觀戰，通知後端離開觀戰
    if (socket && myRole === 'spectator') {
        socket.emit('leaveSpectating', currentRoomId);
        finishBackToLobby();
    } else if (socket && currentRoomId && !isGameOver) {
        // 如果正在進行遊戲，主動退回大廳即視同投降
        showInlineConfirm("您正在對局中，返回大廳將視同投降認輸。確定要離開嗎？", () => {
            socket.emit('surrender', currentRoomId);
            finishBackToLobby();
        });
    } else {
        finishBackToLobby();
    }
}

function finishBackToLobby() {
    // 如果在配對中，通知後端離開排隊
    if (socket) {
        socket.emit('leaveMatchmaking');
    }
    
    // 重置計時器
    stopClientTimer();
    
    // 重置前端介面狀態
    document.getElementById('lobby').style.display = 'block';
    document.getElementById('game-stage').style.display = 'none';
    document.getElementById('lobby-status').innerText = '';
    renderAiPracticeRecord();
    renderDailyGameStatus();
    renderDailyQuests();
    renderCoins();
    document.querySelectorAll('.action-buttons button').forEach(btn => btn.disabled = false);
    selectedPiece = null;
    controlsLocked = false;
    
    // 請求最新歷史紀錄與進行中遊戲
    if (socket) {
        socket.emit('requestHistory');
    }
}

// ---- 動態看板匹配 ----
// 排隊倒數（v1.06，提案 1 低風險切片）：只顯示，不改計時邏輯。
// 18 秒到時由後端 queueTimeout 觸發詢問，拒絕後 startMatchmakingTimer
// 會把 matchmakingWaitSeconds 歸零重算，倒數自然回到 18 秒。
function updateMatchmakingStatus() {
    const statusEl = document.getElementById('lobby-status');
    if (!statusEl) return;
    // 伺服器回覆若有延遲，已等待秒數可能超過 18，夾在 0 秒不顯示負數。
    const aiPromptInSeconds = Math.max(0, QUEUE_AI_WAIT_SECONDS - matchmakingWaitSeconds);
    statusEl.innerText = `進入隊列，等待對手中...（已等待 ${matchmakingWaitSeconds} 秒，目前在線 ${onlineCount} 人，${aiPromptInSeconds} 秒後會問你要不要打 AI）`;
}

function stopMatchmakingTimer() {
    if (matchmakingWaitInterval) {
        clearInterval(matchmakingWaitInterval);
        matchmakingWaitInterval = null;
    }
    if (matchmakingAiPromptTimer) {
        clearTimeout(matchmakingAiPromptTimer);
        matchmakingAiPromptTimer = null;
    }
}

function startMatchmakingTimer() {
    stopMatchmakingTimer();
    hideQueueAiPrompt();
    matchmakingWaitSeconds = 0;
    updateMatchmakingStatus();
    matchmakingWaitInterval = setInterval(() => {
        matchmakingWaitSeconds += 1;
        updateMatchmakingStatus();
    }, 1000);
}

// 排隊轉 AI 提示（製作人循環 21）：頁面內按鈕，不用瀏覽器 confirm()。
// 排隊逾時仍無人：顯示提示列；按「打電腦」改打 AI，按「繼續等」就留在
// 排隊裡，18 秒後再問一次；不按任何按鈕就一直留在排隊，不會自動轉 AI。
let queueAiPromptData = null;

function hideQueueAiPrompt() {
    const el = document.getElementById('queue-ai-prompt');
    if (el) el.style.display = 'none';
    queueAiPromptData = null;
}

function promptSwitchToAI(data) {
    // 正在對局中就不詢問（以遊戲畫面是否顯示為準；currentRoomId / isGameOver
    // 在返回大廳後仍保留上一場的值，不能拿來判斷）
    if (!socket || document.getElementById('game-stage').style.display === 'block') return;
    stopMatchmakingTimer();
    const waited = data?.waitedMs ? Math.round(data.waitedMs / 1000) : QUEUE_AI_WAIT_SECONDS;
    const online = data?.onlineCount ?? onlineCount;
    queueAiPromptData = data;
    const textEl = document.getElementById('queue-ai-prompt-text');
    if (textEl) textEl.innerText = `等了一陣子還沒人，要不要先打電腦？（已排隊 ${waited} 秒，目前在線 ${online} 人；AI 局為單人練習，不計 Elo 積分）`;
    const el = document.getElementById('queue-ai-prompt');
    if (el) el.style.display = 'block';
}

function acceptQueueAiPrompt() {
    hideQueueAiPrompt();
    if (!socket) return;
    socket.emit('leaveMatchmaking');
    startAIGame();
}

function declineQueueAiPrompt() {
    const data = queueAiPromptData;
    hideQueueAiPrompt();
    startMatchmakingTimer();
    matchmakingAiPromptTimer = setTimeout(() => promptSwitchToAI(data), QUEUE_AI_WAIT_SECONDS * 1000);
}

function startMatchmaking(targetId = null) {
    if (!socket) return showToast("伺服器未連線");
    const p1 = document.getElementById('piece1-select').value;
    const p2 = document.getElementById('piece2-select').value;
    if (p1 === p2) return showToast("第一部隊與第二部隊不可重複");

    if (targetId) {
        document.getElementById('lobby-status').innerText = `正在主動挑戰玩家 (${targetId.substring(0,5)})...`;
    } else {
        startMatchmakingTimer();
    }
    socket.emit('joinMatchmaking', { targetId, pieces: [p1, p2] });
}

function startAIGame() {
    if (!socket) return showToast("伺服器未連線");
    const p1 = document.getElementById('piece1-select').value;
    const p2 = document.getElementById('piece2-select').value;
    if (p1 === p2) return showToast("第一部隊與第二部隊不可重複");

    const difficultyEl = document.getElementById('ai-difficulty-select');
    const difficulty = difficultyEl && ['easy', 'normal', 'hard'].includes(difficultyEl.value) ? difficultyEl.value : 'easy';
    currentAiDifficulty = difficulty;
    document.getElementById('lobby-status').innerText = "正在建立電腦對局...";
    socket.emit('joinAIRoom', { pieces: [p1, p2], difficulty });
}

// ---- 新手教學對局（製作人循環 20）----
// 教學對局就是簡單難度的電腦 AI 局，不另外做教學模式、不改 AI。
function toggleTutorial(show) {
    document.getElementById('tutorial-modal').style.display = show ? 'flex' : 'none';
}
function startTutorialGame() {
    const difficultyEl = document.getElementById('ai-difficulty-select');
    if (difficultyEl) difficultyEl.value = 'easy';
    toggleTutorial(false);
    startAIGame();
}

// ---- 投降機制 ----
function triggerSurrender() {
    if (isGameOver || !currentRoomId || !socket) return;
    showInlineConfirm("確定要宣佈投降（認輸）嗎？", () => {
        socket.emit('surrender', currentRoomId);
    });
}

// ---- 好友對戰與房間邏輯 ----
function createPrivate() { 
    if (!socket) return showToast("伺服器未連線");
    const p1 = document.getElementById('piece1-select').value;
    const p2 = document.getElementById('piece2-select').value;
    if (p1 === p2) return showToast("第一部隊與第二部隊不可重複");

    socket.emit('createPrivateRoom', { pieces: [p1, p2] }); 
}
function joinPrivate() {
    if (!socket) return showToast("伺服器未連線");
    const code = document.getElementById('room-input').value;
    if (!code) return;

    const p1 = document.getElementById('piece1-select').value;
    const p2 = document.getElementById('piece2-select').value;
    if (p1 === p2) return showToast("第一部隊與第二部隊不可重複");

    socket.emit('joinPrivateRoom', { roomId: code, pieces: [p1, p2] });
}

// ---- 好友房間邀請連結 ----
// 房間碼就是房間編號，6 位數字。連結只帶房間碼，不帶任何個人資料。
let currentInviteLink = null;

// 組邀請連結：網址加 ?room=房間碼。房間碼不是 6 位數字就回傳 null。
function buildInviteLink(origin, roomCode) {
    if (typeof origin !== 'string' || !origin) return null;
    if (typeof roomCode !== 'string' || !/^\d{6}$/.test(roomCode)) return null;
    return `${origin.replace(/\/$/, '')}/?room=${roomCode}`;
}

// 從網址參數讀房間碼：只有 6 位數字才算數，其他都當作沒有。
function parseInviteRoomCode(search) {
    if (typeof search !== 'string' || !search) return null;
    const code = new URLSearchParams(search).get('room');
    return code && /^\d{6}$/.test(code) ? code : null;
}

// 開啟帶 ?room= 的連結進站時，把房間碼填進加入欄位，提醒對方按加入。
// 不直接幫對方加入，讓他先選好自己的陣容再按加入。
function applyInviteRoomCode() {
    if (typeof window === 'undefined' || !window.location) return null;
    const code = parseInviteRoomCode(window.location.search);
    if (!code) return null;
    const input = document.getElementById('room-input');
    const status = document.getElementById('lobby-status');
    if (!input) return null;
    input.value = code;
    if (status) status.innerText = '已填入好友給的房間碼，按加入就可以開局。';
    return code;
}

// 複製邀請連結到剪貼簿：成功顯示已複製，失敗顯示複製失敗，兩秒後恢復原文字
function copyInviteLink(btn) {
    const restore = () => { if (btn) btn.innerText = '複製邀請連結'; };
    if (!currentInviteLink) {
        if (btn) { btn.innerText = '複製失敗'; setTimeout(restore, 2000); }
        return Promise.resolve(false);
    }
    const done = (ok) => {
        if (btn) {
            btn.innerText = ok ? '已複製' : '複製失敗';
            setTimeout(restore, 2000);
        }
        return ok;
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(currentInviteLink).then(() => done(true)).catch(() => done(false));
    }
    try {
        const ta = document.createElement('textarea');
        ta.value = currentInviteLink;
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return Promise.resolve(done(!!ok));
    } catch (e) {
        return Promise.resolve(done(false));
    }
}

// ---- 遊戲操作與提交 ----
function sendAction(action) {
    if (isGameOver || controlsLocked) return;
    socket.emit('submitAction', { roomId: currentRoomId, action: action });
    lockControls('已蓋牌，等待對方交牌...');
}

// 變動位置並提交變陣
function selectTargetGrid(offsetX, offsetY) {
    if (!selectedPiece || controlsLocked) return;
    const actionPayload = {
        type: 'INNER',
        payload: { piece: selectedPiece, targetOffset: { x: offsetX, y: offsetY } }
    };
    socket.emit('submitAction', { roomId: currentRoomId, action: actionPayload });
    lockControls('已蓋牌，等待對方交牌...');
}

function lockControls(msg) {
    document.getElementById('action-status').innerText = msg;
    document.querySelectorAll('.action-buttons button').forEach(btn => btn.disabled = true);
    controlsLocked = true;
    selectedPiece = null;
    renderBoard();
}

// 觀戰列表：對局類型標籤，只用後端給的 type
function formatGameType(type) {
    if (type === 'matchmaking') return '隨機匹配';
    if (type === 'private') return '好友房';
    return '對局';
}

// 觀戰列表：進行時間，不到 1 分鐘就直說，超過 1 小時顯示時分
function formatElapsedTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    if (seconds < 60) return '不到 1 分鐘';
    const totalMinutes = Math.floor(seconds / 60);
    if (totalMinutes < 60) return `${totalMinutes} 分 ${seconds % 60} 秒`;
    return `${Math.floor(totalMinutes / 60)} 時 ${totalMinutes % 60} 分`;
}

// 觀戰列表：一局的顯示內容，只有公開資訊（雙方、回合、類型、進行時間、觀眾數）
function formatActiveGameItem(game) {
    if (!game || !game.roomId) return '';
    const elapsed = formatElapsedTime(game.elapsedSeconds);
    const elapsedText = elapsed ? `，已進行 ${elapsed}` : '';
    const rounds = Number.isFinite(game.roundsCount) ? game.roundsCount : 0;
    const spectators = Number.isFinite(game.spectatorCount) ? game.spectatorCount : 0;
    return `<span class="game-info">${formatGameType(game.type)} | <b>${game.p1}</b> vs <b>${game.p2}</b> (第 ${rounds} 回合${elapsedText})</span>` +
        `<span class="game-action">觀眾: ${spectators}人 <button class="spectate-btn" onclick="spectateGame('${game.roomId}')">觀戰</button></span>`;
}

function spectateGame(roomId) {
    if (socket) {
        socket.emit('spectateRoom', roomId);
    }
}

// ---- 計時器前端處理 ----
function startClientTimer(endTime, duration = 30000) {
    stopClientTimer();
    
    const timerContainer = document.getElementById('timer-container');
    const timerBar = document.getElementById('timer-bar');
    const timerText = document.getElementById('timer-text');
    
    timerContainer.style.display = 'block';
    
    function updateTimer() {
        const now = Date.now();
        const timeLeft = Math.max(0, endTime - now);
        const percentage = (timeLeft / duration) * 100;
        
        timerBar.style.width = `${percentage}%`;
        timerText.innerText = `⏳ 剩餘時間: ${Math.ceil(timeLeft / 1000)} 秒`;
        
        if (percentage < 30) {
            timerBar.style.backgroundColor = '#ef4444';
        } else if (percentage < 60) {
            timerBar.style.backgroundColor = '#eab308';
        } else {
            timerBar.style.backgroundColor = '#10b981';
        }
        
        if (timeLeft <= 0) {
            stopClientTimer();
        }
    }
    
    updateTimer();
    timerInterval = setInterval(updateTimer, 100);
}

function stopClientTimer() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
    document.getElementById('timer-container').style.display = 'none';
}

function showHistoryDetails(gameId) {
    const entry = localHistory.find(h => h.gameId === gameId);
    if (!entry) return;
    
    const bodyEl = document.getElementById('history-modal-body');
    bodyEl.innerHTML = '';
    
    const title = document.createElement('div');
    title.className = 'history-detail-title';
    title.innerHTML = `
        <p><b>房間 ID:</b> ${entry.gameId}</p>
        <p><b>對戰模式:</b> ${entry.mode === 'matchmaking' ? '隨機匹配' : '好友私房'}</p>
        <p><b>選手陣容:</b> 藍方 <b>${entry.p1}</b> vs 紅方 <b>${entry.p2}</b></p>
        <p><b>終局判定:</b> ${entry.endReason}</p>
        <p><b>總回合數:</b> ${entry.roundsCount} 回合</p>
        <hr style="border-color: #22223b; margin: 10px 0;">
    `;
    // 詳情頁戰報：有完整 apSpent 才顯示雙方 AP，並把這局戰報交給複製按鈕。
    // 舊紀錄沒有 apSpent 時什麼都不加，不顯示 0 或 undefined。
    const detailReport = entry.apSpent &&
        Number.isFinite(entry.apSpent.p1) &&
        Number.isFinite(entry.apSpent.p2) &&
        Number.isFinite(entry.roundsCount)
        ? { rounds: entry.roundsCount, apSpent: entry.apSpent, apSpentByRound: entry.apSpentByRound, lineups: entry.lineups }
        : null;
    const detailDurationText = formatGameDuration(entry.durationSeconds);
    if (detailReport) {
        currentBattleReport = detailReport;
        title.innerHTML += `
        <p><b>藍方累計消耗 AP：</b>${entry.apSpent.p1}</p>
        <p><b>紅方累計消耗 AP：</b>${entry.apSpent.p2}</p>
        ${formatGameOverLineups(detailReport)}
        ${detailDurationText ? `<p><b>對局用時：</b>${detailDurationText}</p>` : ''}
        ${formatBattleReportRounds(detailReport)}
        <button type="button" class="share-battle-report-btn" onclick="copyBattleReport(this)">複製戰報</button>
    `;
    } else {
        currentBattleReport = null;
    }
    bodyEl.appendChild(title);
    
    const logsContainer = document.createElement('div');
    logsContainer.className = 'history-detail-logs';
    if (entry.logs && entry.logs.length > 0) {
        entry.logs.forEach(logLine => {
            const block = document.createElement('div');
            block.className = 'history-log-block';
            block.innerText = logLine;
            logsContainer.appendChild(block);
        });
    } else {
        logsContainer.innerHTML = '<div>無詳細對局日誌。</div>';
    }
    bodyEl.appendChild(logsContainer);
    
    toggleHistoryModal(true);
}

function toggleHistoryModal(show) {
    document.getElementById('history-modal').style.display = show ? 'flex' : 'none';
}

function getPieceSVG(type, team, shieldCharges = 1, kingColor = null) {
    let color = team === 'p1' ? '#3b82f6' : '#ef4444';
    if (type === 'defense') {
        const charges = typeof shieldCharges === 'number' ? shieldCharges : 0;
        if (charges === 0) color = '#6b7280'; // 灰色
        else if (charges === 1) color = '#3b82f6'; // 藍色
        else if (charges === 2) color = '#a855f7'; // 紫色
        else if (charges === 3) color = '#fbbf24'; // 金色
    }
    
    if (type === 'king') {
        // 國王造型：有指定顏色時用造型色，否則用隊伍色。造型只換顏色，
        // 不改皇冠形狀，其他棋子也不受影響。
        const crownColor = kingColor || color;
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <circle cx="50" cy="50" r="42" stroke="${crownColor}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Crown Shape -->
            <path d="M 25,72 L 25,36 L 37.5,50 L 50,22 L 62.5,50 L 75,36 L 75,72 Z" fill="${crownColor}" opacity="0.9" filter="url(#glow-${team})" />
            <line x1="25" y1="72" x2="75" y2="72" stroke="#ffffff" stroke-width="3.5" />
            <line x1="25" y1="66" x2="75" y2="66" stroke="${crownColor}" stroke-width="2.5" />
            <!-- Crown Jewels (tip circles) -->
            <circle cx="25" cy="36" r="3.5" fill="#ffffff" />
            <circle cx="50" cy="22" r="4.5" fill="#ffffff" />
            <circle cx="75" cy="36" r="3.5" fill="#ffffff" />
            <circle cx="50" cy="52" r="5" fill="#ffffff" />
        </svg>
        `;
    } else if (type === 'assault') {
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Spearhead (Spear Triangle top) -->
            <polygon points="50,13 65,45 50,38 35,45" fill="${color}" opacity="0.9" filter="url(#glow-${team})" />
            <!-- Spear shaft -->
            <line x1="50" y1="38" x2="50" y2="84" stroke="${color}" stroke-width="3.5" filter="url(#glow-${team})" />
            <line x1="50" y1="13" x2="50" y2="65" stroke="#ffffff" stroke-width="2" />
            <!-- Crossguard / Hilt -->
            <path d="M 32,46 Q 50,54 68,46" fill="none" stroke="#ffffff" stroke-width="2.5" />
            <!-- Side blades/spikes -->
            <path d="M 42,42 L 30,52 M 58,42 L 70,52" stroke="${color}" stroke-width="2.2" />
        </svg>
        `;
    } else if (type === 'defense') {
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-shield-${team}-${shieldCharges}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Shield Outline -->
            <path d="M 22,22 L 78,22 C 78,55 50,85 50,85 C 50,85 22,55 22,22 Z" stroke="${color}" stroke-width="3.5" fill="none" filter="url(#glow-shield-${team}-${shieldCharges})" />
            <!-- Inner Solid Shield -->
            <path d="M 29,28 L 71,28 C 71,51 50,74 50,74 C 50,74 29,51 29,28 Z" fill="${color}" opacity="0.8" />
            <!-- Cross details -->
            <line x1="50" y1="22" x2="50" y2="74" stroke="#ffffff" stroke-width="2.5" />
            <path d="M 29,40 L 71,40" stroke="#ffffff" stroke-width="1.5" opacity="0.6" />
        </svg>
        `;
    } else if (type === 'assassin') {
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Dagger blade -->
            <path d="M 50,15 L 60,45 L 50,55 L 40,45 Z" fill="#c084fc" opacity="0.9" filter="url(#glow-${team})" />
            <!-- Dagger edge highlight -->
            <line x1="50" y1="15" x2="50" y2="55" stroke="#ffffff" stroke-width="1.5" />
            <!-- Hilt/Guard -->
            <path d="M 33,55 C 40,53 60,53 67,55 L 63,60 C 55,58 45,58 37,60 Z" fill="${color}" filter="url(#glow-${team})" />
            <!-- Grip -->
            <rect x="47" y="60" width="6" height="20" rx="3" fill="#ffffff" />
            <!-- Pommel -->
            <circle cx="50" cy="83" r="5" fill="${color}" />
        </svg>
        `;
    } else if (type === 'bastion') {
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Heavy gate / Wall -->
            <path d="M 20,25 L 80,25 L 80,75 L 50,85 L 20,75 Z" fill="${color}" opacity="0.85" filter="url(#glow-${team})" />
            <!-- Brick patterns / Battlements -->
            <path d="M 20,25 L 20,35 L 30,35 L 30,25 L 40,25 L 40,35 L 50,35 L 50,25 L 60,25 L 60,35 L 70,35 L 70,25 L 80,25 L 80,35" fill="none" stroke="#ffffff" stroke-width="2.5" />
            <!-- Shield crest in middle -->
            <polygon points="50,45 62,55 50,70 38,55" fill="#f59e0b" stroke="#ffffff" stroke-width="1.5" />
            <!-- Horizontal iron straps -->
            <line x1="20" y1="50" x2="80" y2="50" stroke="#ffffff" stroke-width="2" opacity="0.6" />
            <line x1="20" y1="65" x2="80" y2="65" stroke="#ffffff" stroke-width="2" opacity="0.6" />
        </svg>
        `;
    } else if (type === 'disrupter') {
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Outer Swirl spirals -->
            <path d="M 50,15 A 35,35 0 0,1 85,50 A 35,35 0 0,1 50,85 A 35,35 0 0,1 15,50 A 35,35 0 0,1 50,15 Z" fill="none" stroke="#06b6d4" stroke-width="3" stroke-dasharray="15, 10" filter="url(#glow-${team})" />
            <!-- Inner Swirl spirals -->
            <path d="M 50,25 A 25,25 0 0,0 25,50 A 25,25 0 0,0 50,75 A 25,25 0 0,0 75,50 A 25,25 0 0,0 50,25 Z" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="20, 8" />
            <!-- Vortex center portal -->
            <circle cx="50" cy="50" r="14" fill="#06b6d4" opacity="0.9" filter="url(#glow-${team})" />
            <circle cx="50" cy="50" r="6" fill="#ffffff" />
            <!-- Energy rays -->
            <line x1="50" y1="25" x2="50" y2="35" stroke="#ffffff" stroke-width="2" />
            <line x1="50" y1="65" x2="50" y2="75" stroke="#ffffff" stroke-width="2" />
            <line x1="25" y1="50" x2="35" y2="50" stroke="#ffffff" stroke-width="2" />
            <line x1="65" y1="50" x2="75" y2="50" stroke="#ffffff" stroke-width="2" />
        </svg>
        `;
    } else if (type === 'specter') {
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Ghostly hood and body -->
            <path d="M 50,15 C 32,15 30,35 30,50 C 30,62 25,75 25,80 C 35,76 43,84 50,80 C 57,84 65,76 75,80 C 75,75 70,62 70,50 C 70,35 68,15 50,15 Z" fill="#a855f7" opacity="0.85" filter="url(#glow-${team})" />
            <!-- Glowing eyes -->
            <ellipse cx="42" cy="42" rx="4" ry="6" fill="#ffffff" />
            <ellipse cx="58" cy="42" rx="4" ry="6" fill="#ffffff" />
            <!-- Inner magic swirl -->
            <path d="M 38,62 Q 50,70 62,62" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" />
        </svg>
        `;
    }
}

// ---- 棋盤渲染 ----
function renderBoard() {
    // 同步更新行動點數 (AP) 顯示
    const p1ApEl = document.getElementById('vs-p1-ap');
    const p2ApEl = document.getElementById('vs-p2-ap');
    if (p1ApEl && gameState?.p1) {
        let text = `AP: ${gameState.p1.ap || 0}`;
        if (gameState.p1.stealthTurns > 0) {
            text += ` 🌫️隱形: ${gameState.p1.stealthTurns}`;
        }
        p1ApEl.innerText = text;
    }
    if (p2ApEl && gameState?.p2) {
        let text = `AP: ${gameState.p2.ap || 0}`;
        if (gameState.p2.stealthTurns > 0) {
            text += ` 🌫️隱形: ${gameState.p2.stealthTurns}`;
        }
        p2ApEl.innerText = text;
    }

    const boardEl = document.getElementById('board');
    boardEl.innerHTML = '';
    const isP2 = myRole === 'p2';
    const isSpectator = myRole === 'spectator';
    const myKing = isSpectator ? gameState?.p1?.king : (isP2 ? gameState?.p2?.king : gameState?.p1?.king);
    // 我方國王造型顏色：只換自己國王的顏色，對方國王維持隊伍色。
    // renderBoard 每次重畫都重新讀取，所以裝備、換局、重開局都自然生效。
    const myKingSkinColor = kingSkinColorFor(myRole);

    for (let row = 0; row < 9; row++) {
        for (let col = 0; col < 9; col++) {
            let y = isP2 ? 8 - row : row;
            let x = isP2 ? 8 - col : col;
            const cell = document.createElement('div');
            cell.className = 'cell';
            
            // Find piece at (x, y)
            let pieceInfo = null;
            let team = null;
            let isDecoy = false;
            
            const visualP1 = getVisiblePlayerState('p1');
            const visualP2 = getVisiblePlayerState('p2');
            
            if (getPieceAt(visualP1, x, y)) {
                pieceInfo = getPieceAt(visualP1, x, y);
                team = 'p1';
                isDecoy = (myRole !== 'spectator' && myRole !== 'p1' && gameState?.p1?.stealthTurns > 0);
            } else if (getPieceAt(visualP2, x, y)) {
                pieceInfo = getPieceAt(visualP2, x, y);
                team = 'p2';
                isDecoy = (myRole !== 'spectator' && myRole !== 'p2' && gameState?.p2?.stealthTurns > 0);
            }
            
            if (pieceInfo) {
                const { name, piece } = pieceInfo;
                const chineseName = getChineseName(piece.type);
                const labelClass = team === 'p1' ? 'label-p1' : 'label-p2';
                const teamLabel = team === 'p1' ? '藍' : '紅';
                
                let displayName = `${teamLabel}${chineseName}`;
                let containerClass = 'piece-container';
                
                if (isDecoy) {
                    displayName = `🌫️${teamLabel}(幻影)`;
                    containerClass += ' decoy-piece';
                } else {
                    const isOwnTeam = (myRole === 'p1' && team === 'p1') || (myRole === 'p2' && team === 'p2');
                    if (isOwnTeam && gameState[team]?.stealthTurns > 0) {
                        containerClass += ' stealth-active';
                        displayName = `👻${displayName}(隱形)`;
                    }
                }
                
                cell.innerHTML = `
                    <div class="${containerClass}">
                        ${getPieceSVG(piece.type, team, piece.shieldCharges, team === myRole ? myKingSkinColor : null)}
                    </div>
                `;
            }

            // 2. 點擊選取自己棋子邏輯
            let isOwnPiece = false;
            let pieceName = null;
            if (myRole === 'p1') {
                const p1Piece = getPieceAt(gameState?.p1, x, y);
                if (p1Piece) {
                    isOwnPiece = true;
                    pieceName = p1Piece.name;
                }
            } else if (myRole === 'p2') {
                const p2Piece = getPieceAt(gameState?.p2, x, y);
                if (p2Piece) {
                    isOwnPiece = true;
                    pieceName = p2Piece.name;
                }
            }

            if (isOwnPiece && !isGameOver && !controlsLocked) {
                cell.classList.add('clickable-piece');
                if (selectedPiece === pieceName) {
                    cell.classList.add('selected-piece');
                }
                cell.onclick = (e) => {
                    e.stopPropagation();
                    if (selectedPiece === pieceName) {
                        selectedPiece = null;
                    } else {
                        selectedPiece = pieceName;
                    }
                    renderBoard();
                };
            } else {
                cell.onclick = () => {
                    if (selectedPiece) {
                        selectedPiece = null;
                        renderBoard();
                    }
                };
            }

            // 3. 高亮可移動的位置與點擊移動邏輯
            if (!isSpectator && !isGameOver && !controlsLocked && selectedPiece) {
                const myState = myRole === 'p2' ? gameState.p2 : gameState.p1;
                const movingPiece = myState[selectedPiece];

                // 國王 (K) 大移動：高亮前後左右一格 (需要 2 AP)
                if (selectedPiece === 'king') {
                    const myAp = myState.ap || 0;
                    if (myAp >= 2) {
                        const adjacent = [
                            { dir: 'UP', x: myKing.x, y: isP2 ? myKing.y + 1 : myKing.y - 1 },
                            { dir: 'DOWN', x: myKing.x, y: isP2 ? myKing.y - 1 : myKing.y + 1 },
                            { dir: 'LEFT', x: isP2 ? myKing.x + 1 : myKing.x - 1, y: myKing.y },
                            { dir: 'RIGHT', x: isP2 ? myKing.x - 1 : myKing.x + 1, y: myKing.y },
                            { dir: 'UP_LEFT', x: isP2 ? myKing.x + 1 : myKing.x - 1, y: isP2 ? myKing.y + 1 : myKing.y - 1 },
                            { dir: 'UP_RIGHT', x: isP2 ? myKing.x - 1 : myKing.x + 1, y: isP2 ? myKing.y + 1 : myKing.y - 1 },
                            { dir: 'DOWN_LEFT', x: isP2 ? myKing.x + 1 : myKing.x - 1, y: isP2 ? myKing.y - 1 : myKing.y + 1 },
                            { dir: 'DOWN_RIGHT', x: isP2 ? myKing.x - 1 : myKing.x + 1, y: isP2 ? myKing.y - 1 : myKing.y + 1 }
                        ];
                        
                        adjacent.forEach(adj => {
                            if (adj.x >= 0 && adj.x <= 8 && adj.y >= 0 && adj.y <= 8) {
                                if (x === adj.x && y === adj.y) {
                                    cell.classList.add('highlight-move');
                                    cell.onclick = (e) => {
                                        e.stopPropagation();
                                        sendAction(`MOVE_${adj.dir}`);
                                        selectedPiece = null;
                                    };
                                }
                            }
                        });
                    }
                }
                // 變陣 (Phase 1)
                else if (movingPiece) {
                    const myAp = myState.ap || 0;
                    const cost = (movingPiece.type === 'assassin' || movingPiece.type === 'bastion') ? 2 : 1;
                    if (myAp >= cost) {
                        const maxDist = movingPiece.type === 'assassin' ? 2 : 1;
                        let offX = x - myKing.x;
                        let offY = y - myKing.y;
                        if (Math.abs(offX) <= maxDist && Math.abs(offY) <= maxDist) {
                            if (!(offX === 0 && offY === 0)) {
                                // 檢查是否被敵方任何棋子或己方國王佔據
                                let isOccupiedByBlocked = false;
                                const oppRole = myRole === 'p1' ? 'p2' : 'p1';
                                const visualOppState = getVisiblePlayerState(oppRole);
                                
                                if (getPieceAt(visualOppState, x, y)) {
                                    isOccupiedByBlocked = true;
                                }
                                if (myKing && myKing.x === x && myKing.y === y) {
                                    isOccupiedByBlocked = true;
                                }

                                // Enforce Bastion cannot swap
                                let isSwap = false;
                                const otherPieceKey = selectedPiece === 'piece1' ? 'piece2' : 'piece1';
                                const otherPiece = myState[otherPieceKey];
                                if (otherPiece) {
                                    if ((otherPiece.x === x && otherPiece.y === y) || 
                                        (otherPiece.type === 'bastion' && otherPiece.extraX === x && otherPiece.extraY === y)) {
                                        isSwap = true;
                                    }
                                }
                                
                                if (isOccupiedByBlocked) {
                                    // Block move (cannot step on enemies or own king)
                                } else if ((movingPiece.type === 'bastion' || (otherPiece && otherPiece.type === 'bastion')) && isSwap) {
                                    // Block swap
                                } else {
                                    cell.classList.add('highlight-inner');
                                    cell.onclick = (e) => {
                                        e.stopPropagation();
                                        selectTargetGrid(offX, offY);
                                        selectedPiece = null;
                                    };
                                }
                            }
                        }
                    }
                }
            }

            boardEl.appendChild(cell);
        }
    }
    renderActionButtons();
}

// ---- Supabase 身份驗證邏輯與狀態變更監聽 ----
async function loginWith(provider) {
    if (!supabaseClient) return showToast("Supabase 尚未配置或加載失敗");
    const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: provider,
        options: {
            redirectTo: window.location.origin
        }
    });
    if (error) console.error("OAuth 登入失敗:", error.message);
}

async function logout() {
    if (!supabaseClient) return;
    await supabaseClient.auth.signOut();
}

function updateAuthUI(userProfile = null) {
    const loggedOutEl = document.getElementById('auth-logged-out');
    const loggedInEl = document.getElementById('auth-logged-in');
    const friendsLoggedInEl = document.getElementById('friends-board-logged-in');
    const friendsLoggedOutEl = document.getElementById('friends-board-logged-out');
    
    if (userProfile) {
        loggedOutEl.style.display = 'none';
        loggedInEl.style.display = 'block';
        
        document.getElementById('user-avatar').src = userProfile.avatarUrl || "https://api.dicebear.com/7.x/bottts/svg?seed=" + encodeURIComponent(userProfile.username);
        document.getElementById('user-name').innerText = userProfile.username;
        document.getElementById('user-mmr').innerText = userProfile.mmr;
        document.getElementById('user-wins').innerText = userProfile.wins;
        document.getElementById('user-losses').innerText = userProfile.losses;
        
        const total = userProfile.wins + userProfile.losses;
        const rate = total > 0 ? Math.round((userProfile.wins / total) * 100) : 0;
        document.getElementById('user-rate').innerText = rate + "%";
        
        if (friendsLoggedInEl) friendsLoggedInEl.style.display = 'block';
        if (friendsLoggedOutEl) friendsLoggedOutEl.style.display = 'none';
        
        fetchFriendList();
        fetchFriendRequests();
    } else {
        loggedOutEl.style.display = 'block';
        loggedInEl.style.display = 'none';
        if (friendsLoggedInEl) friendsLoggedInEl.style.display = 'none';
        if (friendsLoggedOutEl) friendsLoggedOutEl.style.display = 'block';
    }
}

// 對方斷線寬限：顯示等待重連倒數
let opponentGraceInterval = null;

function showOpponentDisconnected(graceEndsAt) {
    clearOpponentGraceDisplay();
    const statusEl = document.getElementById('action-status');
    if (!statusEl) return;
    const update = () => {
        const left = Math.max(0, Math.ceil((graceEndsAt - Date.now()) / 1000));
        statusEl.innerText = `對方已斷線，等待重連（剩餘 ${left} 秒）`;
        statusEl.style.color = '#f59e0b';
        if (left <= 0) clearOpponentGraceDisplay();
    };
    update();
    opponentGraceInterval = setInterval(update, 500);
}

function clearOpponentGraceDisplay() {
    if (opponentGraceInterval) {
        clearInterval(opponentGraceInterval);
        opponentGraceInterval = null;
    }
}

function bindSocketEvents() {
    if (!socket) return;

    socket.on('connect', () => {
        fetchFriendList();
        fetchFriendRequests();
    });

    // 自己斷線：提示正在重新連線（socket.io 會自動重連）
    socket.on('disconnect', () => {
        if (document.getElementById('game-stage').style.display === 'block' && !isGameOver) {
            document.getElementById('action-status').innerText = '連線中斷，嘗試重新連線…';
        }
    });

    // 對方斷線：顯示 30 秒寬限倒數
    socket.on('opponentDisconnected', ({ graceEndsAt }) => {
        if (document.getElementById('game-stage').style.display === 'block' && !isGameOver) {
            showOpponentDisconnected(graceEndsAt);
        }
    });

    // 對方在寬限內回來：恢復行動提示
    socket.on('opponentReconnected', () => {
        clearOpponentGraceDisplay();
        const statusEl = document.getElementById('action-status');
        if (statusEl && document.getElementById('game-stage').style.display === 'block' && !isGameOver) {
            statusEl.innerText = '對方已回來，請選擇本回合行動';
            statusEl.style.color = '#10b981';
        }
    });

    socket.on('onlineCountUpdate', (count) => {
        onlineCount = count;
        const onlineCountEl = document.getElementById('online-count');
        if (onlineCountEl) {
            onlineCountEl.innerText = count;
        }
    });

    // 排隊逾時仍無人：詢問是否改打電腦 AI
    socket.on('queueTimeout', (data) => {
        promptSwitchToAI(data);
    });

    // 對方想再戰一場
    socket.on('rematchOffer', ({ username }) => {
        if (document.getElementById('game-over-modal').style.display === 'flex') {
            showRematchNote(`${username} 想再戰一場！點「再戰一場」接受。`);
        } else {
            document.getElementById('lobby-status').innerText = `${username} 想再戰一場，可重新排隊配對。`;
        }
    });

    // 無法再戰（對方離線 / 已進別局 / 已返回大廳）
    socket.on('rematchUnavailable', ({ reason }) => {
        const btn = document.getElementById('rematch-btn');
        if (btn) {
            btn.disabled = false;
            btn.innerText = '🔁 再戰一場';
        }
        if (document.getElementById('game-over-modal').style.display === 'flex') {
            showRematchNote(`無法再戰：${reason || '對方已離開，請重新尋找對手。'}`);
        } else {
            document.getElementById('lobby-status').innerText = `無法再戰：${reason || '對方已離開，請重新尋找對手。'}`;
        }
    });

    socket.on('queueStatusUpdate', (opponents) => {
        const listEl = document.getElementById('queue-list');
        listEl.innerHTML = '';
        
        // 過濾掉自己 (依據 socketId 或 已登入的 username)
        const isMyId = (id) => id === socket.id;
        const isMyName = (name) => currentUser && name === currentUser.username;
        const filtered = opponents.filter(p => !isMyId(p.socketId) && !isMyName(p.username));
        
        if (filtered.length === 0) {
            listEl.innerHTML = '<div class="queue-empty">目前沒有其他玩家在排隊</div>';
            return;
        }
        
        filtered.forEach((p, index) => {
            const item = document.createElement('div');
            item.className = 'queue-item';
            
            const guestLabel = p.isGuest ? ' (訪客)' : '';
            item.innerText = `玩家 #${index + 1}: ${p.username}${guestLabel} (Elo: ${p.mmr})`;
            item.onclick = () => startMatchmaking(p.socketId);
            listEl.appendChild(item);
        });
    });

    socket.on('roomCreated', (roomId) => {
        const link = typeof window !== 'undefined' ? buildInviteLink(window.location.origin, roomId) : null;
        currentInviteLink = link;
        if (!link) {
            document.getElementById('lobby-status').innerHTML = `私房已建！房間碼：<b style="color:#2563eb; font-size:1.2rem">${roomId}</b><br>請將號碼告知好友。`;
            return;
        }
        document.getElementById('lobby-status').innerHTML =
            `私房已建！房間碼：<b style="color:#2563eb; font-size:1.2rem">${roomId}</b><br>` +
            `邀請連結：<span id="invite-link-text" class="invite-link-text">${link}</span> ` +
            `<button id="copy-invite-btn" class="secondary-btn" onclick="copyInviteLink(this)">複製邀請連結</button>`;
    });

    socket.on('errorMsg', (msg) => { 
        if (document.getElementById('game-stage').style.display === 'block') {
            showToast("⚠️ 錯誤提示：" + msg);
        } else {
            document.getElementById('lobby-status').innerText = msg; 
        }
    });

    socket.on('gameStart', (data) => {
        // 斷線重回同一局也會收到 gameStart，回合數不重算；只有新局才歸 1
        const isRejoin = currentRoomId === data.roomId && gameState;
        if (!isRejoin) currentRound = 1;
        myRole = data.role;
        currentRoomId = data.roomId;
        gameState = data.state;
        isGameOver = false;
        selectedPiece = null;
        controlsLocked = false;

        // 新對局開始：關掉結算畫面、停止排隊等待計時、清除斷線倒數
        stopMatchmakingTimer();
        hideQueueAiPrompt();
        clearOpponentGraceDisplay();
        document.getElementById('game-over-modal').style.display = 'none';
        resetRematchUI();
        
        document.getElementById('lobby').style.display = 'none';
        document.getElementById('game-stage').style.display = 'block';
        
        const roleDisplay = document.getElementById('my-role-display');
        roleDisplay.innerText = myRole === 'p1' ? '藍方 (下)' : '紅方 (上)';
        roleDisplay.style.color = myRole === 'p1' ? '#3b82f6' : '#ef4444';
        document.getElementById('room-id-display').innerText = currentRoomId;

        // 渲染雙方選手 VS 資訊
        const p1NameEl = document.getElementById('vs-p1-name');
        const p1MmrEl = document.getElementById('vs-p1-mmr');
        const p1AvatarEl = document.getElementById('vs-p1-avatar');
        
        const p2NameEl = document.getElementById('vs-p2-name');
        const p2MmrEl = document.getElementById('vs-p2-mmr');
        const p2AvatarEl = document.getElementById('vs-p2-avatar');

        const myName = currentUser ? currentUser.username : `訪客-${socket.id.substring(0, 6)}`;
        const myMmr = currentUser ? currentUser.mmr : 900;
        const myAvatar = currentUser ? currentUser.avatarUrl : '';

        if (myRole === 'p1') {
            p1NameEl.innerText = myName;
            p1MmrEl.innerText = `Elo: ${myMmr}`;
            if (myAvatar) {
                p1AvatarEl.src = myAvatar;
                p1AvatarEl.style.display = 'inline-block';
            } else {
                p1AvatarEl.style.display = 'none';
            }

            p2NameEl.innerText = data.opponent.username;
            p2MmrEl.innerText = `Elo: ${data.opponent.mmr}`;
            if (data.opponent.avatarUrl) {
                p2AvatarEl.src = data.opponent.avatarUrl;
                p2AvatarEl.style.display = 'inline-block';
            } else {
                p2AvatarEl.style.display = 'none';
            }
        } else {
            p2NameEl.innerText = myName;
            p2MmrEl.innerText = `Elo: ${myMmr}`;
            if (myAvatar) {
                p2AvatarEl.src = myAvatar;
                p2AvatarEl.style.display = 'inline-block';
            } else {
                p2AvatarEl.style.display = 'none';
            }

            p1NameEl.innerText = data.opponent.username;
            p1MmrEl.innerText = `Elo: ${data.opponent.mmr}`;
            if (data.opponent.avatarUrl) {
                p1AvatarEl.src = data.opponent.avatarUrl;
                p1AvatarEl.style.display = 'inline-block';
            } else {
                p1AvatarEl.style.display = 'none';
            }
        }

        // 重置控制面板顯示
        document.getElementById('surrender-btn').style.display = 'block';
        document.getElementById('control-panel').style.display = 'block';
        document.getElementById('action-buttons-group').style.display = 'flex';
        document.getElementById('action-status').style.color = '#10b981';
        document.getElementById('log').innerText = '等待雙方就緒...';
        
        stopClientTimer();
        renderBoard();
    });

    socket.on('opponentReady', (data) => {
        if (data.isShop) {
            if (myRole !== 'spectator') {
                document.getElementById('action-status').innerText = '⚠️ 對手已做出商店選擇！';
            }
            return;
        }
        if (myRole === 'spectator') {
            const readyPlayer = data.role === 'p1' ? '藍方' : '紅方';
            document.getElementById('action-status').innerText = `⚡ ${readyPlayer}已就緒，等待另一方...`;
        } else {
            if(!document.getElementById('action-status').innerText.includes('已蓋牌')) {
                document.getElementById('action-status').innerText = '⚠️ 對方已蓋牌！';
            }
        }
    });

    socket.on('roundResolved', (result) => {
        gameState = result.gameState;
        document.getElementById('log').innerText = result.log;
        stopClientTimer();
        
        if (result.gameOver) {
            isGameOver = true;
            clearOpponentGraceDisplay();
            selectedPiece = null;
            document.getElementById('action-status').innerText = '🏁 對局結束';
            document.getElementById('action-status').style.color = '#ef4444';
            document.getElementById('action-buttons-group').style.display = 'none';
            // AI 局結算：在 localStorage 累計一筆練習戰績；匹配局與好友房不記
            const aiOutcome = result.winnerKey === 'draw' ? 'draw' :
                (result.winnerKey === myRole ? 'victory' : 'defeat');
            recordAiPracticeResult(aiOutcome);
            // 每日一局：任何模式打完都算，觀戰不算
            markDailyGameDone();
            // 每日任務：結算時一次標記三個目標，觀戰不算
            markDailyQuestsOnGameOver(result.winnerKey);
            // 金幣：結算時發一次，觀戰不發；AI 局每天最多 50
            const coinsAwarded = awardCoinsOnGameOver(result.winnerKey);
            // 彈出結算畫面
            showGameOverModal(result.winnerKey, result.endReason, result.log, result.p1MmrChange, result.p2MmrChange, result.battleReport, coinsAwarded);
        } else {
            if (myRole === 'spectator') {
                document.getElementById('action-status').innerText = '👀 觀戰中，等候玩家出牌...';
                document.getElementById('action-status').style.color = '#a78bfa';
            } else {
                document.getElementById('action-status').innerText = '請選擇本回合行動';
                document.getElementById('action-status').style.color = '#10b981';
                document.querySelectorAll('.action-buttons button').forEach(btn => btn.disabled = false);
                controlsLocked = false;
                selectedPiece = null;
                currentRound += 1;
            }
        }
        renderBoard();
        checkAndOpenShop();
    });

    socket.on('spectatorStart', (data) => {
        myRole = 'spectator';
        currentRoomId = data.roomId;
        gameState = data.gameState;
        isGameOver = false;
        
        document.getElementById('lobby').style.display = 'none';
        document.getElementById('game-stage').style.display = 'block';
        
        const roleDisplay = document.getElementById('my-role-display');
        roleDisplay.innerText = `👀 觀戰模式 (${data.p1} vs ${data.p2})`;
        roleDisplay.style.color = '#a78bfa';
        document.getElementById('room-id-display').innerText = currentRoomId;

        // 觀戰選手 VS 資訊
        document.getElementById('vs-p1-name').innerText = data.p1;
        document.getElementById('vs-p1-mmr').innerText = '觀戰中';
        document.getElementById('vs-p1-avatar').style.display = 'none';
        
        document.getElementById('vs-p2-name').innerText = data.p2;
        document.getElementById('vs-p2-mmr').innerText = '觀戰中';
        document.getElementById('vs-p2-avatar').style.display = 'none';
        
        document.getElementById('surrender-btn').style.display = 'none';
        document.getElementById('control-panel').style.display = 'block';
        document.getElementById('action-buttons-group').style.display = 'none';
        
        document.getElementById('log').innerText = data.battleLogs.join('\n') || '觀戰中，等待對局結算...';
        
        let statusText = '👀 觀戰中，等候玩家出牌...';
        if (data.p1Ready && data.p2Ready) {
            statusText = '⚡ 雙方已就緒，結算中...';
        } else if (data.p1Ready) {
            statusText = '⚡ 藍方已就緒，等待紅方...';
        } else if (data.p2Ready) {
            statusText = '⚡ 紅方已就緒，等待藍方...';
        }
        document.getElementById('action-status').innerText = statusText;
        document.getElementById('action-status').style.color = '#a78bfa';

        renderBoard();

        if (data.endTime && data.endTime > Date.now()) {
            startClientTimer(data.endTime);
        } else {
            stopClientTimer();
        }
    });

    socket.on('activeGamesUpdate', (games) => {
        const listEl = document.getElementById('active-games-list');
        listEl.innerHTML = '';
        
        if (games.length === 0) {
            listEl.innerHTML = '<div class="active-games-empty">目前沒有進行中的對局</div>';
            return;
        }
        
        games.forEach(game => {
            const item = document.createElement('div');
            item.className = 'active-game-item';
            item.innerHTML = formatActiveGameItem(game);
            if (item.innerHTML) listEl.appendChild(item);
        });
    });

    socket.on('timerSync', (data) => {
        startClientTimer(data.endTime, data.duration);
    });

    // 商店階段 30 秒計時：同步顯示頂部計時條與商店視窗內的剩餘秒數
    socket.on('shopTimerSync', (data) => {
        shopTimerEndTime = data.endTime;
        startClientTimer(data.endTime, data.duration);
        startShopTimerDisplay();
    });

    // 我的排名：登入玩家才顯示，訪客或查不到資料時藏起來
    socket.on('myRankUpdate', (data) => {
        const el = document.getElementById('my-rank');
        if (!el) return;
        const text = formatMyRank(data);
        if (text === null) {
            el.style.display = 'none';
            el.innerText = '';
            return;
        }
        el.innerText = text;
        el.style.display = 'block';
    });

    socket.on('leaderboardUpdate', (leaderboard) => {
        const listEl = document.getElementById('leaderboard-list');
        listEl.innerHTML = '';
        
        if (!leaderboard || leaderboard.length === 0) {
            listEl.innerHTML = '<div class="leaderboard-empty">目前沒有排行資料 (需玩家使用第三方登入以記錄 Elo 積分)</div>';
            return;
        }
        
        leaderboard.forEach((entry, index) => {
            const rank = index + 1;
            let rankClass = '';
            let medal = '';
            if (rank === 1) {
                rankClass = 'rank-1';
                medal = '🥇';
            } else if (rank === 2) {
                rankClass = 'rank-2';
                medal = '🥈';
            } else if (rank === 3) {
                rankClass = 'rank-3';
                medal = '🥉';
            } else {
                medal = `#${rank}`;
            }
            
            const item = document.createElement('div');
            item.className = 'leaderboard-item' + leaderboardRowClass(rank);
            
            const statsText = formatLeaderboardStats(entry);

            item.innerHTML = `
                <div class="leaderboard-left">
                    <span class="leaderboard-rank ${rankClass}">${medal}</span>
                    <span class="leaderboard-name">${entry.username}</span>
                </div>
                <div class="leaderboard-right">
                    <span class="leaderboard-mmr">${entry.mmr} Elo</span>
                    <span class="leaderboard-stats">${statsText}</span>
                </div>
            `;
            listEl.appendChild(item);
        });
    });

    socket.on('historyUpdate', (history) => {
        localHistory = history;
        const listEl = document.getElementById('history-list');
        listEl.innerHTML = '';
        
        if (history.length === 0) {
            listEl.innerHTML = '<div class="history-empty">目前沒有歷史紀錄</div>';
            return;
        }
        
        history.forEach(entry => {
            const item = document.createElement('div');
            item.className = 'history-item';
            
            const dateStr = new Date(entry.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            const modeStr = entry.mode === 'matchmaking' ? '匹配' : '私房';
            
            let resultBadge = '';
            if (entry.winner === 'draw') {
                resultBadge = `<span class="badge badge-draw">平手</span>`;
            } else {
                const myName = currentUser ? currentUser.username : `訪客-${socket.id.substring(0, 6)}`;
                if (entry.p1 === myName && entry.winner === 'p1') {
                    resultBadge = `<span class="badge badge-win">獲勝</span>`;
                } else if (entry.p2 === myName && entry.winner === 'p2') {
                    resultBadge = `<span class="badge badge-win">獲勝</span>`;
                } else if ((entry.p1 === myName && entry.winner === 'p2') || (entry.p2 === myName && entry.winner === 'p1')) {
                    resultBadge = `<span class="badge badge-lose">戰敗</span>`;
                } else {
                    resultBadge = `<span class="badge badge-neutral">${entry.winner === 'p1' ? '藍勝' : '紅勝'}</span>`;
                }
            }
            
            item.innerHTML = `
                <div class="history-main-info">
                    <span class="history-time">[${dateStr} - ${modeStr}]</span>
                    <span class="history-players"><b>${entry.p1}</b> vs <b>${entry.p2}</b></span>
                    ${resultBadge}
                </div>
                <div class="history-summary">${formatHistoryOpponent(entry, getWeeklyPlayerName())}${entry.endReason} (${entry.roundsCount} 回合${formatHistoryApSpent(entry)}${formatHistoryDuration(entry)})</div>
            `;
            item.onclick = () => showHistoryDetails(entry.gameId);
            listEl.appendChild(item);
        });
        renderWeeklyGames();
    });

    socket.on('profileUpdate', (updatedProfile) => {
        currentUser = updatedProfile;
        updateAuthUI(currentUser);
    });

    // ---- 好友系統 Socket 監聽器 ----
    socket.on('friendError', (msg) => {
        showToast(msg);
        const searchStatus = document.getElementById('friend-search-status');
        if (searchStatus) {
            searchStatus.innerText = msg;
            searchStatus.style.color = "#ef4444";
        }
    });

    socket.on('friendSuccess', (msg) => {
        showToast(msg);
        const searchStatus = document.getElementById('friend-search-status');
        if (searchStatus) {
            searchStatus.innerText = msg;
            searchStatus.style.color = "#10b981";
            document.getElementById('friend-search-input').value = '';
        }
    });

    socket.on('friendRequestReceived', ({ senderId, senderName }) => {
        fetchFriendRequests();
    });

    socket.on('friendRequestAccepted', ({ friendId, friendName }) => {
        showToast(`與 ${friendName} 已經成為好友！`);
        fetchFriendList();
    });

    socket.on('friendRequestListUpdate', (requests) => {
        const container = document.getElementById('friend-requests-container');
        const badge = document.getElementById('friend-req-count');
        
        if (requests.length > 0) {
            badge.innerText = requests.length;
            badge.style.display = 'inline-block';
        } else {
            badge.style.display = 'none';
        }

        container.innerHTML = '';
        if (requests.length === 0) {
            container.innerHTML = '<div class="friend-empty">目前沒有待處理的好友邀請</div>';
            return;
        }

        requests.forEach(req => {
            const item = document.createElement('div');
            item.className = 'friend-req-item';
            item.innerHTML = `
                <div class="friend-info">
                    <div class="friend-name-row">
                        <span class="friend-username">${req.senderName}</span>
                    </div>
                    <div class="friend-stats-row">
                        邀請您成為好友
                    </div>
                </div>
                <div class="friend-req-actions">
                    <button class="friend-btn accept-btn" onclick="respondFriendRequest('${req.requestId}', true)">接受</button>
                    <button class="friend-btn reject-btn" onclick="respondFriendRequest('${req.requestId}', false)">拒絕</button>
                </div>
            `;
            container.appendChild(item);
        });
    });

    socket.on('friendListUpdate', (friends) => {
        const container = document.getElementById('friend-list-container');
        container.innerHTML = '';
        if (friends.length === 0) {
            container.innerHTML = '<div class="friend-empty">目前沒有好友</div>';
            return;
        }

        friends.forEach(friend => {
            let statusTitle = '離線';
            let statusClass = 'offline';
            if (friend.status === 'online') {
                statusTitle = '在線中';
                statusClass = 'online';
            } else if (friend.status === 'in-game') {
                statusTitle = '對局中';
                statusClass = 'in-game';
            } else if (friend.status === 'queueing') {
                statusTitle = '排隊中';
                statusClass = 'queueing';
            }

            const isOnline = friend.status !== 'offline';
            
            const item = document.createElement('div');
            item.className = 'friend-item';
            item.innerHTML = `
                <div class="friend-info">
                    <div class="friend-name-row">
                        <span class="friend-status-dot ${statusClass}" title="${statusTitle}"></span>
                        <span class="friend-username">${friend.username}</span>
                    </div>
                    <div class="friend-stats-row">
                        Elo: ${friend.elo} | ${friend.wins}勝 / ${friend.losses}敗
                    </div>
                </div>
                <div class="friend-actions">
                    ${isOnline ? `<button class="friend-btn invite-btn" onclick="inviteFriendToGame('${friend.id}')">邀請 ⚔️</button>` : ''}
                    <button class="friend-btn delete-btn" onclick="deleteFriend('${friend.id}')">刪除</button>
                </div>
            `;
            container.appendChild(item);
        });
    });

    socket.on('friendStatusUpdate', ({ userId, isOnline }) => {
        fetchFriendList();
    });

    socket.on('friendRequestListRefresh', () => {
        fetchFriendRequests();
    });

    socket.on('friendListRefresh', () => {
        fetchFriendList();
    });

    socket.on('friendGameInviteReceived', ({ senderId, senderName, senderSocketId }) => {
        currentInviteSenderSocketId = senderSocketId;
        document.getElementById('invite-sender-name').innerText = senderName;
        document.getElementById('friend-invite-modal').style.display = 'flex';
        
        let timeLeft = 15;
        const bar = document.getElementById('invite-countdown-bar');
        const text = document.getElementById('invite-countdown-text');
        
        bar.style.width = '100%';
        text.innerText = timeLeft;
        
        if (inviteCountdownInterval) clearInterval(inviteCountdownInterval);
        
        inviteCountdownInterval = setInterval(() => {
            timeLeft -= 1;
            text.innerText = timeLeft;
            bar.style.width = `${(timeLeft / 15) * 100}%`;
            
            if (timeLeft <= 0) {
                clearInterval(inviteCountdownInterval);
                respondFriendInvite(false);
            }
        }, 1000);
    });

    socket.on('friendInviteDeclined', ({ friendName }) => {
        showToast(`好友 ${friendName} 拒絕了您的對決邀請。`);
    });
}

async function handleSession(session, event) {
    if (session && session.user) {
        let profile = null;
        try {
            const { data, error } = await supabaseClient
                .from('profiles')
                .select('*')
                .eq('id', session.user.id)
                .single();
            
            if (!error && data) {
                profile = data;
            }
        } catch (err) {
            console.error("讀取 Profile 異常：", err);
        }
        
        const userMetadata = session.user.user_metadata;
        currentUser = {
            id: session.user.id,
            username: profile?.username || userMetadata?.full_name || userMetadata?.name || '會員玩家',
            avatarUrl: profile?.avatar_url || userMetadata?.avatar_url || '',
            wins: profile?.wins || 0,
            losses: profile?.losses || 0,
            mmr: profile?.mmr || 900,
            isGuest: false
        };
        
        updateAuthUI(currentUser);
        
        if (socket) {
            socket.auth = { token: session.access_token };
            if (event === 'SIGNED_IN') {
                socket.disconnect().connect();
            }
        } else {
            initSocket(session.access_token);
        }
    } else {
        currentUser = null;
        updateAuthUI(null);
        if (socket) {
            socket.auth = { token: null };
            if (event === 'SIGNED_OUT') {
                socket.disconnect().connect();
            }
        } else {
            initSocket(null);
        }
    }
}

// 初始化驗證狀態與 Socket.IO 連線
async function initAuth() {
    if (supabaseClient) {
        try {
            // 取得當前 Session (會自動嘗試從 localStorage 恢復並重新整理過期 token)
            const { data: { session } } = await supabaseClient.auth.getSession();
            await handleSession(session, 'INITIAL_SESSION');
        } catch (err) {
            console.error("初始化驗證狀態失敗，降級為訪客：", err);
            await handleSession(null, 'INITIAL_SESSION');
        }
        
        // 監聽後續狀態變更
        supabaseClient.auth.onAuthStateChange(async (event, session) => {
            // 排除重複的初始觸發
            if (event === 'INITIAL_SESSION') return;
            await handleSession(session, event);
        });
    } else {
        // 降級模式：直接初始化 Socket.IO
        initSocket(null);
    }
}

// 執行初始化
initAuth();
// 帶邀請連結進站時，先把房間碼填進加入欄位
applyInviteRoomCode();

// ---- 對局結算彈窗邏輯 ----
function showRematchNote(text) {
    const noteEl = document.getElementById('rematch-note');
    if (!noteEl) return;
    noteEl.innerText = text;
    noteEl.style.display = 'block';
}

function resetRematchUI() {
    const btn = document.getElementById('rematch-btn');
    if (btn) {
        btn.disabled = false;
        btn.innerText = '🔁 再戰一場';
    }
    const noteEl = document.getElementById('rematch-note');
    if (noteEl) {
        noteEl.innerText = '';
        noteEl.style.display = 'none';
    }
}

// 結算再戰一場：AI 局直接用同陣容再開一局 AI；
// 匹配局送出邀請，雙方都點才由後端沿用 startGame 配回同一人
function requestRematch() {
    if (!socket || isGameOver === false) return;
    if (currentRoomId && currentRoomId.startsWith('ai_')) {
        document.getElementById('game-over-modal').style.display = 'none';
        startAIGame();
        return;
    }
    const btn = document.getElementById('rematch-btn');
    if (btn) {
        btn.disabled = true;
        btn.innerText = '已送出再戰邀請，等待對方回應…';
    }
    showRematchNote('已送出再戰邀請，等待對方回應…');
    socket.emit('requestRematch');
}

function closeGameOverModal() {
    document.getElementById('game-over-modal').style.display = 'none';
    // 關閉結算畫面即取消再戰邀請，對方會收到無法再戰的提示
    if (socket) socket.emit('cancelRematch');
    resetRematchUI();
    backToLobby();
}

let currentBattleReport = null;

// 歷史列表的對手名稱：p1、p2 裡面不是我的那一邊；名字判斷沿用
// 循環 33、34 的 getWeeklyPlayerName（登入看 username，訪客看 socket id 前 6 碼）。
// AI 局的對手寫「電腦 AI」。名字缺失或判斷不出來時回傳空字串，不顯示 undefined。
function formatHistoryOpponent(entry, myName) {
    if (!entry || typeof entry.p1 !== 'string' || typeof entry.p2 !== 'string') return '';
    if (!myName) return '';
    let opponent = null;
    if (entry.p1 === myName) opponent = entry.p2;
    else if (entry.p2 === myName) opponent = entry.p1;
    else return '';
    if (!opponent || opponent === '未知') return '';
    if (opponent.indexOf('電腦 AI') === 0) return '對手：電腦 AI，';
    return `對手：${opponent}，`;
}

// 歷史列表的 AP 摘要：只有紀錄帶著完整 apSpent 才顯示。
// 舊紀錄沒有這個欄位時回傳空字串，不顯示 0 或 undefined。
function formatHistoryApSpent(entry) {
    if (!entry || !entry.apSpent ||
        !Number.isFinite(entry.apSpent.p1) ||
        !Number.isFinite(entry.apSpent.p2)) return '';
    return `，藍方 ${entry.apSpent.p1} AP、紅方 ${entry.apSpent.p2} AP`;
}

// 歷史列表與詳情頁的對局用時：只寫數字，沿用 formatGameDuration 的格式；
// 舊紀錄沒有 durationSeconds 欄位時回傳空字串，不顯示用時、不顯示 0 或 undefined。
function formatHistoryDuration(entry) {
    if (!entry) return '';
    const text = formatGameDuration(entry.durationSeconds);
    return text ? `，對局用時：${text}` : '';
}

// 戰報複製文字：只寫可算出的事實，不寫勝負歸因、不寫評語
function formatBattleReportText(report) {
    if (!report || !Number.isFinite(report.rounds) ||
        !report.apSpent || !Number.isFinite(report.apSpent.p1) ||
        !Number.isFinite(report.apSpent.p2)) return null;
    return [
        '陣列對決戰報',
        `總回合數：${report.rounds} 回合`,
        `藍方累計消耗 AP：${report.apSpent.p1}`,
        `紅方累計消耗 AP：${report.apSpent.p2}`,
        'https://matrix.wudodo.me'
    ].join('\n');
}

// 複製戰報到剪貼簿：成功顯示已複製，失敗顯示複製失敗，兩秒後恢復原文字
function copyBattleReport(btn) {
    const text = formatBattleReportText(currentBattleReport);
    const restore = () => { if (btn) btn.innerText = '複製戰報'; };
    if (!text) {
        if (btn) { btn.innerText = '複製失敗'; setTimeout(restore, 2000); }
        return Promise.resolve(false);
    }
    const done = (ok) => {
        if (btn) {
            btn.innerText = ok ? '已複製' : '複製失敗';
            setTimeout(restore, 2000);
        }
        return ok;
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(() => done(true)).catch(() => done(false));
    }
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return Promise.resolve(done(!!ok));
    } catch (e) {
        return Promise.resolve(done(false));
    }
}

// AI 練習戰績：只存在這台瀏覽器的 localStorage，換裝置或清除瀏覽器資料就歸零。
// 只記 ai_ 房間，匹配局與好友房不記；按難度分開記（簡單、普通、困難各一筆）。
const AI_PRACTICE_RECORD_KEY = 'matrix-duel-ai-practice-record';
const AI_PRACTICE_DIFFICULTY_NAMES = { easy: '簡單', normal: '普通', hard: '困難' };
// 這局 AI 的難度，startAIGame 開局時設定；結算記錄以它為準。
var currentAiDifficulty = 'normal';

function isAiPracticeDifficulty(v) {
    return v === 'easy' || v === 'normal' || v === 'hard';
}

function emptyAiPracticeBucket() {
    return { wins: 0, losses: 0, draws: 0 };
}

function parseAiPracticeBucket(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return emptyAiPracticeBucket();
    const num = (v) => Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
    return { wins: num(data.wins), losses: num(data.losses), draws: num(data.draws) };
}

// 三個難度的戰績。舊格式頂層就是 {wins, losses, draws}，第一次讀到時
// 算進普通那一筆（普通是原本預設的 AI），之後都用新格式記。
function getAllAiPracticeRecords() {
    const empty = { easy: emptyAiPracticeBucket(), normal: emptyAiPracticeBucket(), hard: emptyAiPracticeBucket() };
    try {
        const raw = localStorage.getItem(AI_PRACTICE_RECORD_KEY);
        if (!raw) return empty;
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object' || Array.isArray(data)) return empty;
        if ('wins' in data || 'losses' in data || 'draws' in data) {
            empty.normal = parseAiPracticeBucket(data);
            return empty;
        }
        return {
            easy: parseAiPracticeBucket(data.easy),
            normal: parseAiPracticeBucket(data.normal),
            hard: parseAiPracticeBucket(data.hard),
        };
    } catch (e) {
        return empty;
    }
}

// 大廳選單目前選到的難度；沒有選單時回 null。
function getSelectedAiDifficulty() {
    try {
        const el = document.getElementById('ai-difficulty-select');
        if (el && isAiPracticeDifficulty(el.value)) return el.value;
    } catch (e) {}
    return null;
}

// 顯示用：跟著大廳選單走；記錄用：以開局時記下的難度為準。
function getDisplayAiDifficulty(difficulty) {
    if (isAiPracticeDifficulty(difficulty)) return difficulty;
    return getSelectedAiDifficulty() || currentAiDifficulty || 'normal';
}

function getRecordingAiDifficulty(difficulty) {
    if (isAiPracticeDifficulty(difficulty)) return difficulty;
    if (isAiPracticeDifficulty(currentAiDifficulty)) return currentAiDifficulty;
    return getSelectedAiDifficulty() || 'normal';
}

function getAiPracticeRecord(difficulty) {
    return getAllAiPracticeRecords()[getDisplayAiDifficulty(difficulty)];
}

function recordAiPracticeResult(outcome, difficulty) {
    // outcome: 'victory' | 'defeat' | 'draw'；觀戰者不記
    if (myRole === 'spectator') return false;
    if (!currentRoomId || !currentRoomId.startsWith('ai_')) return false;
    if (outcome !== 'victory' && outcome !== 'defeat' && outcome !== 'draw') return false;
    const d = getRecordingAiDifficulty(difficulty);
    const records = getAllAiPracticeRecords();
    const record = records[d];
    if (outcome === 'victory') record.wins += 1;
    else if (outcome === 'defeat') record.losses += 1;
    else record.draws += 1;
    try {
        localStorage.setItem(AI_PRACTICE_RECORD_KEY, JSON.stringify(records));
    } catch (e) {
        return false;
    }
    return true;
}

function renderAiPracticeRecord() {
    const el = document.getElementById('ai-practice-record');
    if (!el) return;
    const d = getDisplayAiDifficulty();
    const r = getAiPracticeRecord(d);
    const total = r.wins + r.losses + r.draws;
    el.innerText = `電腦對戰（${AI_PRACTICE_DIFFICULTY_NAMES[d]}）：勝 ${r.wins}、敗 ${r.losses}、平手 ${r.draws}，共 ${total} 局`;
}

// 清除 AI 練習戰績（製作人循環 32）：三個難度的戰績一起清成 0。
// 只寫 localStorage，不動後端。寫入失敗時回傳 false，大廳不重畫。
function clearAiPracticeRecords() {
    const empty = { easy: emptyAiPracticeBucket(), normal: emptyAiPracticeBucket(), hard: emptyAiPracticeBucket() };
    try {
        localStorage.setItem(AI_PRACTICE_RECORD_KEY, JSON.stringify(empty));
    } catch (e) {
        return false;
    }
    renderAiPracticeRecord();
    return true;
}

// 按下「清除戰績」：先用共用確認彈窗問一次，確認才清，取消什麼都不做。
function askClearAiPracticeRecords() {
    showInlineConfirm('確定要清除全部電腦對戰戰績嗎？清除後無法復原。', clearAiPracticeRecords);
}

// 每日一局：只用這台瀏覽器的 localStorage 記今天有沒有打完一局。
// 存當地日期字串 YYYY-MM-DD；AI 局、匹配局、好友房都算，觀戰不算。
// 沒有獎勵，只寫今天打了沒。
const DAILY_GAME_KEY = 'matrix-duel-daily-game';

// 每日一局連續天數（製作人循環 30）：另外一個 key 存 {lastDate, streak}，
// 日期計算沿用 getDailyGameDateString。每天第一次打完一局，連續天數加 1；
// 中間斷一天就從 1 重新算；同一天打多局只算一次。沒有獎勵，只寫天數。
const DAILY_STREAK_KEY = 'matrix-duel-daily-streak';

function getYesterdayDateString(date) {
    const d = date || new Date();
    const y = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
    return getDailyGameDateString(y);
}

function parseDailyStreakValue(raw) {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw);
        if (v && typeof v.lastDate === 'string' &&
            Number.isFinite(v.streak) && v.streak >= 1) {
            return { lastDate: v.lastDate, streak: Math.floor(v.streak) };
        }
    } catch (e) {}
    return null;
}

function getDailyStreak(date) {
    let raw = null;
    try {
        raw = localStorage.getItem(DAILY_STREAK_KEY);
    } catch (e) {
        return 0;
    }
    const v = parseDailyStreakValue(raw);
    if (!v) return 0;
    const today = getDailyGameDateString(date);
    // 最後一次是今天或昨天，連續天數還在；更早之前就斷了。
    if (v.lastDate === today || v.lastDate === getYesterdayDateString(date)) {
        return v.streak;
    }
    return 0;
}

function getDailyGameDateString(date) {
    const d = date || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function isDailyGameDone(date) {
    try {
        const raw = localStorage.getItem(DAILY_GAME_KEY);
        if (!raw) return false;
        return raw === getDailyGameDateString(date);
    } catch (e) {
        return false;
    }
}

function markDailyGameDone(date) {
    if (myRole === 'spectator') return false;
    const today = getDailyGameDateString(date);
    try {
        localStorage.setItem(DAILY_GAME_KEY, today);
    } catch (e) {
        return false;
    }
    // 連續天數：昨天有打就加 1，今天已經打過就不重算，其他情況從 1 開始。
    try {
        const v = parseDailyStreakValue(localStorage.getItem(DAILY_STREAK_KEY));
        let streak = 1;
        if (v) {
            if (v.lastDate === today) streak = v.streak;
            else if (v.lastDate === getYesterdayDateString(date)) streak = v.streak + 1;
        }
        localStorage.setItem(DAILY_STREAK_KEY, JSON.stringify({ lastDate: today, streak }));
    } catch (e) {}
    return true;
}

function renderDailyGameStatus(date) {
    const el = document.getElementById('daily-game-status');
    if (!el) return;
    const done = isDailyGameDone(date);
    const streak = getDailyStreak(date);
    let text = done ? '今日對局：已完成' : '今日對局：還沒打';
    if (streak >= 1) text += `，連續 ${streak} 天`;
    el.innerText = text;
}

// ---- 每日任務（製作人循環 36，設計由 Qwen 出；獎勵領取是循環 41）----
// 每天三個小目標：打一局、贏一局、打一局電腦 AI。只用這台瀏覽器的
// localStorage 記，不動後端。完成後在大廳按按鈕領金幣（打一局 10、
// 贏一局 20、打一局電腦 5），每天最多從任務拿 35 金幣；不自動發放。
// 新 key 存 {date, played, won, vsAI, claimed: {played, won, vsAI}}；
// 舊兩個 key（每日一局、連續天數）保留不動，連續天數仍由原邏輯更新。
const DAILY_QUESTS_KEY = 'matrix-duel-daily-quests';
const DAILY_QUEST_KINDS = ['play', 'win', 'ai'];
// 每日任務獎勵（金幣）。key 用任務欄位名：played / won / vsAI。
const QUEST_REWARDS = { played: 10, won: 20, vsAI: 5 };

function emptyDailyQuests(date) {
    return { date: getDailyGameDateString(date), played: false, won: false, vsAI: false, claimed: { played: false, won: false, vsAI: false } };
}

function parseDailyQuestsValue(raw) {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw);
        if (v && typeof v.date === 'string' &&
            typeof v.played === 'boolean' &&
            typeof v.won === 'boolean' &&
            typeof v.vsAI === 'boolean') {
            // claimed 是循環 41 加的欄位；舊存檔沒有時預設全部未領取，
            // 當天已完成的任務可以補領一次。型別不對的欄位也當未領取。
            const c = v.claimed && typeof v.claimed === 'object' ? v.claimed : {};
            return {
                date: v.date, played: v.played, won: v.won, vsAI: v.vsAI,
                claimed: { played: c.played === true, won: c.won === true, vsAI: c.vsAI === true },
            };
        }
    } catch (e) {}
    return null;
}

// 讀取今日任務。localStorage 讀不到時回傳 null，呼叫端降級為不顯示進度。
// 日期不是今天時回傳今天全未完成；新 key 不存在時，用舊的每日一局 key
// 回填遷移一次（今天已打過就 played 為真，won 與 vsAI 推不出來，維持未完成）。
function loadDailyQuests(date) {
    const today = getDailyGameDateString(date);
    let raw = null;
    try {
        raw = localStorage.getItem(DAILY_QUESTS_KEY);
    } catch (e) {
        return null;
    }
    if (raw === null) {
        const quests = emptyDailyQuests(date);
        try {
            if (localStorage.getItem(DAILY_GAME_KEY) === today) quests.played = true;
        } catch (e) {}
        return quests;
    }
    const v = parseDailyQuestsValue(raw);
    if (!v || v.date !== today) return emptyDailyQuests(date);
    return v;
}

function saveDailyQuests(q) {
    try {
        localStorage.setItem(DAILY_QUESTS_KEY, JSON.stringify(q));
    } catch (e) {
        return false;
    }
    return true;
}

// 標記單一任務完成。觀戰不算；kind 不是 play/win/ai 時不寫入。
// 同一天打多局只算一次，因為存的是布林值，重複寫入結果一樣。
function markDailyQuest(kind, date) {
    if (myRole === 'spectator') return false;
    if (kind !== 'play' && kind !== 'win' && kind !== 'ai') return false;
    const q = loadDailyQuests(date);
    if (!q) return false;
    if (kind === 'play') q.played = true;
    else if (kind === 'win') q.won = true;
    else q.vsAI = true;
    return saveDailyQuests(q);
}

// 對局結算時一次標記：任何結算都算打一局，贏了才算贏一局，
// AI 局才算打一局電腦。winnerKey 是 'p1' / 'p2' / 'draw'。
function markDailyQuestsOnGameOver(winnerKey, date) {
    if (myRole === 'spectator') return false;
    let ok = markDailyQuest('play', date);
    if (winnerKey === myRole) ok = markDailyQuest('win', date) && ok;
    if (currentRoomId && currentRoomId.startsWith('ai_')) {
        ok = markDailyQuest('ai', date) && ok;
    }
    return ok;
}

function isDailyQuestDone(kind, date) {
    const q = loadDailyQuests(date);
    if (!q) return false;
    if (kind === 'play') return q.played;
    if (kind === 'win') return q.won;
    if (kind === 'ai') return q.vsAI;
    return false;
}

// 大廳顯示三行文字，每行寫目標與狀態；已完成還沒領的任務旁邊
// 顯示「領取 N 金幣」按鈕，已領取的寫「已領取」並藏起按鈕。
// localStorage 讀不到時把三行清空、按鈕藏起，不顯示進度。
function renderDailyQuests(date) {
    const texts = {
        play: '今日任務：打一局',
        win: '今日任務：贏一局',
        ai: '今日任務：打一局電腦 AI',
    };
    const q = loadDailyQuests(date);
    for (const kind of DAILY_QUEST_KINDS) {
        const el = document.getElementById('daily-quest-' + kind);
        const btn = document.getElementById('daily-quest-' + kind + '-claim');
        if (!el && !btn) continue;
        if (!q) {
            if (el) el.innerText = '';
            if (btn) btn.style.display = 'none';
            continue;
        }
        const field = kind === 'play' ? 'played' : kind === 'win' ? 'won' : 'vsAI';
        const done = q[field];
        const claimed = !!(q.claimed && q.claimed[field]);
        if (el) el.innerText = `${texts[kind]}（${claimed ? '已領取' : done ? '已完成' : '未完成'}）`;
        if (btn) {
            if (done && !claimed) {
                btn.innerText = `領取 ${QUEST_REWARDS[field]} 金幣`;
                btn.style.display = '';
                btn.disabled = false;
            } else {
                btn.style.display = 'none';
            }
        }
    }
}

// 領取每日任務獎勵。questKey 是任務欄位名 'played' / 'won' / 'vsAI'。
// 任務未完成、已領取、key 不合法、localStorage 不能用時回傳 false，
// 不做任何事。成功時回傳領到的金幣數。
// 順序：先加金幣並存回，成功後才標已領取並存回任務；金幣寫入失敗
// 就不標已領取。任務獎勵不計入 AI 局每日上限，因為每個任務每天
// 只能領一次。按鈕點下去先停用，重畫後會依狀態藏起或恢復。
function claimDailyQuestReward(questKey, date) {
    if (questKey !== 'played' && questKey !== 'won' && questKey !== 'vsAI') return false;
    const q = loadDailyQuests(date);
    if (!q) return false;
    if (!q[questKey]) return false;
    if (q.claimed && q.claimed[questKey]) return false;
    const amount = QUEST_REWARDS[questKey];
    const kind = questKey === 'played' ? 'play' : questKey === 'won' ? 'win' : 'ai';
    const btn = document.getElementById('daily-quest-' + kind + '-claim');
    if (btn) btn.disabled = true;
    const c = loadCoins(date);
    if (!c) {
        renderDailyQuests(date);
        return false;
    }
    c.balance += amount;
    if (!saveCoins(c)) {
        renderDailyQuests(date);
        return false;
    }
    q.claimed[questKey] = true;
    if (!saveDailyQuests(q)) {
        // 任務存不回去就把金幣退回，避免之後重領造成重複發放。
        c.balance -= amount;
        saveCoins(c);
        renderDailyQuests(date);
        return false;
    }
    renderCoins(date);
    renderDailyQuests(date);
    showToast(`已領取 ${amount} 金幣`);
    return amount;
}

// ---- 金幣系統，第一階段（製作人循環 37）----
// 對局結束發金幣，只用這台瀏覽器的 localStorage 記，不動後端。
// 循環 37 只做賺金幣與餘額顯示；商店在循環 38 做（見下方金幣商店），
// 賣棋盤主題。六個兵種維持全開放，不做兵種解鎖。
// 新 key 存 {balance, date, aiEarnedToday}；aiEarnedToday 是今天從
// AI 局賺到的總額，用來防刷。date 不是今天時，餘額保留，
// aiEarnedToday 歸零。
const COINS_KEY = 'matrix-duel-coins';
const COINS_HUMAN = { win: 30, loss: 10, draw: 15 };
const COINS_AI = { win: 10, loss: 3, draw: 5 };
const COINS_AI_DAILY_CAP = 50;

// 記憶體內防重發：同一局的結算事件只發一次。再戰會開新房間碼，
// 所以用房間碼當 key 不會擋到下一局。重新整理頁面就歸零，但
// 結算事件本來就不會在重新整理後重發。
var lastCoinAwardRoomId = null;

function emptyCoinsRecord(date) {
    return { balance: 0, date: getDailyGameDateString(date), aiEarnedToday: 0 };
}

function parseCoinsValue(raw, date) {
    const fallback = emptyCoinsRecord(date);
    if (!raw) return fallback;
    let v = null;
    try {
        v = JSON.parse(raw);
    } catch (e) {
        return fallback;
    }
    if (!v || typeof v !== 'object') return fallback;
    // 欄位缺失或型別不對時當 0 處理，不丟掉整筆紀錄。
    return {
        balance: Number.isFinite(v.balance) && v.balance >= 0 ? Math.floor(v.balance) : 0,
        date: typeof v.date === 'string' ? v.date : fallback.date,
        aiEarnedToday: Number.isFinite(v.aiEarnedToday) && v.aiEarnedToday >= 0 ? Math.floor(v.aiEarnedToday) : 0,
    };
}

// 讀取金幣紀錄。localStorage 讀不到時回傳 null，呼叫端降級。
// 日期不是今天時回傳今天的新紀錄，餘額保留，AI 計數歸零。
function loadCoins(date) {
    const today = getDailyGameDateString(date);
    let raw = null;
    try {
        raw = localStorage.getItem(COINS_KEY);
    } catch (e) {
        return null;
    }
    const v = parseCoinsValue(raw, date);
    if (v.date !== today) {
        return { balance: v.balance, date: today, aiEarnedToday: 0 };
    }
    return v;
}

function saveCoins(c) {
    try {
        localStorage.setItem(COINS_KEY, JSON.stringify(c));
    } catch (e) {
        return false;
    }
    return true;
}

// 對局結束發金幣。result 是 'win' / 'loss' / 'draw'。
// 回傳這局實際發的金幣數；觀戰、結果不合法、localStorage 不能用時
// 回傳 false。同一局重複呼叫回傳 0，不重複發。
function awardCoinsForGame(result, isAi, date) {
    if (myRole === 'spectator') return false;
    if (result !== 'win' && result !== 'loss' && result !== 'draw') return false;
    const roomKey = currentRoomId;
    if (roomKey !== null && roomKey === lastCoinAwardRoomId) return 0;
    const c = loadCoins(date);
    if (!c) return false;
    const table = isAi ? COINS_AI : COINS_HUMAN;
    let amount = table[result];
    if (isAi) {
        const room = COINS_AI_DAILY_CAP - c.aiEarnedToday;
        if (room <= 0) amount = 0;
        else if (amount > room) amount = room;
        c.aiEarnedToday += amount;
    }
    c.balance += amount;
    if (!saveCoins(c)) return false;
    lastCoinAwardRoomId = roomKey;
    return amount;
}

// 對局結算時發金幣：勝敗平手照 winnerKey 與 myRole 比，
// AI 局看房間碼是不是 ai_ 開頭。投降與斷線判負都會走到結算，
// winnerKey 是對方，所以算敗。
function awardCoinsOnGameOver(winnerKey, date) {
    if (myRole === 'spectator') return false;
    const result = winnerKey === 'draw' ? 'draw' :
        (winnerKey === myRole ? 'win' : 'loss');
    const isAi = !!(currentRoomId && currentRoomId.startsWith('ai_'));
    return awardCoinsForGame(result, isAi, date);
}

function getCoinBalance(date) {
    const c = loadCoins(date);
    return c ? c.balance : 0;
}

// 大廳顯示餘額。localStorage 讀不到時把那行清空，不顯示餘額。
function renderCoins(date) {
    const el = document.getElementById('coins-balance');
    if (!el) return;
    const c = loadCoins(date);
    if (!c) { el.innerText = ''; return; }
    el.innerText = `金幣：${c.balance}`;
}

// 結算畫面那行「獲得 N 金幣」。amount 不是數字時回傳空字串，整行不顯示。
function formatCoinsAwardedLine(amount) {
    if (!Number.isFinite(amount)) return '';
    return `<p>獲得 ${amount} 金幣</p>`;
}

// ---- 金幣商店，第一階段：賣棋盤主題（製作人循環 38）----
// 金幣系統在循環 37 已做（key matrix-duel-coins）。這裡只賣棋盤主題，
// 純 CSS 換色，不改棋子造型，不動後端，全部只存在這台瀏覽器。
// 新 key 存 {owned, equipped}，與 coins 分離，所以每日重置金幣
// （循環 37 的 aiEarnedToday 歸零）不會影響已買清單。
const BOARDS_KEY = 'matrix-duel-boards';
const BOARD_THEMES = [
    { id: 'default', name: '經典格', price: 0 },
    { id: 'darkgold', name: '暗金', price: 200 },
    { id: 'emerald', name: '翠綠', price: 300 },
    { id: 'deepblue', name: '深藍', price: 500 },
];

function getBoardTheme(id) {
    for (const t of BOARD_THEMES) {
        if (t.id === id) return t;
    }
    return null;
}

function emptyBoardsRecord() {
    return { owned: ['default'], equipped: 'default' };
}

// 讀取棋盤主題紀錄。資料損壞、欄位型別不對、缺欄位時重建預設，
// 不當掉。owned 只留有效 id 且一定包含 default；equipped 不在
// owned 裡時回到 default。localStorage 讀不到時回傳 null，
// 呼叫端降級。
function parseBoardsValue(raw) {
    const fallback = emptyBoardsRecord();
    if (!raw) return fallback;
    let v = null;
    try {
        v = JSON.parse(raw);
    } catch (e) {
        return fallback;
    }
    if (!v || typeof v !== 'object') return fallback;
    const owned = Array.isArray(v.owned)
        ? v.owned.filter((id) => getBoardTheme(id))
        : [];
    if (!owned.includes('default')) owned.unshift('default');
    const equipped = typeof v.equipped === 'string' && owned.includes(v.equipped)
        ? v.equipped
        : 'default';
    return { owned, equipped };
}

function loadBoards() {
    let raw = null;
    try {
        raw = localStorage.getItem(BOARDS_KEY);
    } catch (e) {
        return null;
    }
    return parseBoardsValue(raw);
}

function saveBoards(b) {
    try {
        localStorage.setItem(BOARDS_KEY, JSON.stringify(b));
    } catch (e) {
        return false;
    }
    return true;
}

// 套用棋盤主題：換 #board 元素的 class，格子顏色由 CSS 控制。
// renderBoard 只清 innerHTML 不動 className，所以主題在對局中
// 重畫棋盤也不會掉。id 無效時回到預設。
function applyBoardTheme(id) {
    const useId = getBoardTheme(id) ? id : 'default';
    const boardEl = document.getElementById('board');
    if (!boardEl) return false;
    boardEl.className = useId === 'default' ? 'board' : `board board-theme-${useId}`;
    return true;
}

// 買棋盤主題，走共用購買流程（見下方 buyShopItem）。
function buyBoard(id) {
    return buyShopItem('board', id);
}

// 裝備棋盤主題，走共用裝備流程（見下方 equipShopItem）。
function equipBoard(id) {
    return equipShopItem('board', id);
}

// 商店某一區的列表：每行寫名稱、價格、擁有狀態、目前裝備。
// 餘額不足、未擁有、已裝備的狀態都用文字寫，不用符號區分。
function renderShopSection(kind) {
    const section = SHOP_KINDS[kind];
    if (!section) return '';
    const record = section.load();
    if (!record) return '';
    const shopFns = {
        board: ['buyBoard', 'equipBoard'],
        page: ['buyPageTheme', 'equipPageTheme'],
        king: ['buyKingSkin', 'equipKingSkin'],
    };
    const fns = shopFns[kind];
    if (!fns) return '';
    const buyFn = fns[0];
    const equipFn = fns[1];
    return section.items.map((t) => {
        const owned = record.owned.includes(t.id);
        const equipped = record.equipped === t.id;
        const action = equipped
            ? '<button type="button" class="coin-shop-btn" disabled>使用中</button>'
            : owned
                ? `<button type="button" class="coin-shop-btn" onclick="${equipFn}('${t.id}')">裝備</button>`
                : `<button type="button" class="coin-shop-btn" onclick="${buyFn}('${t.id}')">購買（${t.price} 金幣）</button>`;
        const priceText = t.price === 0 ? '免費' : `${t.price} 金幣`;
        return `<div class="coin-shop-item"><span class="coin-shop-name">${t.name}</span><span class="coin-shop-price">${priceText}</span>${action}</div>`;
    }).join('');
}

// 商店列表：棋盤主題、地圖背景、國王造型各一區。任一區讀不到紀錄時整個
// 列表清空，不顯示半套商店。
function renderCoinShop() {
    const listEl = document.getElementById('coin-shop-list');
    const balanceEl = document.getElementById('coin-shop-balance');
    if (balanceEl) balanceEl.innerText = `金幣：${getCoinBalance()}`;
    if (!listEl) return;
    const boards = loadBoards();
    const pages = loadPageThemes();
    const kings = loadKingSkins();
    if (!boards || !pages || !kings) { listEl.innerHTML = ''; return; }
    listEl.innerHTML =
        '<h3 class="coin-shop-section-title">棋盤主題</h3>' + renderShopSection('board') +
        '<h3 class="coin-shop-section-title">地圖背景</h3>' + renderShopSection('page') +
        '<h3 class="coin-shop-section-title">國王造型</h3>' + renderShopSection('king');
}

// 開商店：每次開都重畫，餘額與擁有狀態才是最新的。
function openShop() {
    renderCoinShop();
    const el = document.getElementById('coin-shop-modal');
    if (el) el.style.display = 'block';
}

function closeCoinShop() {
    const el = document.getElementById('coin-shop-modal');
    if (el) el.style.display = 'none';
}

// ---- 金幣商店，第二階段：賣地圖背景（製作人循環 39）----
// 整頁背景換色，純 CSS，不動面板、不動棋子、不動後端，只存在這台瀏覽器。
// 棋盤主題與地圖背景分開存（key 不同），生命週期與重置需求不同，
// 讀取失敗也可各自回落，不會互相拖垮。
const PAGE_THEMES_KEY = 'matrix-duel-page-themes';
const PAGE_THEMES = [
    { id: 'default', name: '深夜', price: 0 },
    { id: 'starry', name: '星夜', price: 300 },
    { id: 'dawn', name: '晨曦', price: 500 },
    { id: 'moss', name: '墨綠', price: 700 },
];

function getPageTheme(id) {
    for (const t of PAGE_THEMES) {
        if (t.id === id) return t;
    }
    return null;
}

function emptyPageThemesRecord() {
    return { version: 1, owned: ['default'], equipped: 'default' };
}

// 讀取地圖背景紀錄。資料損壞、欄位型別不對、缺欄位、版本不符時
// 重建預設，不當掉。owned 只留有效 id 且一定包含 default；
// equipped 不在 owned 裡時回到 default。localStorage 讀不到時
// 回傳 null，呼叫端降級。
function parsePageThemesValue(raw) {
    const fallback = emptyPageThemesRecord();
    if (!raw) return fallback;
    let v = null;
    try {
        v = JSON.parse(raw);
    } catch (e) {
        return fallback;
    }
    if (!v || typeof v !== 'object') return fallback;
    // 版本號缺失是舊存檔，補預設後繼續讀；版本號存在但不是 1，
    // 格式未知，整筆回落預設。
    if (v.version !== undefined && v.version !== 1) return fallback;
    const owned = Array.isArray(v.owned)
        ? v.owned.filter((id) => getPageTheme(id))
        : [];
    if (!owned.includes('default')) owned.unshift('default');
    const equipped = typeof v.equipped === 'string' && owned.includes(v.equipped)
        ? v.equipped
        : 'default';
    return { version: 1, owned, equipped };
}

function loadPageThemes() {
    let raw = null;
    try {
        raw = localStorage.getItem(PAGE_THEMES_KEY);
    } catch (e) {
        return null;
    }
    return parsePageThemesValue(raw);
}

function savePageThemes(p) {
    try {
        localStorage.setItem(PAGE_THEMES_KEY, JSON.stringify(p));
    } catch (e) {
        return false;
    }
    return true;
}

// 套用地圖背景：只換 body 的主題 class，絕對不動棋盤 class，
// 也不碰對局狀態。body 上其他 class 保留，只清掉舊的背景 class。
// id 無效時回到預設。
function applyPageTheme(id) {
    const useId = getPageTheme(id) ? id : 'default';
    const body = document.body;
    if (!body) return false;
    const classes = (body.className || '').split(/\s+/)
        .filter((c) => c && !c.startsWith('page-theme-'));
    if (useId !== 'default') classes.push(`page-theme-${useId}`);
    body.className = classes.join(' ');
    return true;
}

// ---- 金幣商店，第三階段：賣國王造型（製作人循環 40）----
// 只換自己國王棋子的配色，對方國王維持隊伍色。國王是用 getPieceSVG
// 以 inline fill 畫的，沒有用 CSS 變數，所以造型存顏色值，渲染時
// 直接傳進去，不用加 class、不改棋子形狀、不動後端，只存在這台瀏覽器。
const KING_SKINS_KEY = 'matrix-duel-king-skins';
const KING_SKINS = [
    { id: 'default', name: '經典', price: 0, color: null },
    { id: 'crimson', name: '緋紅', price: 300, color: '#e11d48' },
    { id: 'azure', name: '蒼藍', price: 300, color: '#0284c7' },
    { id: 'violetgold', name: '紫金', price: 800, color: '#a855f7' },
];

function getKingSkin(id) {
    for (const s of KING_SKINS) {
        if (s.id === id) return s;
    }
    return null;
}

function emptyKingSkinsRecord() {
    return { owned: ['default'], equipped: 'default' };
}

// 讀取國王造型紀錄。資料損壞、欄位型別不對、缺欄位時重建預設，
// 不當掉。owned 只留有效 id 且一定包含 default；equipped 不在
// owned 裡時回到 default。localStorage 讀不到時回傳 null，
// 呼叫端降級。
function parseKingSkinsValue(raw) {
    const fallback = emptyKingSkinsRecord();
    if (!raw) return fallback;
    let v = null;
    try {
        v = JSON.parse(raw);
    } catch (e) {
        return fallback;
    }
    if (!v || typeof v !== 'object') return fallback;
    const owned = Array.isArray(v.owned)
        ? v.owned.filter((id) => getKingSkin(id))
        : [];
    if (!owned.includes('default')) owned.unshift('default');
    const equipped = typeof v.equipped === 'string' && owned.includes(v.equipped)
        ? v.equipped
        : 'default';
    return { owned, equipped };
}

function loadKingSkins() {
    let raw = null;
    try {
        raw = localStorage.getItem(KING_SKINS_KEY);
    } catch (e) {
        return null;
    }
    return parseKingSkinsValue(raw);
}

function saveKingSkins(s) {
    try {
        localStorage.setItem(KING_SKINS_KEY, JSON.stringify(s));
    } catch (e) {
        return false;
    }
    return true;
}

// 我方國王的造型顏色：只有自己的國王換色，對方國王與觀戰視角
// 維持隊伍色。沒裝造型或裝備預設時回傳 null，getPieceSVG 就用
// 原本的隊伍色。紀錄讀不到時也回傳 null，不擋棋盤渲染。
function kingSkinColorFor(team) {
    if (myRole === 'spectator') return null;
    if (myRole !== team) return null;
    const record = loadKingSkins();
    if (!record) return null;
    const skin = getKingSkin(record.equipped);
    if (!skin || !skin.color) return null;
    return skin.color;
}

// 套用國王造型：顏色是 renderBoard 每次重畫時現讀的，所以這裡
// 只要在對局中重畫一次棋盤就好；不在對局時下一局開局自然生效。
// id 無效時回到預設。
function applyKingSkin(id) {
    const useId = getKingSkin(id) ? id : 'default';
    if (typeof gameState !== 'undefined' && gameState) {
        renderBoard();
    }
    return true;
}

// 買國王造型，走共用購買流程（見下方 buyShopItem）。
function buyKingSkin(id) {
    return buyShopItem('king', id);
}

// 裝備國王造型，走共用裝備流程（見下方 equipShopItem）。
function equipKingSkin(id) {
    return equipShopItem('king', id);
}

// ---- 商店共用購買、裝備流程 ----
// 棋盤主題、地圖背景、國王造型的買賣邏輯相同，抽成共用層，kind 是
// 'board'、'page' 或 'king'，內部依 kind 分派到各自的讀取、寫入與套用函式。
// 買賣流程不動原本的提示文字，舊測試不用改。
const SHOP_KINDS = {
    board: {
        noun: '主題',
        items: BOARD_THEMES,
        getItem: getBoardTheme,
        load: loadBoards,
        save: saveBoards,
        apply: applyBoardTheme,
    },
    page: {
        noun: '背景',
        items: PAGE_THEMES,
        getItem: getPageTheme,
        load: loadPageThemes,
        save: savePageThemes,
        apply: applyPageTheme,
    },
    king: {
        noun: '造型',
        items: KING_SKINS,
        getItem: getKingSkin,
        load: loadKingSkins,
        save: saveKingSkins,
        apply: applyKingSkin,
    },
};

// 買項目。重複買不扣款，已裝備時只提示已擁有，已擁有未裝備時
// 幫他裝備；餘額不足擋下並顯示差額；預設項目不用買。成功才同時
// 扣金幣、寫入已買清單。
function buyShopItem(kind, id) {
    const section = SHOP_KINDS[kind];
    if (!section) return false;
    const item = section.getItem(id);
    if (!item) return false;
    if (id === 'default') {
        showToast(`${item.name}是預設${section.noun}，不用買`);
        return false;
    }
    const record = section.load();
    if (!record) {
        showToast('商店讀取失敗，請稍後再試');
        return false;
    }
    if (record.owned.includes(id)) {
        if (record.equipped !== id) equipShopItem(kind, id);
        showToast('已經擁有，已幫你裝備');
        return true;
    }
    const coins = loadCoins();
    if (!coins) {
        showToast('金幣讀取失敗，請稍後再試');
        return false;
    }
    if (coins.balance < item.price) {
        showToast(`金幣不足，還差 ${item.price - coins.balance} 金幣`);
        return false;
    }
    coins.balance -= item.price;
    if (!saveCoins(coins)) {
        showToast('購買失敗，請稍後再試');
        return false;
    }
    record.owned.push(id);
    if (!section.save(record)) {
        showToast('購買失敗，請稍後再試');
        return false;
    }
    renderCoins();
    renderCoinShop();
    showToast(`已購買${item.name}`);
    return true;
}

// 裝備項目：沒買的不能裝備，已經在用的提示已使用。裝備後立刻套用。
function equipShopItem(kind, id) {
    const section = SHOP_KINDS[kind];
    if (!section) return false;
    const item = section.getItem(id);
    if (!item) return false;
    const record = section.load();
    if (!record) {
        showToast('商店讀取失敗，請稍後再試');
        return false;
    }
    if (!record.owned.includes(id)) {
        showToast('還沒擁有，先買下來才能裝備');
        return false;
    }
    if (record.equipped === id) {
        showToast(`已使用此${section.noun}`);
        return true;
    }
    record.equipped = id;
    if (!section.save(record)) {
        showToast('裝備失敗，請稍後再試');
        return false;
    }
    section.apply(id);
    renderCoinShop();
    showToast(`已裝備${item.name}`);
    return true;
}

// 買地圖背景，走共用購買流程。
function buyPageTheme(id) {
    return buyShopItem('page', id);
}

// 裝備地圖背景，走共用裝備流程。
function equipPageTheme(id) {
    return equipShopItem('page', id);
}

// ---- 本週對局數（製作人循環 33）----
// 歷史紀錄是全站最近 20 筆，只算我打的局。觀戰的局我不是對局方，
// p1/p2 都不是我，自然不算。日期用玩家當地時間，本週從星期一算到星期日。
// 名字判斷沿用歷史列表徽章同一套邏輯：登入看 username，訪客看 socket id 前 6 碼。
function getWeeklyPlayerName() {
    if (currentUser && currentUser.username) return currentUser.username;
    if (socket && socket.id) return `訪客-${socket.id.substring(0, 6)}`;
    return null;
}

function getWeekStart(date) {
    const d = date || new Date();
    const offset = (d.getDay() + 6) % 7; // 星期一是 0 天前，星期日是 6 天前
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - offset, 0, 0, 0, 0);
}

// 本週對局勝敗（製作人循環 34）：勝負從歷史紀錄的 winner 欄位判
// （'p1' / 'p2' / 'draw'）。winner 缺失或不合法的那局只算局數，
// 不算進勝敗平手。只寫數字，不寫勝負歸因、不比較、不寫評語。
function countWeeklyRecord(history, myName, now) {
    const record = { games: 0, wins: 0, losses: 0, draws: 0 };
    if (!Array.isArray(history) || !myName) return record;
    const start = getWeekStart(now);
    const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
    for (const entry of history) {
        if (!entry || (entry.p1 !== myName && entry.p2 !== myName)) continue;
        if (!entry.date) continue;
        const t = new Date(entry.date).getTime();
        if (!Number.isFinite(t)) continue;
        if (t < start.getTime() || t >= end.getTime()) continue;
        record.games++;
        const myRole = entry.p1 === myName ? 'p1' : 'p2';
        if (entry.winner === 'draw') record.draws++;
        else if (entry.winner === myRole) record.wins++;
        else if (entry.winner === 'p1' || entry.winner === 'p2') record.losses++;
    }
    return record;
}

function countWeeklyGames(history, myName, now) {
    return countWeeklyRecord(history, myName, now).games;
}

function renderWeeklyGames(now) {
    const el = document.getElementById('weekly-games');
    if (!el) return;
    const r = countWeeklyRecord(localHistory, getWeeklyPlayerName(), now);
    el.innerText = `本週對局：${r.games} 局，勝 ${r.wins}、敗 ${r.losses}、平手 ${r.draws}`;
}

function showGameOverModal(winnerKey, endReason, lastLog, p1MmrChange = 0, p2MmrChange = 0, battleReport = null, coinsAwarded = null) {
    const modal = document.getElementById('game-over-modal');
    const titleEl = document.getElementById('game-over-title');
    const bodyEl = document.getElementById('game-over-body');
    
    const isSpectator = myRole === 'spectator';
    const isMatchmaking = currentRoomId && currentRoomId.startsWith('match_');
    const isGuest = currentUser ? currentUser.isGuest : true;
    
    let outcome = 'draw'; // 'victory' | 'defeat' | 'draw'
    if (!isSpectator) {
        if (winnerKey === 'draw') {
            outcome = 'draw';
        } else {
            outcome = winnerKey === myRole ? 'victory' : 'defeat';
        }
    }


    // 1. 設定標題與樣式
    if (isSpectator) {
        titleEl.innerText = "🏁 對局結束";
        titleEl.className = "draw-title";
    } else if (outcome === 'victory') {
        titleEl.innerText = "🏆 VICTORY 勝利";
        titleEl.className = "victory-title";
    } else if (outcome === 'defeat') {
        titleEl.innerText = "💀 DEFEAT 戰敗";
        titleEl.className = "defeat-title";
    } else {
        titleEl.innerText = "🤝 DRAW 平手";
        titleEl.className = "draw-title";
    }
    
    // 2. 準備資訊內容
    let statsHtml = '';
    if (isSpectator) {
        const winnerName = winnerKey === 'p1' ? '藍方' : (winnerKey === 'p2' ? '紅方' : '雙方平手');
        statsHtml = `
            <div class="game-over-stats-box">
                <p>📊 <b>判定結果：</b>${winnerName}獲勝</p>
                <p>📜 <b>結束原因：</b>${endReason || '對局正常結束'}</p>
            </div>
        `;
    } else {
        let statsDetail = '';
        const myMmrChange = myRole === 'p1' ? p1MmrChange : p2MmrChange;
        
        if (outcome === 'victory') {
            const displayMmr = myMmrChange >= 0 ? `+${myMmrChange}` : `${myMmrChange}`;
            statsDetail = `
                <p>📈 <b>戰績更新：</b>勝場 +1</p>
                ${(isMatchmaking && !isGuest) ? `<p>⚡ <b>Elo 變動：</b><span class="mmr-change-up">${displayMmr}</span></p>` : '<p>💡 <b>模式說明：</b>非匹配模式或以訪客遊玩，不變動 Elo 積分</p>'}
            `;
        } else if (outcome === 'defeat') {
            const displayMmr = myMmrChange >= 0 ? `+${myMmrChange}` : `${myMmrChange}`;
            statsDetail = `
                <p>📉 <b>戰績更新：</b>敗場 +1</p>
                ${(isMatchmaking && !isGuest) ? `<p>⚡ <b>Elo 變動：</b><span class="mmr-change-down">${displayMmr}</span></p>` : '<p>💡 <b>模式說明：</b>非匹配模式或以訪客遊玩，不變動 Elo 積分</p>'}
            `;
        } else {
            const displayMmr = myMmrChange > 0 ? `+${myMmrChange}` : (myMmrChange < 0 ? `${myMmrChange}` : '無變動');
            const mmrClass = myMmrChange > 0 ? 'mmr-change-up' : (myMmrChange < 0 ? 'mmr-change-down' : '');
            statsDetail = `
                <p>🤝 <b>戰績更新：</b>平手</p>
                <p>⚡ <b>Elo 變動：</b><span class="${mmrClass}">${displayMmr}</span></p>
            `;
        }
        
        statsHtml = `
            <div class="game-over-stats-box">
                ${statsDetail}
                ${formatCoinsAwardedLine(coinsAwarded)}
                <p class="game-over-reason">📜 <b>原因：</b>${endReason || '對局正常結束'}</p>
            </div>
        `;
    }
    
    // 客觀戰報：只顯示可算出的事實（回合數、雙方累計消耗 AP），
    // 不做勝負歸因、不比較、不顯示差值或百分比；欄位缺失時整塊不顯示
    if (battleReport && Number.isFinite(battleReport.rounds) &&
        battleReport.apSpent && Number.isFinite(battleReport.apSpent.p1) &&
        Number.isFinite(battleReport.apSpent.p2)) {
        currentBattleReport = battleReport;
        const durationText = formatGameDuration(battleReport.durationSeconds);
        statsHtml += `
            <div class="game-over-stats-box battle-report-box">
                <p>📊 <b>客觀戰報（僅統計）：</b></p>
                <p>總回合數：${battleReport.rounds} 回合</p>
                <p>藍方累計消耗 AP：${battleReport.apSpent.p1}</p>
                <p>紅方累計消耗 AP：${battleReport.apSpent.p2}</p>
                ${formatGameOverLineups(battleReport)}
                ${durationText ? `<p>對局用時：${durationText}</p>` : ''}
                ${formatBattleReportRounds(battleReport)}
                <button type="button" class="share-battle-report-btn" onclick="copyBattleReport(this)">複製戰報</button>
            </div>
        `;
    } else {
        currentBattleReport = null;
    }

    bodyEl.innerHTML = statsHtml;
    // 再戰一場：只給匹配局與 AI 局的玩家（觀戰者與私房不顯示；
    // 私房再戰若走匹配配對會變成計分局，所以不直接沿用）
    resetRematchUI();
    const rematchBtn = document.getElementById('rematch-btn');
    if (rematchBtn) {
        const canRematch = !isSpectator && currentRoomId &&
            (currentRoomId.startsWith('match_') || currentRoomId.startsWith('ai_'));
        rematchBtn.style.display = canRematch ? 'block' : 'none';
    }
    modal.style.display = 'flex';
}

// 戰報每回合 AP 明細：只寫數字，不做勝負歸因、不比較、不寫評語。
// 沒有明細或明細為空時回傳空字串，整塊不顯示；無效的回合直接跳過。
// 用 details 元素，預設收合，點了才展開。
function formatBattleReportRounds(report) {
    if (!report || !Array.isArray(report.apSpentByRound) || report.apSpentByRound.length === 0) return '';
    const rows = report.apSpentByRound
        .filter(e => e && Number.isFinite(e.round) && Number.isFinite(e.p1) && Number.isFinite(e.p2))
        .sort((a, b) => a.round - b.round)
        .map(e => `<p>第 ${e.round} 回合：藍方 ${e.p1} AP、紅方 ${e.p2} AP</p>`)
        .join('');
    if (!rows) return '';
    return `<details class="battle-report-rounds"><summary>每回合 AP 明細</summary>${rows}</details>`;
}

// 對局用時文字：只寫數字，不做勝負歸因、不比較、不寫評語。
// 不到一分鐘寫秒，超過一分鐘寫分秒，超過一小時再加小時；
// 不是合法數字時回傳空字串，不顯示用時、不顯示 0。
function formatGameDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hours > 0) return `${hours} 小時 ${minutes} 分 ${secs} 秒`;
    if (minutes > 0) return `${minutes} 分 ${secs} 秒`;
    return `${secs} 秒`;
}

// 結算陣容：只寫兵種名稱，不做勝負歸因、不比較、不寫評語。
// 雙方陣容都要完整且合法才顯示，缺一邊或兵種不合法時回傳空字串，整塊不顯示。
const GAMEOVER_LINEUP_TYPES = ['assault', 'defense', 'assassin', 'bastion', 'disrupter', 'specter'];
function formatGameOverLineups(report) {
    if (!report || !report.lineups) return '';
    const sides = [report.lineups.p1, report.lineups.p2];
    for (const side of sides) {
        if (!Array.isArray(side) || side.length !== 2) return '';
        for (const t of side) if (!GAMEOVER_LINEUP_TYPES.includes(t)) return '';
    }
    const names = sides.map(side => side.map(getChineseName).join('、'));
    return `<p>藍方陣容：${names[0]}</p><p>紅方陣容：${names[1]}</p>`;
}

// ---- 全新兵種輔助函式 ----

function getVisiblePlayerState(teamKey) {
    const pState = gameState ? gameState[teamKey] : null;
    if (!pState) return null;
    const oppTeam = teamKey === 'p1' ? 'p2' : 'p1';
    if (myRole === oppTeam && pState.stealthTurns > 0 && pState.decoyState) {
        return pState.decoyState;
    }
    return pState;
}

function getPieceAt(playerState, x, y) {
    if (!playerState) return null;
    if (playerState.king && playerState.king.x === x && playerState.king.y === y) {
        return { name: 'king', piece: playerState.king };
    }
    if (playerState.piece1) {
        const p = playerState.piece1;
        if ((p.x === x && p.y === y) || (p.type === 'bastion' && p.extraX === x && p.extraY === y)) {
            return { name: 'piece1', piece: p };
        }
    }
    if (playerState.piece2) {
        const p = playerState.piece2;
        if ((p.x === x && p.y === y) || (p.type === 'bastion' && p.extraX === x && p.extraY === y)) {
            return { name: 'piece2', piece: p };
        }
    }
    // 相容舊版 (突擊/防禦)
    if (playerState.assault && playerState.assault.x === x && playerState.assault.y === y) {
        return { name: 'piece1', piece: { type: 'assault', ...playerState.assault } };
    }
    if (playerState.defense && playerState.defense.x === x && playerState.defense.y === y) {
        return { name: 'piece2', piece: { type: 'defense', ...playerState.defense } };
    }
    return null;
}

function getChineseName(type) {
    const names = {
        'king': '國王',
        'assault': '突擊兵',
        'defense': '防禦兵',
        'assassin': '影曜刺客',
        'bastion': '鋼鐵堡壘',
        'disrupter': '時空干擾者',
        'specter': '幽隱行者'
    };
    return names[type] || type;
}

// 推薦陣容一鍵選取（v1.06，提案 2 的低風險切片）：只改兩個下拉選單，
// 沿用 onPieceSelectChange 做去重檢查，不動配對、結算與後端邏輯。
const RECOMMENDED_LINEUPS = {
    'assault,defense': '⚖️ 均衡開局：突擊兵衝鋒撞國王，防禦兵充能擋攻擊，新手第一局就用這個。',
    'assassin,disrupter': '🗡️ 刺殺快攻：刺客 5x5 變陣貼身斬首，干擾者把敵陣傳送走，進攻型。',
    'bastion,defense': '🛡️ 鐵壁防守：堡壘佔兩格擋下衝鋒，防禦兵充能補盾，慢慢磨贏。'
};

function applyRecommendedLineup(p1, p2) {
    const p1Select = document.getElementById('piece1-select');
    const p2Select = document.getElementById('piece2-select');
    const desc = document.getElementById('lineup-desc');
    if (!p1Select || !p2Select || p1 === p2) return;
    p1Select.value = p1;
    p2Select.value = p2;
    if (desc) desc.innerText = RECOMMENDED_LINEUPS[`${p1},${p2}`] || '';
    onPieceSelectChange();
}

function onPieceSelectChange() {
    const p1 = document.getElementById('piece1-select').value;
    const p2 = document.getElementById('piece2-select').value;
    const warning = document.getElementById('selection-warning');
    const findMatchBtn = document.getElementById('find-match-btn');
    const startAiBtn = document.getElementById('start-ai-btn');
    const createPrivateBtn = document.querySelector('button[onclick="createPrivate()"]');
    const joinPrivateBtn = document.querySelector('.join-room button');
    
    if (p1 === p2) {
        warning.innerText = "⚠️ 第一部隊與第二部隊不可重複，請重新選擇！";
        warning.style.display = 'block';
        if (findMatchBtn) findMatchBtn.disabled = true;
        if (startAiBtn) startAiBtn.disabled = true;
        if (createPrivateBtn) createPrivateBtn.disabled = true;
        if (joinPrivateBtn) joinPrivateBtn.disabled = true;
    } else {
        warning.style.display = 'none';
        warning.innerText = "";
        if (findMatchBtn) findMatchBtn.disabled = false;
        if (startAiBtn) startAiBtn.disabled = false;
        if (createPrivateBtn) createPrivateBtn.disabled = false;
        if (joinPrivateBtn) joinPrivateBtn.disabled = false;
    }
}

// 新手開局提示：只出現在前三回合，一句話講完；觀戰者與對局結束不顯示
function getNewPlayerHint() {
    if (isGameOver || myRole === 'spectator') return '';
    if (currentRound === 1 && !controlsLocked) {
        return '先選一個行動，30 秒內要蓋牌，超時沒蓋牌可能直接判輸。';
    }
    if (currentRound === 1 && controlsLocked) {
        return '你已經蓋牌了，等對方蓋牌，兩邊都蓋好才結算。';
    }
    if (currentRound === 2) {
        return 'AP 每回合加 2，上限 10，花掉的 AP 下回合不會回來。';
    }
    if (currentRound === 3) {
        return '國王被衝鋒撞到就輸，留意對方突擊兵的位置。';
    }
    return '';
}

function renderActionButtons() {
    const groupEl = document.getElementById('action-buttons-group');
    if (!groupEl) return;
    
    const tipHtml = `
        <div class="action-tip">
            💡 <b>操作提示：</b><br>
            1. 點擊你的 <b>國王(K)</b>：顯示前後左右大移動位置，再點擊高亮格以移動整個方陣。<br>
            2. 點擊 <b>部隊棋子</b>：顯示周圍變陣位置，再點擊高亮格進行變陣位移。<br>
            3. 若部隊有主動技能（如衝鋒、干擾），可點擊下方對應按鈕發動技能。
        </div>
    `;
    
    if (isGameOver || myRole === 'spectator' || !gameState) {
        groupEl.innerHTML = tipHtml;
        return;
    }
    
    const myState = myRole === 'p2' ? gameState.p2 : gameState.p1;
    if (!myState) {
        groupEl.innerHTML = tipHtml;
        return;
    }
    
    let buttonsHtml = '';
    const myAp = myState.ap || 0;
    const isStealthActive = myState.stealthTurns && myState.stealthTurns > 0;
    
    let stealthTipHtml = '';
    if (isStealthActive) {
        stealthTipHtml = `<div style="color: #c084fc; font-weight: bold; font-size: 0.85rem; margin-top: 8px; text-align: center; background: rgba(168, 85, 247, 0.1); border: 1px solid rgba(168, 85, 247, 0.2); padding: 6px; border-radius: 8px; box-shadow: 0 2px 8px rgba(168, 85, 247, 0.1); margin-bottom: 8px;">🌫️ 隱形狀態中（剩餘 ${myState.stealthTurns} 回合）：無法進行攻擊（衝鋒/干擾），只能大移動或變陣。</div>`;
    }

    // 新增空過 / 蓄力按鈕
    buttonsHtml += `<button onclick="sendAction('PASS')" class="btn-charge" style="background: linear-gradient(135deg, #10b981, #059669); border-color: #047857; box-shadow: 0 4px 12px rgba(16, 185, 129, 0.2);">🛡️ 空過 / 蓄力 (+2 AP)</button>`;
    
    const checkPieceButton = (pieceKey) => {
        const p = myState[pieceKey];
        if (!p) return;
        
        if (p.type === 'assault') {
            const disabledAttr = (myAp < 3 || isStealthActive) ? 'disabled' : '';
            buttonsHtml += `<button onclick="sendAction('CHARGE_${pieceKey}')" class="btn-charge" ${disabledAttr}>🔱 突擊兵(${getPieceLabelName(pieceKey)}) 衝鋒 (3 AP)</button>`;
        } else if (p.type === 'disrupter') {
            const disabledAttr = (myAp < 2 || isStealthActive) ? 'disabled' : '';
            buttonsHtml += `<button onclick="sendAction('DISRUPT_${pieceKey}')" class="btn-charge" style="background: #06b6d4; border-color: #0891b2;" ${disabledAttr}>🌀 干擾者(${getPieceLabelName(pieceKey)}) 干擾 (2 AP)</button>`;
        } else if (p.type === 'specter') {
            const disabledAttr = myAp < 3 ? 'disabled' : '';
            buttonsHtml += `<button onclick="sendAction('STEALTH_${pieceKey}')" class="btn-charge" style="background: linear-gradient(135deg, #a855f7, #7c3aed); border-color: #6d28d9; box-shadow: 0 4px 12px rgba(124, 58, 237, 0.2);" ${disabledAttr}>👻 幽隱行者(${getPieceLabelName(pieceKey)}) 深淵迷霧 (3 AP)</button>`;
        } else if (p.type === 'defense') {
            const disabledAttr = (myAp < 2 || (p.shieldCharges && p.shieldCharges >= 3)) ? 'disabled' : '';
            buttonsHtml += `<button onclick="sendAction('CHARGE_SHIELD_${pieceKey}')" class="btn-charge" style="background: linear-gradient(135deg, #3b82f6, #1d4ed8); border-color: #1e40af; box-shadow: 0 4px 12px rgba(59, 130, 246, 0.2);" ${disabledAttr}>🛡️ 防禦兵(${getPieceLabelName(pieceKey)}) 充能 (2 AP)</button>`;
        }
    };
    
    checkPieceButton('piece1');
    checkPieceButton('piece2');

    const hint = getNewPlayerHint();
    const hintHtml = hint ? `<div class="new-player-hint">${hint}</div>` : '';
    groupEl.innerHTML = hintHtml + buttonsHtml + stealthTipHtml + tipHtml;
}

function getPieceLabelName(pieceKey) {
    return pieceKey === 'piece1' ? '第一部隊' : '第二部隊';
}

// 執行首頁部隊選擇去重檢查
onPieceSelectChange();

// ---- 🤝 好友系統客戶端邏輯 ----
let inviteCountdownInterval = null;
let currentInviteSenderSocketId = null;

function switchFriendsTab(tabName) {
    // 隱藏全部分頁內容
    document.getElementById('friend-tab-content-list').style.display = 'none';
    document.getElementById('friend-tab-content-add').style.display = 'none';
    document.getElementById('friend-tab-content-requests').style.display = 'none';
    
    // 取消所有按鈕的 active 狀態
    document.getElementById('tab-friend-list').classList.remove('active-tab');
    document.getElementById('tab-friend-add').classList.remove('active-tab');
    document.getElementById('tab-friend-requests').classList.remove('active-tab');
    
    // 顯示選中分頁內容並啟用 active 樣式
    document.getElementById(`friend-tab-content-${tabName}`).style.display = 'block';
    document.getElementById(`tab-friend-${tabName}`).classList.add('active-tab');
    
    // 觸發對應資料更新
    if (tabName === 'list') {
        fetchFriendList();
    } else if (tabName === 'requests') {
        fetchFriendRequests();
    }
}

function fetchFriendList() {
    if (socket && currentUser && !currentUser.isGuest) {
        socket.emit('friendListFetch');
    }
}

function fetchFriendRequests() {
    if (socket && currentUser && !currentUser.isGuest) {
        socket.emit('friendRequestList');
    }
}

function sendFriendRequest() {
    const input = document.getElementById('friend-search-input');
    const targetUsername = input.value.trim();
    const statusEl = document.getElementById('friend-search-status');
    if (!targetUsername) {
        statusEl.innerText = "請輸入玩家名稱！";
        statusEl.style.color = "#ef4444";
        return;
    }
    statusEl.innerText = "正在送出邀請...";
    statusEl.style.color = "#eab308";
    socket.emit('friendRequestSend', { targetUsername });
}

function respondFriendRequest(requestId, accept) {
    if (socket) {
        socket.emit('friendRequestRespond', { requestId, accept });
    }
}

function deleteFriend(friendId) {
    showInlineConfirm("確定要刪除好友嗎？", () => {
        if (socket) {
            socket.emit('friendDelete', { friendId });
        }
    });
}

function inviteFriendToGame(friendId) {
    if (!socket) return showToast("伺服器未連線");
    const p1 = document.getElementById('piece1-select').value;
    const p2 = document.getElementById('piece2-select').value;
    if (p1 === p2) return showToast("第一部隊與第二部隊不可重複");

    socket.emit('friendGameInviteSend', { friendId, pieces: [p1, p2] });
}

function respondFriendInvite(accept) {
    if (inviteCountdownInterval) {
        clearInterval(inviteCountdownInterval);
        inviteCountdownInterval = null;
    }
    document.getElementById('friend-invite-modal').style.display = 'none';
    
    if (!socket || !currentInviteSenderSocketId) return;
    
    if (accept) {
        const p1 = document.getElementById('piece1-select').value;
        const p2 = document.getElementById('piece2-select').value;
        if (p1 === p2) {
            showToast("第一部隊與第二部隊不可重複，請先去大廳修正！");
            socket.emit('friendGameInviteRespond', { senderSocketId: currentInviteSenderSocketId, accept: false });
            return;
        }
        socket.emit('friendGameInviteRespond', { 
            senderSocketId: currentInviteSenderSocketId, 
            accept: true, 
            pieces: [p1, p2] 
        });
    } else {
        socket.emit('friendGameInviteRespond', { 
            senderSocketId: currentInviteSenderSocketId, 
            accept: false 
        });
    }
    currentInviteSenderSocketId = null;
}

let selectedShopBuyType = null;
let shopTimerEndTime = 0;
let shopTimerInterval = null;

function startShopTimerDisplay() {
    stopShopTimerDisplay();
    const textEl = document.getElementById('shop-timer-text');
    if (!textEl || !shopTimerEndTime) return;
    const update = () => {
        const left = Math.max(0, Math.ceil((shopTimerEndTime - Date.now()) / 1000));
        textEl.innerText = `剩餘時間：${left} 秒`;
        if (left <= 0) stopShopTimerDisplay();
    };
    update();
    shopTimerInterval = setInterval(update, 500);
}

function stopShopTimerDisplay() {
    if (shopTimerInterval) {
        clearInterval(shopTimerInterval);
        shopTimerInterval = null;
    }
}

function checkAndOpenShop() {
    if (gameState && gameState.isShopPhase) {
        if (myRole === 'spectator') {
            document.getElementById('action-status').innerText = '🛒 商店交換階段中...';
            document.getElementById('action-status').style.color = '#fbbf24';
            return;
        }
        
        const modal = document.getElementById('shop-modal');
        modal.style.display = 'flex';
        if (shopTimerEndTime > Date.now()) startShopTimerDisplay();
        
        const myState = myRole === 'p2' ? gameState.p2 : gameState.p1;
        const myAp = myState ? myState.ap || 0 : 0;
        document.getElementById('shop-my-ap').innerText = `您當前的 AP: ${myAp}`;
        
        const container = document.getElementById('shop-grid-container');
        container.innerHTML = '';
        
        const prices = {
            'disrupter': 5,
            'assault': 6,
            'bastion': 7,
            'defense': 7,
            'assassin': 8,
            'specter': 8
        };
        
        const pool = ['disrupter', 'assault', 'bastion', 'defense', 'assassin', 'specter'];
        
        pool.forEach(type => {
            const cost = prices[type];
            const chineseName = getChineseName(type);
            const card = document.createElement('div');
            card.className = 'shop-card';
            
            card.style.background = '#0d0e1a';
            card.style.border = '1px solid #1e293b';
            card.style.borderRadius = '8px';
            card.style.padding = '10px';
            card.style.cursor = 'pointer';
            card.style.display = 'flex';
            card.style.flexDirection = 'column';
            card.style.alignItems = 'center';
            card.style.transition = 'all 0.2s';
            
            if (myAp < cost) {
                card.style.opacity = '0.5';
                card.style.cursor = 'not-allowed';
            }
            
            if (selectedShopBuyType === type) {
                card.style.borderColor = '#fbbf24';
                card.style.boxShadow = '0 0 10px rgba(251, 191, 36, 0.4)';
                card.style.background = '#1e1b0c';
            }
            
            card.onclick = () => {
                if (myAp < cost) return;
                selectedShopBuyType = type;
                checkAndOpenShop();
            };
            
            card.innerHTML = `
                <div style="width: 50px; height: 50px; margin-bottom: 8px;">
                    ${getPieceSVG(type, myRole)}
                </div>
                <div style="font-weight: bold; font-size: 0.9rem; color: #f8fafc; margin-bottom: 4px;">${chineseName}</div>
                <div style="font-size: 0.8rem; color: #fbbf24; font-weight: bold;">⚡ ${cost} AP</div>
            `;
            container.appendChild(card);
        });
        
        controlsLocked = true;
    } else {
        document.getElementById('shop-modal').style.display = 'none';
        selectedShopBuyType = null;
        stopShopTimerDisplay();
    }
}

function submitShopBuy() {
    if (!selectedShopBuyType) {
        showToast("請先選取您想要購買的兵種卡片！");
        return;
    }
    const targetElement = document.querySelector('input[name="shopTarget"]:checked');
    if (!targetElement) {
        showToast("請選擇將被替換的部隊！");
        return;
    }
    const targetPiece = targetElement.value;
    
    socket.emit('submitShopChoice', {
        roomId: currentRoomId,
        choice: {
            buyType: selectedShopBuyType,
            targetPiece: targetPiece
        }
    });
    
    document.getElementById('shop-modal').style.display = 'none';
    stopShopTimerDisplay();
    document.getElementById('action-status').innerText = '⚡ 已提交購買，等候對方選擇...';
    document.getElementById('action-status').style.color = '#fbbf24';
}

function submitShopPass() {
    socket.emit('submitShopChoice', {
        roomId: currentRoomId,
        choice: {
            buyType: 'PASS'
        }
    });
    
    document.getElementById('shop-modal').style.display = 'none';
    stopShopTimerDisplay();
    document.getElementById('action-status').innerText = '⚡ 已跳過購買，等候對方選擇...';
    document.getElementById('action-status').style.color = '#fbbf24';
}
// 進大廳就顯示 AI 練習戰績（localStorage 沒有資料時顯示 0）
renderAiPracticeRecord();
renderDailyGameStatus();
renderDailyQuests();
renderWeeklyGames();
renderCoins();
// 進大廳就套用已裝備的棋盤主題，讀不到紀錄時用預設。
const savedBoards = loadBoards();
applyBoardTheme(savedBoards ? savedBoards.equipped : 'default');
// 進大廳就套用地圖背景，讀不到紀錄時用預設。
const savedPageThemes = loadPageThemes();
applyPageTheme(savedPageThemes ? savedPageThemes.equipped : 'default');
