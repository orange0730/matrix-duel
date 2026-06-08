// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.static(__dirname));

const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

const HISTORY_FILE = path.join(__dirname, 'history.json');
let gameHistory = [];
try {
    if (fs.existsSync(HISTORY_FILE)) {
        gameHistory = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    }
} catch (err) {
    console.error("無法讀取歷史紀錄：", err);
}

let matchmakingQueue = []; // 元素為 { id: socket.id, time: Date.now() }
let rooms = {};

// 廣播目前的排隊狀況給大廳所有人
function broadcastQueueStatus() {
    const topThree = matchmakingQueue.slice(0, 3).map(p => p.id);
    io.emit('queueStatusUpdate', topThree);
}

// 取得活躍房間列表
function getActiveGamesList() {
    return Object.keys(rooms)
        .filter(roomId => rooms[roomId].p2) // 只顯示對局已開始的房間
        .map(roomId => {
            const room = rooms[roomId];
            return {
                roomId,
                p1: room.p1.substring(0, 6),
                p2: room.p2.substring(0, 6),
                roundsCount: room.roundsCount || 0,
                spectatorCount: room.spectators ? room.spectators.length : 0
            };
        });
}

// 廣播活躍房間給大廳所有人
function broadcastActiveGames() {
    io.emit('activeGamesUpdate', getActiveGamesList());
}

// 儲存對局歷史
function saveGameHistory(roomId, room, winnerKey, endReason) {
    const historyEntry = {
        gameId: roomId,
        mode: roomId.startsWith('match_') ? 'matchmaking' : 'private',
        date: new Date().toISOString(),
        p1: room.p1.substring(0, 6),
        p2: room.p2 ? room.p2.substring(0, 6) : '未知',
        winner: winnerKey,
        endReason: endReason,
        roundsCount: room.roundsCount || 0,
        logs: room.battleLogs || []
    };
    gameHistory.unshift(historyEntry);
    if (gameHistory.length > 20) {
        gameHistory = gameHistory.slice(0, 20);
    }
    try {
        fs.writeFileSync(HISTORY_FILE, JSON.stringify(gameHistory, null, 2), 'utf8');
        io.emit('historyUpdate', gameHistory); // 廣播給所有人更新歷史
    } catch (err) {
        console.error("無法寫入歷史紀錄：", err);
    }
}

// 行動有效性校驗
function isValidAction(action) {
    if (!action) return false;
    if (typeof action === 'string') {
        return ['CHARGE', 'MOVE_UP', 'MOVE_DOWN', 'MOVE_LEFT', 'MOVE_RIGHT'].includes(action);
    }
    if (typeof action === 'object') {
        if (action.type !== 'INNER' || !action.payload) return false;
        const { piece, targetOffset } = action.payload;
        if (piece !== 'assault' && piece !== 'defense') return false;
        if (!targetOffset || typeof targetOffset.x !== 'number' || typeof targetOffset.y !== 'number') return false;
        const dx = Math.round(targetOffset.x);
        const dy = Math.round(targetOffset.y);
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return false;
        if (dx === 0 && dy === 0) return false;
        return true;
    }
    return false;
}

// 回合超時處理
function handleRoomTimeout(roomId) {
    const room = rooms[roomId];
    if (!room) return;

    const p1Submitted = !!room.choices.p1;
    const p2Submitted = !!room.choices.p2;

    let winnerKey = 'draw';
    let winnerRole = '平手！';
    let logMsg = '';
    let endReason = '超時未行動';

    if (!p1Submitted && !p2Submitted) {
        logMsg = '⏳ 雙方均超時未行動。\n🏁 對局平手！';
        winnerKey = 'draw';
        endReason = '雙方均超時未行動';
    } else if (!p1Submitted) {
        logMsg = '⏳ 藍方超時未行動。\n🏁 紅方獲勝！';
        winnerKey = 'p2';
        winnerRole = '紅方獲勝！';
        endReason = '藍方超時未行動';
    } else if (!p2Submitted) {
        logMsg = '⏳ 紅方超時未行動。\n🏁 藍方獲勝！';
        winnerKey = 'p1';
        winnerRole = '藍方獲勝！';
        endReason = '紅方超時未行動';
    }

    room.roundsCount = (room.roundsCount || 0) + 1;
    room.battleLogs.push(`第 ${room.roundsCount} 回合：\n${logMsg}`);

    endGame(roomId, logMsg, endReason, winnerKey);
}

