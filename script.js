// script.js
const socket = window.location.protocol === 'file:' 
    ? io("http://localhost:3000") 
    : io();

let myRole = null;
let currentRoomId = null;
let gameState = null;
let isGameOver = false;
let innerMoveSetup = { active: false, piece: null };
let timerInterval = null;
let localHistory = [];

// ---- 導覽與說明控制 ----
function toggleRules(show) {
    document.getElementById('rules-modal').style.display = show ? 'flex' : 'none';
}

function backToLobby() {
    // 如果正在觀戰，通知後端離開觀戰
    if (myRole === 'spectator') {
        socket.emit('leaveSpectating', currentRoomId);
    } else if (currentRoomId && !isGameOver) {
        // 如果正在進行遊戲，主動退回大廳即視同投降
        if (confirm("您正在對局中，返回大廳將視同投降認輸。確定要離開嗎？")) {
            socket.emit('surrender', currentRoomId);
        } else {
            return;
        }
    }
    
    // 如果在配對中，通知後端離開排隊
    socket.emit('leaveMatchmaking');
    
    // 重置計時器
    stopClientTimer();
    
    // 重置前端介面狀態
    document.getElementById('lobby').style.display = 'block';
    document.getElementById('game-stage').style.display = 'none';
    document.getElementById('lobby-status').innerText = '';
    document.querySelectorAll('.action-buttons button').forEach(btn => btn.disabled = false);
    cancelInnerMoveSetup();
    
    // 請求最新歷史紀錄與進行中遊戲
    socket.emit('requestHistory');
}

// ---- 動態看板匹配 ----
function startMatchmaking(targetId = null) {
    if (targetId) {
        document.getElementById('lobby-status').innerText = `正在主動挑戰玩家 (${targetId.substring(0,5)})...`;
    } else {
        document.getElementById('lobby-status').innerText = "進入隊列，等待對手中...";
    }
    socket.emit('joinMatchmaking', targetId);
}

// 接收後端排隊更新，渲染前三名看板
socket.on('queueStatusUpdate', (topThreeIds) => {
    const listEl = document.getElementById('queue-list');
    listEl.innerHTML = '';
    
    const opponents = topThreeIds.filter(id => id !== socket.id);
    
    if (opponents.length === 0) {
        listEl.innerHTML = '<div class="queue-empty">目前沒有其他玩家在排隊</div>';
        return;
    }
    
    opponents.forEach((id, index) => {
        const item = document.createElement('div');
        item.className = 'queue-item';
        item.innerText = `玩家 #${index + 1} (ID: ${id.substring(0, 6)}) `;
        item.onclick = () => startMatchmaking(id);
        listEl.appendChild(item);
    });
});

// ---- 投降機制 ----
function triggerSurrender() {
    if (isGameOver || !currentRoomId) return;
    if (confirm("確定要宣佈投降（認輸）嗎？")) {
        socket.emit('surrender', currentRoomId);
    }
}

// ---- 好友對戰與房間邏輯 ----
function createPrivate() { socket.emit('createPrivateRoom'); }
socket.on('roomCreated', (roomId) => {
    document.getElementById('lobby-status').innerHTML = `私房已建！房間碼：<b style="color:#2563eb; font-size:1.2rem">${roomId}</b><br>請將號碼告知好友。`;
});
function joinPrivate() {
    const code = document.getElementById('room-input').value;
    if(code) socket.emit('joinPrivateRoom', code);
}
socket.on('errorMsg', (msg) => { document.getElementById('lobby-status').innerText = msg; });

socket.on('gameStart', (data) => {
    myRole = data.role;
    currentRoomId = data.roomId;
    gameState = data.state;
    isGameOver = false;
    innerMoveSetup = { active: false, piece: null };
    
    document.getElementById('lobby').style.display = 'none';
    document.getElementById('game-stage').style.display = 'block';
    
    const roleDisplay = document.getElementById('my-role-display');
    roleDisplay.innerText = myRole === 'p1' ? '藍方 (下)' : '紅方 (上)';
    roleDisplay.style.color = myRole === 'p1' ? '#3b82f6' : '#ef4444';
    document.getElementById('room-id-display').innerText = currentRoomId;

    // 重置控制面板顯示（針對觀戰後重新加入對局的情況）
    document.getElementById('surrender-btn').style.display = 'block';
    document.getElementById('control-panel').style.display = 'block';
    document.getElementById('action-buttons-group').style.display = 'flex';
    document.getElementById('action-status').style.color = '#10b981';
    document.getElementById('log').innerText = '等待雙方就緒...';
    
    stopClientTimer();
    renderBoard();
});

