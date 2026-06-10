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
let timerInterval = null;
let localHistory = [];

// ---- Socket 連線與監聽器重構 ----
function initSocket(initialToken = null) {
    if (socket) {
        socket.disconnect();
    }
    const socketUrl = window.location.protocol === 'file:' ? "http://localhost:3000" : undefined;
    socket = io(socketUrl, {
        auth: (cb) => {
            if (supabaseClient) {
                supabaseClient.auth.getSession().then(({ data: { session } }) => {
                    cb({ token: session ? session.access_token : null });
                }).catch(() => {
                    cb({ token: null });
                });
            } else {
                cb({ token: null });
            }
        }
    });
    bindSocketEvents();
}

// ---- 導覽與說明控制 ----
function toggleRules(show) {
    document.getElementById('rules-modal').style.display = show ? 'flex' : 'none';
}

function backToLobby() {
    // 如果正在觀戰，通知後端離開觀戰
    if (socket && myRole === 'spectator') {
        socket.emit('leaveSpectating', currentRoomId);
    } else if (socket && currentRoomId && !isGameOver) {
        // 如果正在進行遊戲，主動退回大廳即視同投降
        if (confirm("您正在對局中，返回大廳將視同投降認輸。確定要離開嗎？")) {
            socket.emit('surrender', currentRoomId);
        } else {
            return;
        }
    }
    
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
    document.querySelectorAll('.action-buttons button').forEach(btn => btn.disabled = false);
    selectedPiece = null;
    controlsLocked = false;
    
    // 請求最新歷史紀錄與進行中遊戲
    if (socket) {
        socket.emit('requestHistory');
    }
}

// ---- 動態看板匹配 ----
function startMatchmaking(targetId = null) {
    if (!socket) return alert("伺服器未連線");
    if (targetId) {
        document.getElementById('lobby-status').innerText = `正在主動挑戰玩家 (${targetId.substring(0,5)})...`;
    } else {
        document.getElementById('lobby-status').innerText = "進入隊列，等待對手中...";
    }
    socket.emit('joinMatchmaking', targetId);
}

function startAIGame() {
    if (!socket) return alert("伺服器未連線");
    document.getElementById('lobby-status').innerText = "正在建立電腦對局...";
    socket.emit('joinAIRoom');
}

// ---- 投降機制 ----
function triggerSurrender() {
    if (isGameOver || !currentRoomId || !socket) return;
    if (confirm("確定要宣佈投降（認輸）嗎？")) {
        socket.emit('surrender', currentRoomId);
    }
}