// 啟動計時器
function startRoomTimer(roomId) {
    const room = rooms[roomId];
    if (!room) return;

    if (room.timerId) {
        clearTimeout(room.timerId);
    }

    const DURATION = 30000; // 30 秒
    room.endTime = Date.now() + DURATION;

    io.to(roomId).emit('timerSync', {
        endTime: room.endTime,
        duration: DURATION
    });

    room.timerId = setTimeout(() => {
        handleRoomTimeout(roomId);
    }, DURATION);
}

// 結束對局並清理
function endGame(roomId, logMsg, endReason, winnerKey) {
    const room = rooms[roomId];
    if (!room) return;

    if (room.timerId) {
        clearTimeout(room.timerId);
        room.timerId = null;
    }

    const result = {
        gameState: room.gameState,
        log: logMsg,
        gameOver: true
    };
    io.to(roomId).emit('roundResolved', result);

    saveGameHistory(roomId, room, winnerKey, endReason);
    delete rooms[roomId];
    broadcastActiveGames();
}

io.on('connection', (socket) => {
    console.log(`玩家連線: ${socket.id}`);
    broadcastQueueStatus();
    socket.emit('activeGamesUpdate', getActiveGamesList());
    socket.emit('historyUpdate', gameHistory);

    // ---- 1. 隨機匹配（或點擊看板匹配） ----
    socket.on('joinMatchmaking', (targetId = null) => {
        // 檢查是否已在其他房間遊戲中
        for (const rId in rooms) {
            if (rooms[rId].p1 === socket.id || rooms[rId].p2 === socket.id) {
                socket.emit('errorMsg', '您已在對局中，請先完成對局');
                return;
            }
        }

        // 如果是正常排隊
        if (!targetId) {
            if (matchmakingQueue.some(p => p.id === socket.id)) return;
            
            // 檢查隊列裡有沒有人可以配對
            if (matchmakingQueue.length > 0) {
                const opponent = matchmakingQueue.shift();
                startGame(socket.id, opponent.id);
            } else {
                matchmakingQueue.push({ id: socket.id, time: Date.now() });
                broadcastQueueStatus();
            }
        } 
        // 如果是指定點擊看板上的某人匹配
        else {
            const index = matchmakingQueue.findIndex(p => p.id === targetId);
            if (index !== -1 && targetId !== socket.id) {
                matchmakingQueue.splice(index, 1); // 移出佇列
                startGame(socket.id, targetId);
            } else {
                socket.emit('errorMsg', '該玩家已進入對局或無法與自己配對');
            }
        }
    });

    // 取消匹配（回到大廳）
    socket.on('leaveMatchmaking', () => {
        matchmakingQueue = matchmakingQueue.filter(p => p.id !== socket.id);
        broadcastQueueStatus();
    });

    // ---- 2. 好友房間 ----
    socket.on('createPrivateRoom', () => {
        const roomId = Math.floor(100000 + Math.random() * 900000).toString();
        socket.join(roomId);
        rooms[roomId] = {
            p1: socket.id, 
            p2: null, 
            choices: { p1: null, p2: null },
            gameState: {
                p1: { king: {x:4, y:8}, assault: {x:3, y:8}, defense: {x:5, y:8} },
                p2: { king: {x:4, y:0}, assault: {x:3, y:0}, defense: {x:5, y:0} }
            },
            spectators: [],
            roundsCount: 0,
            battleLogs: [],
            timerId: null,
            endTime: null
        };
        socket.emit('roomCreated', roomId);
    });

    socket.on('joinPrivateRoom', (roomId) => {
        const room = rooms[roomId];
        if (room && !room.p2) {
            // 檢查是否已在其他房間遊戲中
            for (const rId in rooms) {
                if (rooms[rId].p1 === socket.id || rooms[rId].p2 === socket.id) {
                    socket.emit('errorMsg', '您已在對局中，請先投降或結束對局');
                    return;
                }
            }
            if (room.p1 === socket.id) {
                socket.emit('errorMsg', '無法加入自己創建的房間');
                return;
            }

            // 移除出排隊佇列
            matchmakingQueue = matchmakingQueue.filter(p => p.id !== socket.id);
            broadcastQueueStatus();

            room.p2 = socket.id;
            socket.join(roomId);
            
            // 廣播遊戲開始
            io.to(room.p1).emit('gameStart', { roomId, role: 'p1', state: room.gameState });
            io.to(room.p2).emit('gameStart', { roomId, role: 'p2', state: room.gameState });
            
            broadcastActiveGames();
            startRoomTimer(roomId);
        } else {
            socket.emit('errorMsg', '房間不存在或已滿');
        }
    });

    // ---- 3. 觀戰機制 ----
    socket.on('spectateRoom', (roomId) => {
        const room = rooms[roomId];
        if (!room) {
            socket.emit('errorMsg', '該房間已不存在');
            return;
        }

        socket.join(roomId);
        if (!room.spectators.includes(socket.id)) {
            room.spectators.push(socket.id);
        }

        socket.emit('spectatorStart', {
            roomId,
            gameState: room.gameState,
            roundsCount: room.roundsCount || 0,
            battleLogs: room.battleLogs || [],
            p1: room.p1.substring(0, 6),
            p2: room.p2 ? room.p2.substring(0, 6) : '等待中',
            endTime: room.endTime,
            p1Ready: !!room.choices.p1,
            p2Ready: !!room.choices.p2
        });

        broadcastActiveGames();
    });

    socket.on('leaveSpectating', (roomId) => {
        socket.leave(roomId);
        const room = rooms[roomId];
        if (room && room.spectators) {
            room.spectators = room.spectators.filter(id => id !== socket.id);
            broadcastActiveGames();
        }
    });

    // ---- 4. 戰鬥指令與結算 ----
    socket.on('submitAction', ({ roomId, action }) => {
        const room = rooms[roomId];
        if (!room) return;

        if (!isValidAction(action)) {
            socket.emit('errorMsg', '無效的行動指令！');
            return;
        }

        const role = room.p1 === socket.id ? 'p1' : 'p2';
        room.choices[role] = action;
        
        // 通知對手我方已就緒，以及通知觀戰者
        socket.to(roomId).emit('opponentReady', { role });

        if (room.choices.p1 && room.choices.p2) {
            if (room.timerId) {
                clearTimeout(room.timerId);
                room.timerId = null;
            }

            room.roundsCount = (room.roundsCount || 0) + 1;
            const result = resolveGameLogic(room);
            
            const roundLog = `第 ${room.roundsCount} 回合：\n${result.log}`;
            room.battleLogs.push(roundLog);

            if (result.gameOver) {
                endGame(roomId, result.log, result.endReason, result.winnerKey);
            } else {
                io.to(roomId).emit('roundResolved', {
                    gameState: room.gameState,
                    log: result.log,
                    gameOver: false
                });
                room.choices.p1 = null;
                room.choices.p2 = null;
                startRoomTimer(roomId);
            }
        }
    });

    // ---- 5. 投降機制 ----
    socket.on('surrender', (roomId) => {
        const room = rooms[roomId];
        if (!room) return;

        const loserRole = room.p1 === socket.id ? '藍方' : '紅方';
        const winnerRole = room.p1 === socket.id ? '紅方獲勝！' : '藍方獲勝！';
        const winnerKey = room.p1 === socket.id ? 'p2' : 'p1';
        const endReason = `${loserRole}宣佈投降`;
        
        room.roundsCount = (room.roundsCount || 0) + 1;
        const logMsg = `${loserRole}宣佈投降。\n🏁 ${winnerRole}`;
        room.battleLogs.push(`第 ${room.roundsCount} 回合：\n${logMsg}`);
        
        endGame(roomId, logMsg, endReason, winnerKey);
    });

    // 請求歷史紀錄
    socket.on('requestHistory', () => {
        socket.emit('historyUpdate', gameHistory);
    });

    // 離開房間/斷線處理
    socket.on('disconnect', () => {
        matchmakingQueue = matchmakingQueue.filter(p => p.id !== socket.id);
        broadcastQueueStatus();

        // 處理玩家斷線
        for (const roomId in rooms) {
            const room = rooms[roomId];
            
            // 觀眾斷線
            if (room.spectators && room.spectators.includes(socket.id)) {
                room.spectators = room.spectators.filter(id => id !== socket.id);
                broadcastActiveGames();
            }

            // 選手斷線
            if (room.p1 === socket.id || room.p2 === socket.id) {
                // 如果房間還沒有對手加入就斷線，直接刪除
                if (!room.p2) {
                    if (room.timerId) clearTimeout(room.timerId);
                    delete rooms[roomId];
                    broadcastActiveGames();
                    continue;
                }

                const opponentId = room.p1 === socket.id ? room.p2 : room.p1;
                const loserRole = room.p1 === socket.id ? '藍方' : '紅方';
                const winnerRole = room.p1 === socket.id ? '紅方獲勝！' : '藍方獲勝！';
                const winnerKey = room.p1 === socket.id ? 'p2' : 'p1';
                const endReason = `${loserRole}斷線`;
                
                room.roundsCount = (room.roundsCount || 0) + 1;
                const logMsg = `${loserRole}與伺服器斷開連線。\n🏁 ${winnerRole}`;
                room.battleLogs.push(`第 ${room.roundsCount} 回合：\n${logMsg}`);
                
                endGame(roomId, logMsg, endReason, winnerKey);
            }
        }
    });
});