// ---- 遊戲操作與提交 ----
function sendAction(action) {
    if (isGameOver) return;
    cancelInnerMoveSetup();
    socket.emit('submitAction', { roomId: currentRoomId, action: action });
    lockControls('已蓋牌，等待對方交牌...');
}

function prepareInnerMove(pieceType) {
    if (isGameOver) return;
    innerMoveSetup.active = true;
    innerMoveSetup.piece = pieceType;
    document.getElementById('action-status').innerText = `選取棋盤亮區以完成變陣`;
    renderBoard();
}

// 點擊變陣取消
function cancelInnerMoveSetup() {
    innerMoveSetup.active = false;
    innerMoveSetup.piece = null;
}

function selectTargetGrid(offsetX, offsetY) {
    if (!innerMoveSetup.active) return;
    const actionPayload = {
        type: 'INNER',
        payload: { piece: innerMoveSetup.piece, targetOffset: { x: offsetX, y: offsetY } }
    };
    socket.emit('submitAction', { roomId: currentRoomId, action: actionPayload });
    cancelInnerMoveSetup();
    lockControls('已蓋牌，等待對方交牌...');
}

function lockControls(msg) {
    document.getElementById('action-status').innerText = msg;
    document.querySelectorAll('.action-buttons button').forEach(btn => btn.disabled = true);
}

socket.on('opponentReady', (data) => {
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
    renderBoard();
    
    stopClientTimer();
    
    if (result.gameOver) {
        isGameOver = true;
        document.getElementById('action-status').innerText = '🏁 對局結束';
        document.getElementById('action-status').style.color = '#ef4444';
        document.getElementById('action-buttons-group').style.display = 'none';
    } else {
        if (myRole === 'spectator') {
            document.getElementById('action-status').innerText = '👀 觀戰中，等候玩家出牌...';
            document.getElementById('action-status').style.color = '#a78bfa';
        } else {
            document.getElementById('action-status').innerText = '請選擇本回合行動';
            document.getElementById('action-status').style.color = '#10b981';
            document.querySelectorAll('.action-buttons button').forEach(btn => btn.disabled = false);
        }
    }
});

// ---- 觀戰功能前端處理 ----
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
        item.innerHTML = `
            <span class="game-info">🎮 房間 #${game.roomId.substring(0, 6)} | <b>${game.p1}</b> vs <b>${game.p2}</b> (第 ${game.roundsCount} 回合)</span>
            <span class="game-action">觀眾: ${game.spectatorCount}人 <button class="spectate-btn" onclick="spectateGame('${game.roomId}')">觀戰 👁️</button></span>
        `;
        listEl.appendChild(item);
    });
});

function spectateGame(roomId) {
    socket.emit('spectateRoom', roomId);
}

// ---- 計時器前端處理 ----
socket.on('timerSync', (data) => {
    startClientTimer(data.endTime, data.duration);
});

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