// ---- 好友對戰與房間邏輯 ----
function createPrivate() { 
    if (!socket) return alert("伺服器未連線");
    socket.emit('createPrivateRoom'); 
}
function joinPrivate() {
    if (!socket) return alert("伺服器未連線");
    const code = document.getElementById('room-input').value;
    if(code) socket.emit('joinPrivateRoom', code);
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
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Crown Shape -->
            <path d="M 25,72 L 25,36 L 37.5,50 L 50,22 L 62.5,50 L 75,36 L 75,72 Z" fill="${color}" opacity="0.9" filter="url(#glow-${team})" />
            <line x1="25" y1="72" x2="75" y2="72" stroke="#ffffff" stroke-width="3.5" />
            <line x1="25" y1="66" x2="75" y2="66" stroke="${color}" stroke-width="2.5" />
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
                <filter id="glow-${team}" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <circle cx="50" cy="50" r="42" stroke="${color}" stroke-width="1.5" fill="none" opacity="0.2" />
            <!-- Shield Outline -->
            <path d="M 22,22 L 78,22 C 78,55 50,85 50,85 C 50,85 22,55 22,22 Z" stroke="${color}" stroke-width="3.5" fill="none" filter="url(#glow-${team})" />
            <!-- Inner Solid Shield -->
            <path d="M 29,28 L 71,28 C 71,51 50,74 50,74 C 50,74 29,51 29,28 Z" fill="${color}" opacity="0.8" />
            <!-- Cross details -->
            <line x1="50" y1="22" x2="50" y2="74" stroke="#ffffff" stroke-width="2.5" />
            <path d="M 29,40 L 71,40" stroke="#ffffff" stroke-width="1.5" opacity="0.6" />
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
            
            // 1. 渲染棋子 SVG
            let pieceHtml = '';
            if (x === gameState.p1.king.x && y === gameState.p1.king.y) { 
                pieceHtml = `<div class="piece-container">${getPieceSVG('king', 'p1')}<div class="piece-label label-p1">藍王</div></div>`; 
            } 
            else if (x === gameState.p1.assault.x && y === gameState.p1.assault.y) { 
                pieceHtml = `<div class="piece-container">${getPieceSVG('assault', 'p1')}<div class="piece-label label-p1">突擊</div></div>`; 
            } 
            else if (gameState.p1.defense && gameState.p1.defense.hp > 0 && x === gameState.p1.defense.x && y === gameState.p1.defense.y) { 
                pieceHtml = `<div class="piece-container">${getPieceSVG('defense', 'p1')}<div class="piece-label label-p1">防禦 [${gameState.p1.defense.hp}]</div></div>`; 
            } 
            else if (x === gameState.p2.king.x && y === gameState.p2.king.y) { 
                pieceHtml = `<div class="piece-container">${getPieceSVG('king', 'p2')}<div class="piece-label label-p2">紅王</div></div>`; 
            } 
            else if (x === gameState.p2.assault.x && y === gameState.p2.assault.y) { 
                pieceHtml = `<div class="piece-container">${getPieceSVG('assault', 'p2')}<div class="piece-label label-p2">突擊</div></div>`; 
            } 
            else if (gameState.p2.defense && gameState.p2.defense.hp > 0 && x === gameState.p2.defense.x && y === gameState.p2.defense.y) { 
                pieceHtml = `<div class="piece-container">${getPieceSVG('defense', 'p2')}<div class="piece-label label-p2">防禦 [${gameState.p2.defense.hp}]</div></div>`; 
            }
            
            if (pieceHtml) {
                cell.innerHTML = pieceHtml;
            }

            // 2. 點擊選取自己棋子邏輯
            let isOwnPiece = false;
            let pieceType = null;
            if (myRole === 'p1') {
                if (x === gameState.p1.king.x && y === gameState.p1.king.y) { isOwnPiece = true; pieceType = 'king'; }
                else if (x === gameState.p1.assault.x && y === gameState.p1.assault.y) { isOwnPiece = true; pieceType = 'assault'; }
                else if (gameState.p1.defense && gameState.p1.defense.hp > 0 && x === gameState.p1.defense.x && y === gameState.p1.defense.y) { isOwnPiece = true; pieceType = 'defense'; }
            } else if (myRole === 'p2') {
                if (x === gameState.p2.king.x && y === gameState.p2.king.y) { isOwnPiece = true; pieceType = 'king'; }
                else if (x === gameState.p2.assault.x && y === gameState.p2.assault.y) { isOwnPiece = true; pieceType = 'assault'; }
                else if (gameState.p2.defense && gameState.p2.defense.hp > 0 && x === gameState.p2.defense.x && y === gameState.p2.defense.y) { isOwnPiece = true; pieceType = 'defense'; }
            }

            if (isOwnPiece && !isGameOver && !controlsLocked) {
                cell.classList.add('clickable-piece');
                if (selectedPiece === pieceType) {
                    cell.classList.add('selected-piece');
                }
                cell.onclick = (e) => {
                    e.stopPropagation();
                    if (selectedPiece === pieceType) {
                        selectedPiece = null;
                    } else {
                        selectedPiece = pieceType;
                    }
                    renderBoard();
                };
            } else {
                // 點擊空白處或對手棋子，取消選取
                cell.onclick = () => {
                    if (selectedPiece) {
                        selectedPiece = null;
                        renderBoard();
                    }
                };
            }

            // 3. 高亮可移動的位置與點擊移動邏輯
            if (!isSpectator && !isGameOver && !controlsLocked && selectedPiece) {
                // 國王 (K) 大移動：高亮前後左右一格
                if (selectedPiece === 'king') {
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
                // 突擊兵 (A) 或 防禦兵 (D) 變陣：高亮王周圍 3x3 九宮格的空位（排除王本身）
                else if (selectedPiece === 'assault' || selectedPiece === 'defense') {
                    let offX = x - myKing.x;
                    let offY = y - myKing.y;
                    if (Math.abs(offX) <= 1 && Math.abs(offY) <= 1) {
                        if (!(offX === 0 && offY === 0)) {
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

            boardEl.appendChild(cell);
        }
    }
}

// ---- Supabase 身份驗證邏輯與狀態變更監聽 ----
async function loginWith(provider) {
    if (!supabaseClient) return alert("Supabase 尚未配置或加載失敗");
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
    } else {
        loggedOutEl.style.display = 'block';
        loggedInEl.style.display = 'none';
    }
}

function bindSocketEvents() {
    if (!socket) return;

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
            item.innerText = `玩家 #${index + 1}: ${p.username}${guestLabel} (MMR: ${p.mmr})`;
            item.onclick = () => startMatchmaking(p.socketId);
            listEl.appendChild(item);
        });
    });

    socket.on('roomCreated', (roomId) => {
        document.getElementById('lobby-status').innerHTML = `私房已建！房間碼：<b style="color:#2563eb; font-size:1.2rem">${roomId}</b><br>請將號碼告知好友。`;
    });

    socket.on('errorMsg', (msg) => { 
        document.getElementById('lobby-status').innerText = msg; 
    });

    socket.on('gameStart', (data) => {
        myRole = data.role;
        currentRoomId = data.roomId;
        gameState = data.state;
        isGameOver = false;
        selectedPiece = null;
        controlsLocked = false;
        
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
        const myMmr = currentUser ? currentUser.mmr : 1000;
        const myAvatar = currentUser ? currentUser.avatarUrl : '';

        if (myRole === 'p1') {
            p1NameEl.innerText = myName;
            p1MmrEl.innerText = `MMR: ${myMmr}`;
            if (myAvatar) {
                p1AvatarEl.src = myAvatar;
                p1AvatarEl.style.display = 'inline-block';
            } else {
                p1AvatarEl.style.display = 'none';
            }

            p2NameEl.innerText = data.opponent.username;
            p2MmrEl.innerText = `MMR: ${data.opponent.mmr}`;
            if (data.opponent.avatarUrl) {
                p2AvatarEl.src = data.opponent.avatarUrl;
                p2AvatarEl.style.display = 'inline-block';
            } else {
                p2AvatarEl.style.display = 'none';
            }
        } else {
            p2NameEl.innerText = myName;
            p2MmrEl.innerText = `MMR: ${myMmr}`;
            if (myAvatar) {
                p2AvatarEl.src = myAvatar;
                p2AvatarEl.style.display = 'inline-block';
            } else {
                p2AvatarEl.style.display = 'none';
            }

            p1NameEl.innerText = data.opponent.username;
            p1MmrEl.innerText = `MMR: ${data.opponent.mmr}`;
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
            selectedPiece = null;
            document.getElementById('action-status').innerText = '🏁 對局結束';
            document.getElementById('action-status').style.color = '#ef4444';
            document.getElementById('action-buttons-group').style.display = 'none';
            // 彈出結算畫面
            showGameOverModal(result.winnerKey, result.endReason, result.log);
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
            }
        }
        renderBoard();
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
            item.innerHTML = `
                <span class="game-info">🎮 房間 #${game.roomId.substring(0, 6)} | <b>${game.p1}</b> vs <b>${game.p2}</b> (第 ${game.roundsCount} 回合)</span>
                <span class="game-action">觀眾: ${game.spectatorCount}人 <button class="spectate-btn" onclick="spectateGame('${game.roomId}')">觀戰 👁️</button></span>
            `;
            listEl.appendChild(item);
        });
    });

    socket.on('timerSync', (data) => {
        startClientTimer(data.endTime, data.duration);
    });

    socket.on('leaderboardUpdate', (leaderboard) => {
        const listEl = document.getElementById('leaderboard-list');
        listEl.innerHTML = '';
        
        if (!leaderboard || leaderboard.length === 0) {
            listEl.innerHTML = '<div class="leaderboard-empty">目前沒有排行資料 (需玩家使用第三方登入以記錄積分)</div>';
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
            item.className = 'leaderboard-item';
            
            const total = entry.wins + entry.losses;
            const rate = total > 0 ? Math.round((entry.wins / total) * 100) : 0;
            
            item.innerHTML = `
                <div class="leaderboard-left">
                    <span class="leaderboard-rank ${rankClass}">${medal}</span>
                    <span class="leaderboard-name">${entry.username}</span>
                </div>
                <div class="leaderboard-right">
                    <span class="leaderboard-mmr">${entry.mmr} MMR</span>
                    <span class="leaderboard-stats">${entry.wins}勝 / ${entry.losses}敗 (${rate}%)</span>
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
                <div class="history-summary">${entry.endReason} (${entry.roundsCount} 回合)</div>
            `;
            item.onclick = () => showHistoryDetails(entry.gameId);
            listEl.appendChild(item);
        });
    });

    socket.on('profileUpdate', (updatedProfile) => {
        currentUser = updatedProfile;
        updateAuthUI(currentUser);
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
            mmr: profile?.mmr || 1000,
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

// ---- 對局結算彈窗邏輯 ----
function closeGameOverModal() {
    document.getElementById('game-over-modal').style.display = 'none';
    backToLobby();
}

function showGameOverModal(winnerKey, endReason, lastLog) {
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
        if (outcome === 'victory') {
            statsDetail = `
                <p>📈 <b>戰績更新：</b>勝場 +1</p>
                ${(isMatchmaking && !isGuest) ? '<p>⚡ <b>MMR 積分：</b><span class="mmr-change-up">+25</span></p>' : '<p>💡 <b>模式說明：</b>非匹配模式或以訪客遊玩，不變動積分</p>'}
            `;
        } else if (outcome === 'defeat') {
            statsDetail = `
                <p>📉 <b>戰績更新：</b>敗場 +1</p>
                ${(isMatchmaking && !isGuest) ? '<p>⚡ <b>MMR 積分：</b><span class="mmr-change-down">-25</span></p>' : '<p>💡 <b>模式說明：</b>非匹配模式或以訪客遊玩，不變動積分</p>'}
            `;
        } else {
            statsDetail = `
                <p>🤝 <b>戰績更新：</b>平手</p>
                <p>⚡ <b>MMR 積分：</b>無變動</p>
            `;
        }
        
        statsHtml = `
            <div class="game-over-stats-box">
                ${statsDetail}
                <p class="game-over-reason">📜 <b>原因：</b>${endReason || '對局正常結束'}</p>
            </div>
        `;
    }
    
    bodyEl.innerHTML = statsHtml;
    modal.style.display = 'flex';
}