function startGame(p1Id, p2Id) {
    const roomId = `match_${Date.now()}`;
    io.sockets.sockets.get(p1Id).join(roomId);
    io.sockets.sockets.get(p2Id).join(roomId);

    rooms[roomId] = {
        p1: p1Id, 
        p2: p2Id, 
        choices: { p1: null, p2: null },
        gameState: {
            p1: { king: {x:4, y:8}, assault: {x:3, y:8}, defense: {x:5, y:8} },
            p2: { king: {x:4, y:0}, assault: {x:3, y:0}, defense: {x:5, y:0} }
        },
        spectators: [],
        roundsCount: 0,
        battleLogs: [],
        timerId: null,
        endTime: null
    };

    // 雙向佇列清理
    matchmakingQueue = matchmakingQueue.filter(p => p.id !== p1Id && p.id !== p2Id);

    io.to(p1Id).emit('gameStart', { roomId, role: 'p1', state: rooms[roomId].gameState });
    io.to(p2Id).emit('gameStart', { roomId, role: 'p2', state: rooms[roomId].gameState });
    
    broadcastQueueStatus();
    broadcastActiveGames();
    startRoomTimer(roomId);
}

function resolveGameLogic(room) {
    let state = room.gameState;
    let act1 = room.choices.p1;
    let act2 = room.choices.p2;
    let logs = [];
    let gameOver = false;
    let winnerKey = 'draw';
    let endReason = '';

    if (act1 && act1.type === 'INNER') executeInnerMove(state.p1, act1.payload, logs, "藍方");
    if (act2 && act2.type === 'INNER') executeInnerMove(state.p2, act2.payload, logs, "紅方");

    let p1ActionStr = (act1 && act1.type) ? 'INNER' : act1;
    let p2ActionStr = (act2 && act2.type) ? 'INNER' : act2;

    let p1Hit = false, p2Hit = false;
    if (p1ActionStr === 'CHARGE') {
        let dx = state.p1.assault.x - state.p1.king.x;
        let dy = state.p1.assault.y - state.p1.king.y;
        p1Hit = checkChargeHit(state.p1.assault, dx, dy, state.p2.king, state.p2.defense);
        logs.push(p1Hit ? "藍方突擊兵精準斬首！" : "藍方突擊兵衝鋒，但被阻擋或未命中。");
    }
    if (p2ActionStr === 'CHARGE') {
        let dx = state.p2.assault.x - state.p2.king.x;
        let dy = state.p2.assault.y - state.p2.king.y;
        p2Hit = checkChargeHit(state.p2.assault, dx, dy, state.p1.king, state.p1.defense);
        logs.push(p2Hit ? "紅方突擊兵精準斬首！" : "紅方突擊兵衝鋒，但被阻擋或未命中。");
    }

    if (p1Hit && p2Hit) { 
        logs.push("雙方王同時被刺殺，平手！"); 
        gameOver = true; 
        winnerKey = 'draw';
        endReason = "雙方刺客同時得手";
    }
    else if (p1Hit) { 
        logs.push("藍方獲勝！"); 
        gameOver = true; 
        winnerKey = 'p1';
        endReason = "藍方突擊兵精準斬首！";
    }
    else if (p2Hit) { 
        logs.push("紅方獲勝！"); 
        gameOver = true; 
        winnerKey = 'p2';
        endReason = "紅方突擊兵精準斬首！";
    }

    if (!gameOver) {
        if (p1ActionStr.startsWith('MOVE_')) executeMove(state.p1, p1ActionStr, 1);
        if (p2ActionStr.startsWith('MOVE_')) executeMove(state.p2, p2ActionStr, 2);

        if (state.p1.king.x === state.p2.king.x && state.p1.king.y === state.p2.king.y) {
            logs.push("雙方王正面相撞，同歸於盡！平手！");
            gameOver = true;
            winnerKey = 'draw';
            endReason = "雙方國王正面相撞";
        }
    }

    return { gameState: state, log: logs.join('\n'), gameOver, winnerKey, endReason };
}