// ---- 歷史紀錄前端處理 ----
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
            const shortSockId = socket.id ? socket.id.substring(0, 6) : '';
            if (entry.p1 === shortSockId && entry.winner === 'p1') {
                resultBadge = `<span class="badge badge-win">獲勝</span>`;
            } else if (entry.p2 === shortSockId && entry.winner === 'p2') {
                resultBadge = `<span class="badge badge-win">獲勝</span>`;
            } else if ((entry.p1 === shortSockId && entry.winner === 'p2') || (entry.p2 === shortSockId && entry.winner === 'p1')) {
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
            <div class="history-summary">${entry.endReason} (${entry.roundsCount} 回合)</div>
        `;
        item.onclick = () => showHistoryDetails(entry.gameId);
        listEl.appendChild(item);
    });
});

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

function getPieceSVG(type, team) {
    const color = team === 'p1' ? '#3b82f6' : '#ef4444';
    
    if (type === 'king') {
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <!-- Outer segmented ring -->
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="2" fill="none" opacity="0.3" />
            <circle cx="50" cy="50" r="36" stroke="${color}" stroke-width="2.5" fill="none" stroke-dasharray="14 10" filter="url(#glow-${team})" />
            <!-- Central core matrix (Diamond inside cross) -->
            <line x1="50" y1="20" x2="50" y2="80" stroke="${color}" stroke-width="2.5" opacity="0.8" />
            <line x1="20" y1="50" x2="80" y2="50" stroke="${color}" stroke-width="2.5" opacity="0.8" />
            <polygon points="50,26 74,50 50,74 26,50" fill="${color}" opacity="0.9" />
            <polygon points="50,34 66,50 50,66 34,50" fill="#ffffff" />
            <circle cx="50" cy="50" r="4" fill="${color}" />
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
            <!-- Sharp triangle / Delta Shard -->
            <polygon points="50,14 84,78 16,78" stroke="${color}" stroke-width="2.5" fill="none" filter="url(#glow-${team})" />
            <!-- Inner charging spearhead -->
            <polygon points="50,30 70,70 50,60 30,70" fill="${color}" opacity="0.9" />
            <!-- Acceleration thrust lines -->
            <line x1="50" y1="14" x2="50" y2="60" stroke="#ffffff" stroke-width="2.5" />
            <line x1="38" y1="68" x2="26" y2="78" stroke="${color}" stroke-width="1.5" opacity="0.6" />
            <line x1="62" y1="68" x2="74" y2="78" stroke="${color}" stroke-width="1.5" opacity="0.6" />
        </svg>
        `;
    } else if (type === 'defense') {
        return `
        <svg viewBox="0 0 100 100" class="piece-svg">
            <defs>
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <!-- Hexagonal fortress boundary -->
            <polygon points="50,13 83,32 83,70 50,89 17,70 17,32" stroke="${color}" stroke-width="2.5" fill="none" filter="url(#glow-${team})" />
            <!-- Inner honeycomb shield gate -->
            <polygon points="50,23 74,37 74,65 50,79 26,65 26,37" fill="${color}" opacity="0.8" />
            <!-- Structural shield lines -->
            <line x1="50" y1="13" x2="50" y2="89" stroke="#ffffff" stroke-width="2" opacity="0.7" />
            <line x1="17" y1="32" x2="83" y2="70" stroke="#ffffff" stroke-width="1.5" opacity="0.4" />
            <line x1="17" y1="70" x2="83" y2="32" stroke="#ffffff" stroke-width="1.5" opacity="0.4" />
        </svg>
        `;
    }
}

// ---- 棋盤渲染 ----
function renderBoard() {
    const boardEl = document.getElementById('board');
    boardEl.innerHTML = '';
    const isP2 = myRole === 'p2';
    const isSpectator = myRole === 'spectator';
    const myKing = isSpectator ? gameState.p1.king : (isP2 ? gameState.p2.king : gameState.p1.king);

    for (let row = 0; row < 9; row++) {
        for (let col = 0; col < 9; col++) {
            let y = isP2 ? 8 - row : row;
            let x = isP2 ? 8 - col : col;
            const cell = document.createElement('div');
            cell.className = 'cell';
            
            if (x === gameState.p1.king.x && y === gameState.p1.king.y) { 
                cell.innerHTML = `<div class="piece-container">${getPieceSVG('king', 'p1')}<div class="piece-label label-p1">藍王</div></div>`; 
            } 
            else if (x === gameState.p1.assault.x && y === gameState.p1.assault.y) { 
                cell.innerHTML = `<div class="piece-container">${getPieceSVG('assault', 'p1')}<div class="piece-label label-p1">突擊</div></div>`; 
            } 
            else if (x === gameState.p1.defense.x && y === gameState.p1.defense.y) { 
                cell.innerHTML = `<div class="piece-container">${getPieceSVG('defense', 'p1')}<div class="piece-label label-p1">防禦</div></div>`; 
            } 
            else if (x === gameState.p2.king.x && y === gameState.p2.king.y) { 
                cell.innerHTML = `<div class="piece-container">${getPieceSVG('king', 'p2')}<div class="piece-label label-p2">紅王</div></div>`; 
            } 
            else if (x === gameState.p2.assault.x && y === gameState.p2.assault.y) { 
                cell.innerHTML = `<div class="piece-container">${getPieceSVG('assault', 'p2')}<div class="piece-label label-p2">突擊</div></div>`; 
            } 
            else if (x === gameState.p2.defense.x && y === gameState.p2.defense.y) { 
                cell.innerHTML = `<div class="piece-container">${getPieceSVG('defense', 'p2')}<div class="piece-label label-p2">防禦</div></div>`; 
            }

            if (!isSpectator && innerMoveSetup.active) {
                let offX = x - myKing.x; let offY = y - myKing.y;
                if (Math.abs(offX) <= 1 && Math.abs(offY) <= 1) {
                    if (!(offX === 0 && offY === 0)) {
                        cell.classList.add('highlight-inner');
                        cell.onclick = () => selectTargetGrid(offX, offY);
                    }
                }
            }
            boardEl.appendChild(cell);
        }
    }
}