function executeInnerMove(playerState, payload, logs, teamName) {
    const { piece, targetOffset } = payload;
    let targetX = playerState.king.x + targetOffset.x;
    let targetY = playerState.king.y + targetOffset.y;
    if (targetX < 0 || targetX > 8 || targetY < 0 || targetY > 8) return;

    if (piece === 'assault') {
        if (targetX === playerState.defense.x && targetY === playerState.defense.y) {
            [playerState.assault, playerState.defense] = [playerState.defense, playerState.assault];
            logs.push(`${teamName}：突擊兵與防禦兵互換。`);
        } else if (!(targetX === playerState.king.x && targetY === playerState.king.y)) {
            playerState.assault = { x: targetX, y: targetY };
            logs.push(`${teamName}：突擊兵位移變陣。`);
        }
    } else if (piece === 'defense') {
        if (targetX === playerState.assault.x && targetY === playerState.assault.y) {
            [playerState.assault, playerState.defense] = [playerState.defense, playerState.assault];
            logs.push(`${teamName}：防禦兵與突擊兵互換。`);
        } else if (!(targetX === playerState.king.x && targetY === playerState.king.y)) {
            playerState.defense = { x: targetX, y: targetY };
            logs.push(`${teamName}：防禦兵位移變陣。`);
        }
    }
}

function executeMove(playerState, action, playerNum) {
    let dx = 0, dy = 0;
    const upDy = playerNum === 1 ? -1 : 1;
    const downDy = playerNum === 1 ? 1 : -1;
    const leftDx = playerNum === 1 ? -1 : 1;
    const rightDx = playerNum === 1 ? 1 : -1;
    if (action === 'MOVE_UP') dy = upDy;
    if (action === 'MOVE_DOWN') dy = downDy;
    if (action === 'MOVE_LEFT') dx = leftDx;
    if (action === 'MOVE_RIGHT') dx = rightDx;
    const nK = { x: playerState.king.x + dx, y: playerState.king.y + dy };
    const nA = { x: playerState.assault.x + dx, y: playerState.assault.y + dy };
    const nD = { x: playerState.defense.x + dx, y: playerState.defense.y + dy };
    const isOut = (p) => p.x < 0 || p.x > 8 || p.y < 0 || p.y > 8;
    if (!isOut(nK) && !isOut(nA) && !isOut(nD)) {
        playerState.king = nK; playerState.assault = nA; playerState.defense = nD;
    }
}

function checkChargeHit(attacker, dx, dy, tKing, tDefense) {
    if (dx === 0 && dy === 0) return false;
    let stepX = dx === 0 ? 0 : dx / Math.abs(dx);
    let stepY = dy === 0 ? 0 : dy / Math.abs(dy);
    let cX = attacker.x + stepX; let cY = attacker.y + stepY;
    while (cX >= 0 && cX <= 8 && cY >= 0 && cY <= 8) {
        if (cX === tDefense.x && cY === tDefense.y) return false;
        if (cX === tKing.x && cY === tKing.y) return true;
        cX += stepX; cY += stepY;
    }
    return false;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`伺服器運行於埠號 ${PORT}`));