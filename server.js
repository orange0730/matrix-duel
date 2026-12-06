// server.js
require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(cors());
app.use(express.static(__dirname));

// 初始化 Supabase Client (以 Admin 權限，因為需要更新 wins/losses/mmr)
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
let supabase = null;

if (supabaseUrl && supabaseUrl !== 'your_supabase_project_url' && supabaseServiceKey && supabaseServiceKey !== 'your_supabase_service_role_key') {
    try {
        supabase = createClient(supabaseUrl, supabaseServiceKey, {
            auth: {
                persistSession: false,
                autoRefreshToken: false
            }
        });
        console.log("Supabase Client (Admin) 初始化成功！");
    } catch (err) {
        console.error("無法初始化 Supabase Client:", err);
    }
} else {
    console.log("⚠️ 尚未配置 Supabase 相關金鑰，將以無帳號訪客模式運行。");
}

// 取得積分排行榜前 10 名
async function getLeaderboard() {
    if (!supabase) return [];
    try {
        const { data, error } = await supabase
            .from('profiles')
            .select('username, mmr, wins, losses, avatar_url')
            .order('mmr', { ascending: false })
            .limit(10);
        
        if (error) {
            console.error("讀取排行榜失敗:", error);
            return [];
        }
        return data;
    } catch (err) {
        console.error("讀取排行榜異常:", err);
        return [];
    }
}

// 我的排名：名次 = Elo 嚴格高於我的玩家數 + 1；同分並列同一名。
// 排行榜只取前 10 名，10 名外算不出名次和總人數，所以這裡另外查。
function computeMyRank(myMmr, aboveCount, totalCount) {
    if (!Number.isFinite(myMmr) || !Number.isFinite(aboveCount) || !Number.isFinite(totalCount)) return null;
    return { rank: aboveCount + 1, total: totalCount, mmr: myMmr };
}

async function getMyRank(userId) {
    if (!supabase || !userId) return null;
    try {
        const { data: profile, error } = await supabase
            .from('profiles')
            .select('mmr')
            .eq('id', userId)
            .maybeSingle();
        if (error || !profile || !Number.isFinite(profile.mmr)) return null;

        const above = await supabase
            .from('profiles')
            .select('id', { count: 'exact', head: true })
            .gt('mmr', profile.mmr);
        if (above.error) {
            console.error("讀取我的排名失敗:", above.error);
            return null;
        }

        const total = await supabase
            .from('profiles')
            .select('id', { count: 'exact', head: true });
        if (total.error) {
            console.error("讀取玩家總數失敗:", total.error);
            return null;
        }

        return computeMyRank(profile.mmr, above.count || 0, total.count || 0);
    } catch (err) {
        console.error("讀取我的排名異常:", err);
        return null;
    }
}

// 只對登入玩家發自己的排名；訪客或查不到時發 null，前端就把那行藏起來
function sendMyRank(socket) {
    if (!socket) return;
    if (!socket.user || socket.user.isGuest) {
        socket.emit('myRankUpdate', null);
        return;
    }
    getMyRank(socket.user.id)
        .then(rank => socket.emit('myRankUpdate', rank))
        .catch(err => {
            console.error("傳送我的排名失敗:", err);
            socket.emit('myRankUpdate', null);
        });
}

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

// 再戰邀請：socket.id -> { opponentId, time }，雙方都點「再戰一場」才開局（提案 3）
let rematchRequests = {};
const REMATCH_REQUEST_TTL_MS = 60000;

// 排隊無人超過此時間，通知前端詢問是否改打電腦 AI（提案 1：冷啟動不再死等）
const QUEUE_AI_TIMEOUT_MS = 18000;

// 清除某個 socket 的排隊轉 AI 計時器（配對成功 / 離開排隊 / 斷線時呼叫）
function clearQueueAiTimer(socketId) {
    const s = io.sockets.sockets.get(socketId);
    if (s && s.queueAiTimer) {
        clearTimeout(s.queueAiTimer);
        s.queueAiTimer = null;
    }
}
let onlineUsers = {}; // 對照 userId -> socket.id

// 廣播目前的排隊狀況給大廳所有人
function broadcastQueueStatus() {
    const topThree = matchmakingQueue.slice(0, 3).map(p => {
        const s = io.sockets.sockets.get(p.id);
        return {
            socketId: p.id,
            username: s?.user?.username || `訪客-${p.id.substring(0, 6)}`,
            mmr: s?.user?.mmr || 900,
            isGuest: s?.user?.isGuest !== false
        };
    });
    io.emit('queueStatusUpdate', topThree);
}

// 取得活躍房間列表：只列真人對局，AI 局不列；只含公開資訊
function getActiveGamesList() {
    return Object.keys(rooms)
        .filter(roomId => rooms[roomId].p2 && rooms[roomId].p2 !== 'ai_robot') // 只顯示對局已開始的真人房間
        .map(roomId => {
            const room = rooms[roomId];
            return {
                roomId,
                p1: room.p1Name || room.p1.substring(0, 6),
                p2: room.p2Name || room.p2.substring(0, 6),
                roundsCount: room.roundsCount || 0,
                spectatorCount: room.spectators ? room.spectators.length : 0,
                type: roomId.startsWith('match_') ? 'matchmaking' : 'private',
                elapsedSeconds: room.startedAt ? Math.max(0, Math.floor((Date.now() - room.startedAt) / 1000)) : 0
            };
        });
}

// 廣播活躍房間給大廳所有人
function broadcastActiveGames() {
    io.emit('activeGamesUpdate', getActiveGamesList());
}

// 廣播在線人數給大廳所有人
function broadcastOnlineCount() {
    io.emit('onlineCountUpdate', io.engine.clientsCount);
}

// 廣播好友自己現在是在線/離線狀態
async function notifyFriendsStatus(userId, isOnline) {
    if (!supabase) return;
    try {
        // 查詢所有已確認的好友
        const { data, error } = await supabase
            .from('friends')
            .select('user_id, friend_id')
            .eq('status', 'accepted')
            .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
        
        if (error || !data) return;
        
        data.forEach(rel => {
            const friendId = rel.user_id === userId ? rel.friend_id : rel.user_id;
            const friendSocketId = onlineUsers[friendId];
            if (friendSocketId) {
                io.to(friendSocketId).emit('friendStatusUpdate', {
                    userId: userId,
                    isOnline: isOnline
                });
            }
        });
    } catch (err) {
        console.error("廣播好友狀態失敗:", err);
    }
}

// 儲存對局歷史
function saveGameHistory(roomId, room, winnerKey, endReason) {
    const historyEntry = {
        gameId: roomId,
        mode: roomId.startsWith('match_') ? 'matchmaking' : 'private',
        date: new Date().toISOString(),
        p1: room.p1Name || room.p1.substring(0, 6),
        p2: room.p2Name || (room.p2 ? room.p2.substring(0, 6) : '未知'),
        winner: winnerKey,
        endReason: endReason,
        roundsCount: room.roundsCount || 0,
        apSpent: room.apSpent ? { p1: room.apSpent.p1 || 0, p2: room.apSpent.p2 || 0 } : { p1: 0, p2: 0 },
        logs: room.battleLogs || []
    };
    if (Array.isArray(room.apSpentByRound) && room.apSpentByRound.length > 0) {
        historyEntry.apSpentByRound = room.apSpentByRound
            .filter(e => e && Number.isFinite(e.round) && Number.isFinite(e.p1) && Number.isFinite(e.p2))
            .map(e => ({ round: e.round, p1: e.p1, p2: e.p2 }));
    }
    if (Number.isFinite(room.durationSeconds)) {
        historyEntry.durationSeconds = room.durationSeconds;
    }
    // 雙方陣容：結算時雙方兵種都完整合法才存，缺資料就不存
    const lineups = getRoomLineups(room.gameState);
    if (lineups) {
        historyEntry.lineups = lineups;
    }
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
    if (action === 'PASS') return true;
    if (typeof action === 'string') {
        if ([
            'MOVE_UP', 'MOVE_DOWN', 'MOVE_LEFT', 'MOVE_RIGHT',
            'MOVE_UP_LEFT', 'MOVE_UP_RIGHT', 'MOVE_DOWN_LEFT', 'MOVE_DOWN_RIGHT'
        ].includes(action)) {
            return true;
        }
        if ([
            'CHARGE_piece1', 'CHARGE_piece2', 'DISRUPT_piece1', 'DISRUPT_piece2',
            'STEALTH_piece1', 'STEALTH_piece2',
            'CHARGE_SHIELD_piece1', 'CHARGE_SHIELD_piece2',
            'CHARGE' // 相容舊版
        ].includes(action)) {
            return true;
        }
        return false;
    }
    if (typeof action === 'object') {
        if (action.type !== 'INNER' || !action.payload) return false;
        const { piece, targetOffset } = action.payload;
        if (piece !== 'piece1' && piece !== 'piece2' && piece !== 'assault' && piece !== 'defense') return false;
        if (!targetOffset || typeof targetOffset.x !== 'number' || typeof targetOffset.y !== 'number') return false;
        const dx = Math.round(targetOffset.x);
        const dy = Math.round(targetOffset.y);
        // 刺客變陣範圍可達 5x5 (距離 2)，其餘 3x3 (距離 1)
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) return false;
        if (dx === 0 && dy === 0) return false;
        return true;
    }
    return false;
}

// ---- 全新兵種伺服端輔助函式 ----

function getBastionExtraOffset(dx, dy, playerNum) {
    const dir = playerNum === 1 ? -1 : 1;
    if (dx === -1 && dy === 0) return { x: -1, y: dir };
    if (dx === 1 && dy === 0) return { x: 1, y: dir };
    if (dx === 0 && dy === dir) return { x: -1, y: dir };
    if (dx === -1 && dy === dir) return { x: 0, y: dir };
    if (dx === 1 && dy === dir) return { x: 0, y: dir };
    if (dx === 0 && dy === -dir) return { x: -1, y: -dir };
    if (dx === -1 && dy === -dir) return { x: -1, y: 0 };
    if (dx === 1 && dy === -dir) return { x: 1, y: 0 };
    return { x: dx, y: dy };
}

function createPieceObject(type, startX, startY, playerNum) {
    const p = { type, x: startX, y: startY };
    if (type === 'bastion') {
        const extraOffset = getBastionExtraOffset(startX - 4, startY - (playerNum === 1 ? 8 : 0), playerNum);
        p.extraX = 4 + extraOffset.x;
        p.extraY = (playerNum === 1 ? 8 : 0) + extraOffset.y;
    } else if (type === 'defense') {
        p.shieldCharges = 1;
    }
    return p;
}

function createInitialState(p1Pieces, p2Pieces) {
    const p1List = (p1Pieces && p1Pieces.length === 2) ? p1Pieces : ['assault', 'defense'];
    const p2List = (p2Pieces && p2Pieces.length === 2) ? p2Pieces : ['assault', 'defense'];
    
    return {
        p1: {
            king: { type: 'king', x: 4, y: 8 },
            piece1: createPieceObject(p1List[0], 3, 8, 1),
            piece2: createPieceObject(p1List[1], 5, 8, 1),
            ap: 4,
            stealthTurns: 0,
            decoyState: null
        },
        p2: {
            king: { type: 'king', x: 4, y: 0 },
            piece1: createPieceObject(p2List[0], 3, 0, 2),
            piece2: createPieceObject(p2List[1], 5, 0, 2),
            ap: 4,
            stealthTurns: 0,
            decoyState: null
        }
    };
}

function validatePieces(pieces) {
    const pool = ['assault', 'defense', 'assassin', 'bastion', 'disrupter', 'specter'];
    if (!Array.isArray(pieces) || pieces.length !== 2) {
        return ['assault', 'defense'];
    }
    const p1 = pieces[0];
    const p2 = pieces[1];
    if (!pool.includes(p1) || !pool.includes(p2) || p1 === p2) {
        return ['assault', 'defense'];
    }
    return pieces;
}

function getActionCost(action, playerState) {
    if (!action || action === 'PASS') return 0;
    if (typeof action === 'string') {
        if (action.startsWith('MOVE_')) return 2;
        if (action.startsWith('CHARGE_SHIELD_')) return 2;
        if (action.startsWith('CHARGE_') || action === 'CHARGE') return 3;
        if (action.startsWith('DISRUPT_')) return 2;
        if (action.startsWith('STEALTH_')) return 3;
        return 0;
    }
    if (typeof action === 'object' && action.type === 'INNER') {
        const { piece } = action.payload;
        let pieceKey = piece;
        if (piece === 'assault') pieceKey = 'piece1';
        if (piece === 'defense') pieceKey = 'piece2';
        const p = playerState[pieceKey];
        if (p) {
            if (p.type === 'assassin' || p.type === 'bastion') return 2;
            return 1;
        }
    }
    return 0;
}

function getRandomAIPieces() {
    const pool = ['assault', 'defense', 'assassin', 'bastion', 'disrupter', 'specter'];
    const first = pool[Math.floor(Math.random() * pool.length)];
    const remaining = pool.filter(p => p !== first);
    const second = remaining[Math.floor(Math.random() * remaining.length)];
    return [first, second];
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

// 回合超時處理
function handleRoomTimeout(roomId) {
    const room = rooms[roomId];
    if (!room) return;
    // 斷線寬限中不判超時：計時已暫停，等玩家回來或寬限逾時結算
    if (room.grace) return;

    // 安全網：回合計時器若在商店階段觸發，改走商店逾時（跳過購買），不判超時輸贏
    if (room.gameState && room.gameState.isShopPhase) {
        handleShopTimeout(roomId);
        return;
    }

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

// 商店階段計時：30 秒，時間到還沒選的一方視為 PASS
const SHOP_TIMEOUT_MS = 30000;

function clearShopTimer(room) {
    if (room && room.shopTimerId) {
        clearTimeout(room.shopTimerId);
        room.shopTimerId = null;
    }
}

function startShopTimer(roomId, ms = SHOP_TIMEOUT_MS) {
    const room = rooms[roomId];
    if (!room || room.grace) return;
    clearShopTimer(room);
    const endTime = Date.now() + ms;
    room.shopEndTime = endTime;
    io.to(roomId).emit('shopTimerSync', {
        endTime: endTime,
        duration: ms
    });
    room.shopTimerId = setTimeout(() => {
        handleShopTimeout(roomId);
    }, ms);
}

// 斷線寬限：玩家斷線先不等結算，給 30 秒等他回來
const DISCONNECT_GRACE_MS = 30000;

// 驗證前端帶來的訪客識別：只接受英數字、底線、連字號，4 到 64 字元
function normalizeGuestId(value) {
    if (typeof value !== 'string') return null;
    const id = value.trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) return null;
    return id;
}

function clearDisconnectGrace(room) {
    if (room && room.grace) {
        if (room.grace.timerId) clearTimeout(room.grace.timerId);
        room.grace = null;
    }
}

// 開始寬限：暫停回合與商店計時，30 秒後呼叫 onExpire
function startDisconnectGrace(room, role, userId, onExpire) {
    if (room.timerId) {
        clearTimeout(room.timerId);
        room.timerId = null;
    }
    if (room.shopTimerId) {
        clearTimeout(room.shopTimerId);
        room.shopTimerId = null;
        room.shopRemainingMs = Math.max(0, (room.shopEndTime || 0) - Date.now());
    }
    room.grace = {
        timerId: setTimeout(() => { onExpire(); }, DISCONNECT_GRACE_MS),
        endsAt: Date.now() + DISCONNECT_GRACE_MS,
        firstRole: role,
        userIds: { [role]: userId }
    };
}

// 依使用者識別找出可重連的位置（寬限中且該位置已斷線）
function pickRejoinRole(grace, userId) {
    if (!grace || !grace.userIds || !userId) return null;
    if (grace.userIds.p1 === userId) return 'p1';
    if (grace.userIds.p2 === userId) return 'p2';
    return null;
}

// 寬限逾時：按原本的斷線規則結算
function settleDisconnect(roomId, role) {
    const room = rooms[roomId];
    if (!room) return;
    clearDisconnectGrace(room);
    const loserRole = role === 'p1' ? '藍方' : '紅方';
    const winnerRole = role === 'p1' ? '紅方獲勝！' : '藍方獲勝！';
    const winnerKey = role === 'p1' ? 'p2' : 'p1';
    const endReason = `${loserRole}斷線`;
    room.roundsCount = (room.roundsCount || 0) + 1;
    const logMsg = `${loserRole}與伺服器斷開連線。\n🏁 ${winnerRole}`;
    room.battleLogs.push(`第 ${room.roundsCount} 回合：\n${logMsg}`);
    endGame(roomId, logMsg, endReason, winnerKey);
}

// 玩家在寬限內回來：把位置換成新的 socket，繼續同一局
function rejoinRoom(io, room, roomId, role, socket, timers) {
    clearDisconnectGrace(room);
    room[role] = socket.id;
    socket.join(roomId);
    if (room.gameState && room.gameState.isShopPhase) {
        const remaining = room.shopRemainingMs || 0;
        room.shopRemainingMs = 0;
        if (remaining > 0) timers.startShopTimer(roomId, remaining);
        else timers.handleShopTimeout(roomId);
    } else {
        timers.startRoomTimer(roomId);
    }
    const oppRole = role === 'p1' ? 'p2' : 'p1';
    const oppId = room[oppRole];
    let opponent = {
        username: oppRole === 'p1' ? (room.p1Name || '藍方') : (room.p2Name || '紅方'),
        avatarUrl: '',
        mmr: 900
    };
    if (oppId === 'ai_robot') {
        opponent = { username: '電腦 AI (單人練習)', avatarUrl: '', mmr: 1200 };
    } else if (oppId) {
        const oppSocket = io.sockets.sockets.get(oppId);
        if (oppSocket && oppSocket.user) {
            opponent = {
                username: oppSocket.user.username,
                avatarUrl: oppSocket.user.avatarUrl || '',
                mmr: oppSocket.user.mmr || 900
            };
        }
    }
    socket.emit('gameStart', { roomId, role, state: room.gameState, opponent });
    if (oppId && oppId !== 'ai_robot') {
        const oppSocket = io.sockets.sockets.get(oppId);
        if (oppSocket) oppSocket.emit('opponentReconnected', { role });
    }
}

// 連線進來時，檢查是不是寬限中斷線的玩家，是的話回到同一局
function tryRejoinGame(socket) {
    if (!socket.user || !socket.user.id) return;
    for (const roomId in rooms) {
        const room = rooms[roomId];
        if (!room.grace) continue;
        const role = pickRejoinRole(room.grace, socket.user.id);
        if (!role) continue;
        if (io.sockets.sockets.get(room[role])) continue;
        rejoinRoom(io, room, roomId, role, socket, { startRoomTimer, startShopTimer, handleShopTimeout });
        break;
    }
}

function handleShopTimeout(roomId) {
    const room = rooms[roomId];
    if (!room) return;
    room.shopTimerId = null;
    if (!room.gameState || !room.gameState.isShopPhase) return;
    if (!room.shopChoices.p1) room.shopChoices.p1 = { buyType: 'PASS' };
    if (!room.shopChoices.p2) room.shopChoices.p2 = { buyType: 'PASS' };
    resolveShopPhase(roomId);
}

// 啟動計時器
function startRoomTimer(roomId) {
    const room = rooms[roomId];
    if (!room || room.grace) return;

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
async function endGame(roomId, logMsg, endReason, winnerKey) {
    const room = rooms[roomId];
    if (!room) return;

    if (room.timerId) {
        clearTimeout(room.timerId);
        room.timerId = null;
    }
    clearShopTimer(room);
    clearDisconnectGrace(room);

    // 只有隨機匹配（matchmaking）模式會結算 MMR 積分與勝敗
    const isMatchmaking = roomId.startsWith('match_');
    let p1MmrChange = 0;
    let p2MmrChange = 0;

    if (isMatchmaking && room.p2) {
        const s1 = io.sockets.sockets.get(room.p1);
        const s2 = io.sockets.sockets.get(room.p2);

        if (s1 && s2 && s1.user.id !== s2.user.id) { // 防止與自己連線洗分
            let p1Wins = 0, p1Losses = 0;
            let p2Wins = 0, p2Losses = 0;

            const r1 = s1.user.mmr || 900;
            const r2 = s2.user.mmr || 900;

            const expected1 = 1 / (1 + Math.pow(10, (r2 - r1) / 400));
            const expected2 = 1 / (1 + Math.pow(10, (r1 - r2) / 400));

            if (winnerKey === 'p1') {
                p1Wins = 1; p2Losses = 1;
                p1MmrChange = Math.max(2, Math.round(32 * (1 - expected1)));
                p2MmrChange = Math.min(-2, Math.round(32 * (0 - expected2)));
            } else if (winnerKey === 'p2') {
                p2Wins = 1; p1Losses = 1;
                p1MmrChange = Math.min(-2, Math.round(32 * (0 - expected1)));
                p2MmrChange = Math.max(2, Math.round(32 * (1 - expected2)));
            } else {
                p1MmrChange = Math.round(32 * (0.5 - expected1));
                p2MmrChange = Math.round(32 * (0.5 - expected2));
            }

            // 更新 s1 (藍方) 資料庫
            if (!s1.user.isGuest && supabase) {
                const newMmr = Math.max(0, s1.user.mmr + p1MmrChange);
                const { data, error } = await supabase
                    .from('profiles')
                    .update({
                        wins: s1.user.wins + p1Wins,
                        losses: s1.user.losses + p1Losses,
                        mmr: newMmr
                    })
                    .eq('id', s1.user.id)
                    .select()
                    .single();
                
                if (!error && data) {
                    s1.user.wins = data.wins;
                    s1.user.losses = data.losses;
                    s1.user.mmr = data.mmr;
                    s1.emit('profileUpdate', s1.user);
                } else {
                    console.error("更新藍方戰績失敗:", error);
                }
            }

            // 更新 s2 (紅方) 資料庫
            if (!s2.user.isGuest && supabase) {
                const newMmr = Math.max(0, s2.user.mmr + p2MmrChange);
                const { data, error } = await supabase
                    .from('profiles')
                    .update({
                        wins: s2.user.wins + p2Wins,
                        losses: s2.user.losses + p2Losses,
                        mmr: newMmr
                    })
                    .eq('id', s2.user.id)
                    .select()
                    .single();

                if (!error && data) {
                    s2.user.wins = data.wins;
                    s2.user.losses = data.losses;
                    s2.user.mmr = data.mmr;
                    s2.emit('profileUpdate', s2.user);
                } else {
                    console.error("更新紅方戰績失敗:", error);
                }
            }
            // 廣播最新積分排行榜
            getLeaderboard().then(leaderboard => {
                io.emit('leaderboardUpdate', leaderboard);
            });
            // 對局結束 Elo 可能變了，兩邊各自重算自己的排名
            sendMyRank(s1);
            sendMyRank(s2);
        }
    }

    // 客觀戰報：只含可算出的事實（回合數、雙方累計消耗 AP、每回合明細），不做勝負歸因
    const battleReport = {
        rounds: room.roundsCount || 0,
        apSpent: {
            p1: room.apSpent ? room.apSpent.p1 || 0 : 0,
            p2: room.apSpent ? room.apSpent.p2 || 0 : 0
        }
    };
    // 每回合明細：有實際扣過 AP 的回合才帶，超時或投降結束的對局可能沒有
    if (Array.isArray(room.apSpentByRound)) {
        const validRounds = room.apSpentByRound
            .filter(e => e && Number.isFinite(e.round) && Number.isFinite(e.p1) && Number.isFinite(e.p2))
            .map(e => ({ round: e.round, p1: e.p1, p2: e.p2 }));
        if (validRounds.length > 0) battleReport.apSpentByRound = validRounds;
    }
    // 對局用時：結束時間減開局時間；沒有 startedAt 的房間不帶用時
    const durationSeconds = computeGameDurationSeconds(room.startedAt, Date.now());
    if (durationSeconds !== null) {
        battleReport.durationSeconds = durationSeconds;
        room.durationSeconds = durationSeconds;
    }
    // 結算陣容：雙方兵種都完整合法才帶，缺資料時戰報不顯示陣容
    const lineups = getRoomLineups(room.gameState);
    if (lineups) battleReport.lineups = lineups;
    const result = {
        gameState: room.gameState,
        log: logMsg,
        gameOver: true,
        winnerKey: winnerKey,
        endReason: endReason,
        p1MmrChange,
        p2MmrChange,
        battleReport
    };
    io.to(roomId).emit('roundResolved', result);

    saveGameHistory(roomId, room, winnerKey, endReason);
    delete rooms[roomId];
    broadcastActiveGames();
}

// Socket.IO 身份驗證 Middleware
io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;

    // 訪客識別：前端存在 localStorage 的 guestId，重連後仍認得同一名訪客；
    // 沒帶或不合法時退回用 socket.id（舊客戶端行為不變）
    const authGuestId = normalizeGuestId(socket.handshake.auth?.guestId);

    // 預設訪客身分
    socket.user = {
        id: authGuestId ? `guest:${authGuestId}` : socket.id,
        username: authGuestId ? `訪客-${authGuestId.substring(0, 6)}` : `訪客-${socket.id.substring(0, 6)}`,
        avatarUrl: '',
        wins: 0,
        losses: 0,
        mmr: 900,
        isGuest: true
    };

    if (supabase && token) {
        try {
            // 用 token 向 Supabase 取得使用者資訊
            const { data: { user }, error } = await supabase.auth.getUser(token);
            if (!error && user) {
                // 向 profiles 資料表查詢戰績與個人資訊
                const { data: profile, error: dbError } = await supabase
                    .from('profiles')
                    .select('*')
                    .eq('id', user.id)
                    .single();

                if (!dbError && profile) {
                    socket.user = {
                        id: user.id,
                        username: profile.username || user.user_metadata?.full_name || user.user_metadata?.name || '會員玩家',
                        avatarUrl: profile.avatar_url || user.user_metadata?.avatar_url || '',
                        wins: profile.wins,
                        losses: profile.losses,
                        mmr: profile.mmr,
                        isGuest: false
                    };
                    console.log(`會員玩家連線已驗證: ${socket.user.username} (MMR: ${socket.user.mmr})`);
                } else {
                    console.log(`已登入但找不到 Profile 記錄，嘗試以 Auth 資料建立`);
                    // 若 Supabase 端沒有 Trigger 自動建立 profile，就在這裡補建一筆，
                    // 否則之後的戰績 / Elo 更新會因找不到該列而失敗，排行榜也抓不到他。
                    // 欄位皆為程式內其他地方實際使用的 profiles 欄位（id / username /
                    // avatar_url / wins / losses / mmr），沒有憑空新增的欄位。
                    const newProfile = {
                        id: user.id,
                        username: user.user_metadata?.full_name || user.user_metadata?.name || '會員玩家',
                        avatar_url: user.user_metadata?.avatar_url || '',
                        wins: 0,
                        losses: 0,
                        mmr: 900
                    };
                    const { error: insertError } = await supabase
                        .from('profiles')
                        .insert(newProfile);
                    if (insertError) {
                        // 可能是 Trigger 已同時建立（重複主鍵）或其他原因，降級回 Auth 資訊；
                        // 詳細原因請到 Supabase 後台的 profiles 表 / Logs 確認。
                        console.error("建立 Profile 記錄失敗（可能已有 Trigger 建立，請在 Supabase 確認）:", insertError);
                    } else {
                        console.log(`已為 ${newProfile.username} 建立 Profile 記錄`);
                    }
                    // 再查一次：若 Trigger 或剛才的 insert 已建立，就以資料庫的記錄為準
                    const { data: createdProfile } = await supabase
                        .from('profiles')
                        .select('*')
                        .eq('id', user.id)
                        .single();
                    socket.user = {
                        id: user.id,
                        username: createdProfile?.username || newProfile.username,
                        avatarUrl: createdProfile?.avatar_url || newProfile.avatar_url,
                        wins: createdProfile?.wins ?? 0,
                        losses: createdProfile?.losses ?? 0,
                        mmr: createdProfile?.mmr ?? 900,
                        isGuest: false
                    };
                }
            } else {
                console.log("Token 驗證失敗或已過期，以訪客身分建立連線");
            }
        } catch (err) {
            console.error("驗證 JWT 過程中發生錯誤:", err);
        }
    }
    next();
});

io.on('connection', (socket) => {
    console.log(`玩家連線: ${socket.id}`);
    broadcastQueueStatus();
    broadcastOnlineCount();
    
    if (socket.user && !socket.user.isGuest) {
        onlineUsers[socket.user.id] = socket.id;
        notifyFriendsStatus(socket.user.id, true);
    }

    // 斷線寬限內回來：回到同一局繼續打
    tryRejoinGame(socket);

    socket.emit('activeGamesUpdate', getActiveGamesList());
    socket.emit('historyUpdate', gameHistory);
    
    // 傳送積分排行榜
    getLeaderboard().then(leaderboard => {
        socket.emit('leaderboardUpdate', leaderboard);
    });
    sendMyRank(socket);

    socket.on('requestLeaderboard', async () => {
        const leaderboard = await getLeaderboard();
        socket.emit('leaderboardUpdate', leaderboard);
        sendMyRank(socket);
    });

    // ---- 00. 好友系統事件 ----
    socket.on('friendRequestSend', async ({ targetUsername }) => {
        if (!socket.user || socket.user.isGuest) {
            socket.emit('friendError', '請先登入後再進行此操作！');
            return;
        }
        if (!supabase) return;
        
        try {
            const { data: targetProfile, error: targetError } = await supabase
                .from('profiles')
                .select('id, username')
                .eq('username', targetUsername)
                .maybeSingle();
            
            if (targetError || !targetProfile) {
                socket.emit('friendError', `找不到名為 "${targetUsername}" 的玩家！`);
                return;
            }
            
            if (targetProfile.id === socket.user.id) {
                socket.emit('friendError', '不能加自己為好友！');
                return;
            }
            
            const { data: existing, error: existError } = await supabase
                .from('friends')
                .select('*')
                .or(`and(user_id.eq.${socket.user.id},friend_id.eq.${targetProfile.id}),and(user_id.eq.${targetProfile.id},friend_id.eq.${socket.user.id})`)
                .maybeSingle();
            
            if (existing) {
                if (existing.status === 'accepted') {
                    socket.emit('friendError', '你們已經是好友了！');
                } else {
                    socket.emit('friendError', '已有待處理的好友申請！');
                }
                return;
            }
            
            const { error: insertError } = await supabase
                .from('friends')
                .insert({
                    user_id: socket.user.id,
                    friend_id: targetProfile.id,
                    status: 'pending'
                });
            
            if (insertError) {
                socket.emit('friendError', '發送好友邀請失敗，請重試！');
                return;
            }
            
            socket.emit('friendSuccess', `已向 "${targetUsername}" 發送好友邀請！`);
            
            const targetSocketId = onlineUsers[targetProfile.id];
            if (targetSocketId) {
                io.to(targetSocketId).emit('friendRequestReceived', {
                    senderId: socket.user.id,
                    senderName: socket.user.username
                });
            }
        } catch (err) {
            console.error("發送好友申請異常:", err);
            socket.emit('friendError', '伺服器內部錯誤！');
        }
    });

    socket.on('friendRequestList', async () => {
        if (!socket.user || socket.user.isGuest) return;
        if (!supabase) return;
        
        try {
            const { data: requestsData, error } = await supabase
                .from('friends')
                .select('id, user_id')
                .eq('friend_id', socket.user.id)
                .eq('status', 'pending');
            
            if (error || !requestsData) {
                socket.emit('friendRequestListUpdate', []);
                return;
            }
            
            if (requestsData.length === 0) {
                socket.emit('friendRequestListUpdate', []);
                return;
            }
            
            const senderIds = requestsData.map(r => r.user_id);
            const { data: profiles, error: profileError } = await supabase
                .from('profiles')
                .select('id, username')
                .in('id', senderIds);
            
            const nameMap = {};
            if (profiles) {
                profiles.forEach(p => {
                    nameMap[p.id] = p.username;
                });
            }
            
            const requests = requestsData.map(r => ({
                requestId: r.id,
                senderId: r.user_id,
                senderName: nameMap[r.user_id] || '未知玩家'
            }));
            
            socket.emit('friendRequestListUpdate', requests);
        } catch (err) {
            console.error("獲取好友請求列表異常:", err);
        }
    });

    socket.on('friendRequestRespond', async ({ requestId, accept }) => {
        if (!socket.user || socket.user.isGuest) return;
        if (!supabase) return;
        
        try {
            const { data: req, error: findError } = await supabase
                .from('friends')
                .select('*')
                .eq('id', requestId)
                .eq('friend_id', socket.user.id)
                .maybeSingle();
            
            if (findError || !req) {
                socket.emit('friendError', '找不到該好友邀請！');
                return;
            }
            
            if (accept) {
                const { error: updateError } = await supabase
                    .from('friends')
                    .update({ status: 'accepted' })
                    .eq('id', requestId);
                
                if (updateError) {
                    socket.emit('friendError', '接受好友邀請失敗，請重試！');
                    return;
                }
                
                socket.emit('friendSuccess', '已成功加為好友！');
                
                const senderSocketId = onlineUsers[req.user_id];
                if (senderSocketId) {
                    io.to(senderSocketId).emit('friendRequestAccepted', {
                        friendId: socket.user.id,
                        friendName: socket.user.username
                    });
                }
            } else {
                await supabase
                    .from('friends')
                    .delete()
                    .eq('id', requestId);
                
                socket.emit('friendSuccess', '已拒絕好友申請。');
            }
            
            socket.emit('friendRequestListRefresh');
            socket.emit('friendListRefresh');
            
            const senderSocketId = onlineUsers[req.user_id];
            if (senderSocketId) {
                io.to(senderSocketId).emit('friendListRefresh');
            }
        } catch (err) {
            console.error("處理好友請求異常:", err);
        }
    });

    socket.on('friendListFetch', async () => {
        if (!socket.user || socket.user.isGuest) return;
        if (!supabase) return;
        
        try {
            const { data: friendships, error } = await supabase
                .from('friends')
                .select('user_id, friend_id')
                .eq('status', 'accepted')
                .or(`user_id.eq.${socket.user.id},friend_id.eq.${socket.user.id}`);
            
            if (error || !friendships) {
                socket.emit('friendListUpdate', []);
                return;
            }
            
            if (friendships.length === 0) {
                socket.emit('friendListUpdate', []);
                return;
            }
            
            const friendIds = friendships.map(f => f.user_id === socket.user.id ? f.friend_id : f.user_id);
            const { data: profiles, error: profileError } = await supabase
                .from('profiles')
                .select('id, username, mmr, wins, losses, avatar_url')
                .in('id', friendIds);
            
            const friends = [];
            if (profiles) {
                profiles.forEach(p => {
                    const isOnline = !!onlineUsers[p.id];
                    let currentStatus = 'offline';
                    if (isOnline) {
                        currentStatus = 'online';
                        const fSocketId = onlineUsers[p.id];
                        const isInQueue = matchmakingQueue.some(q => q.id === fSocketId);
                        if (isInQueue) {
                            currentStatus = 'queueing';
                        } else {
                            for (const roomId in rooms) {
                                if (rooms[roomId].p1 === fSocketId || rooms[roomId].p2 === fSocketId) {
                                    currentStatus = 'in-game';
                                    break;
                                }
                            }
                        }
                    }
                    friends.push({
                        id: p.id,
                        username: p.username,
                        elo: p.mmr,
                        wins: p.wins,
                        losses: p.losses,
                        avatarUrl: p.avatar_url,
                        status: currentStatus
                    });
                });
            }
            
            socket.emit('friendListUpdate', friends);
        } catch (err) {
            console.error("獲取好友名單異常:", err);
        }
    });

    socket.on('friendDelete', async ({ friendId }) => {
        if (!socket.user || socket.user.isGuest) return;
        if (!supabase) return;
        
        try {
            await supabase
                .from('friends')
                .delete()
                .or(`and(user_id.eq.${socket.user.id},friend_id.eq.${friendId}),and(user_id.eq.${friendId},friend_id.eq.${socket.user.id})`);
            
            socket.emit('friendSuccess', '已刪除好友。');
            socket.emit('friendListFetch');
            
            const friendSocketId = onlineUsers[friendId];
            if (friendSocketId) {
                io.to(friendSocketId).emit('friendListRefresh');
            }
        } catch (err) {
            console.error("刪除好友異常:", err);
        }
    });

    socket.on('friendGameInviteSend', ({ friendId, pieces }) => {
        if (!socket.user || socket.user.isGuest) return;
        
        const friendSocketId = onlineUsers[friendId];
        if (!friendSocketId) {
            socket.emit('friendError', '好友目前已離線！');
            return;
        }
        
        for (const rId in rooms) {
            if (rooms[rId].p1 === socket.id || rooms[rId].p2 === socket.id) {
                socket.emit('friendError', '您已在對局中，請先完成對局！');
                return;
            }
        }
        
        for (const rId in rooms) {
            if (rooms[rId].p1 === friendSocketId || rooms[rId].p2 === friendSocketId) {
                socket.emit('friendError', '該好友正在進行對局，目前無法接受邀請！');
                return;
            }
        }
        
        // 保存發送者的選用兵種
        socket.selectedPieces = pieces;
        
        io.to(friendSocketId).emit('friendGameInviteReceived', {
            senderId: socket.user.id,
            senderName: socket.user.username,
            senderSocketId: socket.id
        });
        
        socket.emit('friendSuccess', '對局邀請已發送，等待好友回應...');
    });

    socket.on('friendGameInviteRespond', ({ senderSocketId, accept, pieces }) => {
        const senderSocket = io.sockets.sockets.get(senderSocketId);
        if (!senderSocket) {
            socket.emit('friendError', '發起邀請的玩家已中斷連線！');
            return;
        }
        
        if (accept) {
            for (const rId in rooms) {
                if (rooms[rId].p1 === socket.id || rooms[rId].p2 === socket.id ||
                    rooms[rId].p1 === senderSocketId || rooms[rId].p2 === senderSocketId) {
                    socket.emit('friendError', '對局已存在或雙方已有成員在遊戲中！');
                    senderSocket.emit('friendError', '對方接受了邀請，但因有成員進入了其他對局而無法開始！');
                    return;
                }
            }
            
            // 保存接受者的選用兵種
            socket.selectedPieces = pieces;
            
            const roomIdPrivate = `private_${Date.now()}`;
            senderSocket.join(roomIdPrivate);
            socket.join(roomIdPrivate);
            
            rooms[roomIdPrivate] = {
                p1: senderSocketId,
                p2: socket.id,
                p1Name: senderSocket.user?.username || `訪客-${senderSocketId.substring(0, 6)}`,
                p2Name: socket.user?.username || `訪客-${socket.id.substring(0, 6)}`,
                choices: { p1: null, p2: null },
                shopChoices: { p1: null, p2: null },
                gameState: createInitialState(['assault', 'defense'], ['assault', 'defense']),
                spectators: [],
                roundsCount: 0,
                battleLogs: [],
                timerId: null,
                endTime: null,
                startedAt: Date.now()
            };
            
            const p1Pieces = validatePieces(senderSocket.selectedPieces);
            const p2Pieces = validatePieces(socket.selectedPieces);
            rooms[roomIdPrivate].gameState = createInitialState(p1Pieces, p2Pieces);
            
            io.to(senderSocketId).emit('gameStart', {
                roomId: roomIdPrivate,
                role: 'p1',
                state: rooms[roomIdPrivate].gameState,
                opponent: {
                    username: socket.user?.username || `訪客-${socket.id.substring(0, 6)}`,
                    avatarUrl: socket.user?.avatarUrl || '',
                    mmr: socket.user?.mmr || 900
                }
            });
            io.to(socket.id).emit('gameStart', {
                roomId: roomIdPrivate,
                role: 'p2',
                state: rooms[roomIdPrivate].gameState,
                opponent: {
                    username: senderSocket.user?.username || `訪客-${senderSocketId.substring(0, 6)}`,
                    avatarUrl: senderSocket.user?.avatarUrl || '',
                    mmr: senderSocket.user?.mmr || 900
                }
            });
            
            broadcastActiveGames();
            startRoomTimer(roomIdPrivate);
        } else {
            senderSocket.emit('friendInviteDeclined', {
                friendName: socket.user?.username || '好友'
            });
        }
    });

    // ---- 0. 電腦 AI 對戰 ----
    socket.on('joinAIRoom', (payload) => {
        // 檢查是否已在其他房間遊戲中
        for (const rId in rooms) {
            if (rooms[rId].p1 === socket.id || rooms[rId].p2 === socket.id) {
                socket.emit('errorMsg', '您已在對局中，請先完成對局');
                return;
            }
        }

        const pieces = validatePieces(payload && payload.pieces);
        const aiPieces = getRandomAIPieces();
        // 電腦難度只接受 easy / normal / hard，其餘一律視為 normal，避免前端亂傳數值
        const aiDifficulty = payload && ['easy', 'normal', 'hard'].includes(payload.difficulty) ? payload.difficulty : 'normal';

        const roomId = `ai_${Date.now()}`;
        socket.join(roomId);
        
        rooms[roomId] = {
            p1: socket.id, 
            p2: 'ai_robot', 
            aiDifficulty,
            p1Name: socket.user?.username || `訪客-${socket.id.substring(0, 6)}`,
            p2Name: '電腦 AI (單人練習)',
            choices: { p1: null, p2: null },
            shopChoices: { p1: null, p2: null },
            gameState: createInitialState(pieces, aiPieces),
            spectators: [],
            roundsCount: 0,
            battleLogs: [],
            timerId: null,
            endTime: null,
            startedAt: Date.now()
        };

        socket.emit('gameStart', { 
            roomId, 
            role: 'p1', 
            state: rooms[roomId].gameState,
            opponent: {
                username: '電腦 AI (單人練習)',
                avatarUrl: '',
                mmr: 1200
            }
        });
        
        broadcastActiveGames();
    });

    // ---- 1. 隨機匹配（或點擊看板匹配） ----
    socket.on('joinMatchmaking', (payload) => {
        // 檢查是否已在其他房間遊戲中
        for (const rId in rooms) {
            if (rooms[rId].p1 === socket.id || rooms[rId].p2 === socket.id) {
                socket.emit('errorMsg', '您已在對局中，請先完成對局');
                return;
            }
        }

        let targetId = null;
        let pieces = ['assault', 'defense'];
        if (payload) {
            if (typeof payload === 'string') {
                targetId = payload;
            } else if (typeof payload === 'object') {
                targetId = payload.targetId || null;
                pieces = validatePieces(payload.pieces);
            }
        }
        socket.selectedPieces = pieces;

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
                // 排隊逾時仍無人：通知前端詢問是否改打電腦 AI，不直接踢出排隊
                if (socket.queueAiTimer) clearTimeout(socket.queueAiTimer);
                socket.queueAiTimer = setTimeout(() => {
                    socket.queueAiTimer = null;
                    if (!matchmakingQueue.some(p => p.id === socket.id)) return;
                    socket.emit('queueTimeout', {
                        waitedMs: QUEUE_AI_TIMEOUT_MS,
                        onlineCount: io.engine.clientsCount,
                        queueCount: matchmakingQueue.length
                    });
                }, QUEUE_AI_TIMEOUT_MS);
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
        clearQueueAiTimer(socket.id);
        matchmakingQueue = matchmakingQueue.filter(p => p.id !== socket.id);
        broadcastQueueStatus();
    });

    // ---- 3. 結算再戰一場（雙方都點才開局，沿用原配對與陣容） ----
    socket.on('requestRematch', () => {
        const opponentId = socket.lastMatchOpponent;
        const unavailable = (reason) => socket.emit('rematchUnavailable', { reason });
        if (!opponentId) return unavailable('找不到上一場對手，請重新尋找對手。');
        const opp = io.sockets.sockets.get(opponentId);
        if (!opp || opp.lastMatchOpponent !== socket.id) {
            return unavailable('對方已離線或已返回大廳，請重新尋找對手。');
        }
        // 任一方已進入另一場對局或排隊，就不再配回同一人
        const isBusy = (id) =>
            Object.values(rooms).some(r => r.p1 === id || r.p2 === id) ||
            matchmakingQueue.some(p => p.id === id);
        if (isBusy(opponentId)) return unavailable('對方已進入另一場對局，請重新尋找對手。');
        if (isBusy(socket.id)) return unavailable('你已進入另一場對局，請先完成對局。');

        rematchRequests[socket.id] = { opponentId, time: Date.now() };
        const oppReq = rematchRequests[opponentId];
        if (oppReq && oppReq.opponentId === socket.id && Date.now() - oppReq.time < REMATCH_REQUEST_TTL_MS) {
            // 雙方都想再戰：同陣容直接再排一次（沿用 startGame，仍為匹配局、計 Elo）
            delete rematchRequests[socket.id];
            delete rematchRequests[opponentId];
            startGame(socket.id, opponentId);
        } else {
            // 只先通知對方，對方在結算畫面點「再戰一場」才會開局
            opp.emit('rematchOffer', { username: socket.user?.username || '對方' });
        }
    });

    // 關閉結算畫面 / 返回大廳時，取消自己的再戰邀請與上一場對手紀錄
    socket.on('cancelRematch', () => {
        const opponentId = socket.lastMatchOpponent;
        delete rematchRequests[socket.id];
        socket.lastMatchOpponent = null;
        if (opponentId && rematchRequests[opponentId]?.opponentId === socket.id) {
            delete rematchRequests[opponentId];
            const opp = io.sockets.sockets.get(opponentId);
            if (opp) opp.emit('rematchUnavailable', { reason: '對方已返回大廳，請重新尋找對手。' });
        }
    });

    // ---- 2. 好友房間 ----
    socket.on('createPrivateRoom', (payload) => {
        const pieces = validatePieces(payload && payload.pieces);
        socket.selectedPieces = pieces;

        const roomId = Math.floor(100000 + Math.random() * 900000).toString();
        socket.join(roomId);
        const s1 = io.sockets.sockets.get(socket.id);
        rooms[roomId] = {
            p1: socket.id, 
            p2: null, 
            p1Name: s1?.user?.username || `訪客-${socket.id.substring(0, 6)}`,
            p2Name: null,
            choices: { p1: null, p2: null },
            shopChoices: { p1: null, p2: null },
            gameState: createInitialState(pieces, ['assault', 'defense']),
            spectators: [],
            roundsCount: 0,
            battleLogs: [],
            timerId: null,
            endTime: null
        };
        socket.emit('roomCreated', roomId);
    });

    socket.on('joinPrivateRoom', (payload) => {
        let roomId = null;
        let pieces = ['assault', 'defense'];
        if (payload) {
            if (typeof payload === 'string') {
                roomId = payload;
            } else if (typeof payload === 'object') {
                roomId = payload.roomId;
                pieces = validatePieces(payload.pieces);
            }
        }
        socket.selectedPieces = pieces;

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
            room.startedAt = Date.now();
            const s1 = io.sockets.sockets.get(room.p1);
            const s2 = io.sockets.sockets.get(room.p2);
            room.p2Name = s2?.user?.username || `訪客-${socket.id.substring(0, 6)}`;
            
            // Re-initialize game state dynamically with both players' choices
            room.gameState = createInitialState(validatePieces(s1?.selectedPieces), validatePieces(s2?.selectedPieces));

            socket.join(roomId);
            
            // 廣播遊戲開始 (附帶對手資訊以呈現精美 VS 介面)
            io.to(room.p1).emit('gameStart', { 
                roomId, 
                role: 'p1', 
                state: room.gameState,
                opponent: {
                    username: s2?.user?.username || `訪客-${room.p2.substring(0, 6)}`,
                    avatarUrl: s2?.user?.avatarUrl || '',
                    mmr: s2?.user?.mmr || 900
                }
            });
            io.to(room.p2).emit('gameStart', { 
                roomId, 
                role: 'p2', 
                state: room.gameState,
                opponent: {
                    username: s1?.user?.username || `訪客-${room.p1.substring(0, 6)}`,
                    avatarUrl: s1?.user?.avatarUrl || '',
                    mmr: s1?.user?.mmr || 900
                }
            });
            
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
            p1: room.p1Name || room.p1.substring(0, 6),
            p2: room.p2Name || (room.p2 ? room.p2.substring(0, 6) : '等待中'),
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
    socket.on('submitAction', async ({ roomId, action }) => {
        const room = rooms[roomId];
        if (!room) return;

        if (room.gameState.isShopPhase) {
            socket.emit('errorMsg', '當前處於商店交換階段，請提交商店選擇！');
            return;
        }

        if (!isValidAction(action)) {
            socket.emit('errorMsg', '無效的行動指令！');
            return;
        }

        if (socket.id !== room.p1 && socket.id !== room.p2) {
            socket.emit('errorMsg', '您不是本場對局的玩家！');
            return;
        }

        const role = room.p1 === socket.id ? 'p1' : 'p2';
        const playerState = room.gameState[role];

        // 隱形狀態中無法進行攻擊（衝鋒/干擾）
        if (playerState.stealthTurns && playerState.stealthTurns > 0) {
            let isAttack = false;
            if (typeof action === 'string') {
                if (action.startsWith('CHARGE_') || action.startsWith('DISRUPT_')) {
                    isAttack = true;
                }
            }
            if (isAttack) {
                socket.emit('errorMsg', '隱形狀態下無法發動攻擊（衝鋒/干擾）！只能進行大移動或變陣。');
                return;
            }
        }

        const cost = getActionCost(action, playerState);
        if (playerState.ap < cost) {
            socket.emit('errorMsg', `行動點數 (AP) 不足！需要 ${cost} AP，您當前只有 ${playerState.ap} AP。`);
            return;
        }
        room.choices[role] = action;
        
        // 電腦 AI 對戰特別處理
        if (roomId.startsWith('ai_')) {
            try {
                const aiAction = generateAIAction(room);
                room.choices.p2 = aiAction;
                
                room.roundsCount = (room.roundsCount || 0) + 1;
                const result = resolveGameLogic(room);
                
                const roundLog = `第 ${room.roundsCount} 回合：\n${result.log}`;
                room.battleLogs.push(roundLog);

                if (result.gameOver) {
                    await endGame(roomId, result.log, result.endReason, result.winnerKey);
                } else {
                    if (room.roundsCount % 15 === 0) {
                        room.gameState.isShopPhase = true;
                    }
                    io.to(roomId).emit('roundResolved', {
                        gameState: room.gameState,
                        log: result.log,
                        gameOver: false
                    });
                    room.choices.p1 = null;
                    room.choices.p2 = null;
                    if (room.gameState.isShopPhase) {
                        startShopTimer(roomId);
                    }
                }
            } catch (err) {
                console.error("電腦 AI 對戰回合處理錯誤:", err);
                socket.emit('errorMsg', '電腦對戰結算時發生內部錯誤');
                socket.emit('roundResolved', {
                    gameState: room.gameState,
                    log: "⚠️ 結算時發生內部錯誤，請重試！",
                    gameOver: false
                });
                room.choices.p1 = null;
                room.choices.p2 = null;
            }
            return;
        }
        
        // 通知對手我方已就緒，以及通知觀戰者
        socket.to(roomId).emit('opponentReady', { role });

        if (room.choices.p1 && room.choices.p2) {
            try {
                if (room.timerId) {
                    clearTimeout(room.timerId);
                    room.timerId = null;
                }

                room.roundsCount = (room.roundsCount || 0) + 1;
                const result = resolveGameLogic(room);
                
                const roundLog = `第 ${room.roundsCount} 回合：\n${result.log}`;
                room.battleLogs.push(roundLog);

                if (result.gameOver) {
                    await endGame(roomId, result.log, result.endReason, result.winnerKey);
                } else {
                    if (room.roundsCount % 15 === 0) {
                        room.gameState.isShopPhase = true;
                    }
                    io.to(roomId).emit('roundResolved', {
                        gameState: room.gameState,
                        log: result.log,
                        gameOver: false
                    });
                    room.choices.p1 = null;
                    room.choices.p2 = null;
                    if (room.gameState.isShopPhase) {
                        startShopTimer(roomId);
                    } else {
                        startRoomTimer(roomId);
                    }
                }
            } catch (err) {
                console.error("對戰回合處理錯誤:", err);
                io.to(roomId).emit('errorMsg', '對局結算時發生內部錯誤');
                io.to(roomId).emit('roundResolved', {
                    gameState: room.gameState,
                    log: "⚠️ 結算時發生內部錯誤，請重試！",
                    gameOver: false
                });
                room.choices.p1 = null;
                room.choices.p2 = null;
                startRoomTimer(roomId);
            }
        }
    });

    // ---- 4.5 商店交換處理 ----
    socket.on('submitShopChoice', async ({ roomId, choice }) => {
        const room = rooms[roomId];
        if (!room) return;
        if (!room.gameState.isShopPhase) {
            socket.emit('errorMsg', '當前非商店交換階段！');
            return;
        }
        if (socket.id !== room.p1 && socket.id !== room.p2) {
            socket.emit('errorMsg', '您不是本場對局的玩家！');
            return;
        }
        const role = room.p1 === socket.id ? 'p1' : 'p2';
        
        if (choice.buyType !== 'PASS') {
            const pool = ['assault', 'defense', 'assassin', 'bastion', 'disrupter', 'specter'];
            if (!pool.includes(choice.buyType)) {
                socket.emit('errorMsg', '無效的購買角色類型！');
                return;
            }
            if (choice.targetPiece !== 'piece1' && choice.targetPiece !== 'piece2') {
                socket.emit('errorMsg', '無效的被交換部隊！');
                return;
            }
            const playerState = room.gameState[role];
            const otherPieceKey = choice.targetPiece === 'piece1' ? 'piece2' : 'piece1';
            const otherPiece = playerState[otherPieceKey];
            if (otherPiece && otherPiece.type === choice.buyType) {
                socket.emit('errorMsg', '不可擁有重複的兵種！');
                return;
            }
            const prices = {
                'disrupter': 5,
                'assault': 6,
                'bastion': 7,
                'defense': 7,
                'assassin': 8,
                'specter': 8
            };
            const cost = prices[choice.buyType];
            if (playerState.ap < cost) {
                socket.emit('errorMsg', `AP點數不足以購買該角色！需要 ${cost} AP，您當前只有 ${playerState.ap} AP。`);
                return;
            }
        }

        room.shopChoices[role] = choice;

        if (roomId.startsWith('ai_')) {
            let aiChoice = { buyType: 'PASS' };
            const aiState = room.gameState.p2;
            const prices = { 'disrupter': 5, 'assault': 6, 'bastion': 7, 'defense': 7, 'assassin': 8, 'specter': 8 };
            const pool = ['assault', 'defense', 'assassin', 'bastion', 'disrupter', 'specter'];
            const aiPiece1Type = aiState.piece1 ? aiState.piece1.type : '';
            const aiPiece2Type = aiState.piece2 ? aiState.piece2.type : '';
            
            if (aiState.ap >= 5 && Math.random() < 0.6) {
                const affordable = pool.filter(type => {
                    if (prices[type] > aiState.ap) return false;
                    if (type === aiPiece1Type || type === aiPiece2Type) return false;
                    return true;
                });
                if (affordable.length > 0) {
                    const buyType = affordable[Math.floor(Math.random() * affordable.length)];
                    const targetPiece = Math.random() < 0.5 ? 'piece1' : 'piece2';
                    aiChoice = { buyType, targetPiece };
                }
            }
            room.shopChoices.p2 = aiChoice;
            resolveShopPhase(roomId);
            return;
        }

        socket.to(roomId).emit('opponentReady', { role, isShop: true });

        if (room.shopChoices.p1 && room.shopChoices.p2) {
            resolveShopPhase(roomId);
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
        clearQueueAiTimer(socket.id);
        // 斷線：清除自己的再戰邀請，並通知正在等他再戰的對手
        delete rematchRequests[socket.id];
        for (const requesterId in rematchRequests) {
            if (rematchRequests[requesterId].opponentId === socket.id) {
                delete rematchRequests[requesterId];
                const requester = io.sockets.sockets.get(requesterId);
                if (requester) requester.emit('rematchUnavailable', { reason: '對方已離線，請重新尋找對手。' });
            }
        }
        if (socket.user && !socket.user.isGuest) {
            delete onlineUsers[socket.user.id];
            notifyFriendsStatus(socket.user.id, false);
        }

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

            // 選手斷線：先給 30 秒寬限，等他重連；逾時才按原本規則結算
            if (room.p1 === socket.id || room.p2 === socket.id) {
                const role = room.p1 === socket.id ? 'p1' : 'p2';
                // 如果房間還沒有對手加入就斷線，直接刪除
                if (!room.p2) {
                    if (room.timerId) clearTimeout(room.timerId);
                    clearShopTimer(room);
                    clearDisconnectGrace(room);
                    delete rooms[roomId];
                    broadcastActiveGames();
                    continue;
                }

                const userId = socket.user ? socket.user.id : null;
                if (room.grace) {
                    // 另一名玩家已在寬限中：只登記這名玩家，不重設計時
                    room.grace.userIds[role] = userId;
                } else {
                    startDisconnectGrace(room, role, userId, () => {
                        settleDisconnect(roomId, role);
                    });
                    // 通知仍在線的真人對手（AI 不用通知）
                    const opponentId = role === 'p1' ? room.p2 : room.p1;
                    if (opponentId && opponentId !== 'ai_robot') {
                        const opp = io.sockets.sockets.get(opponentId);
                        if (opp) {
                            opp.emit('opponentDisconnected', {
                                role,
                                graceEndsAt: room.grace.endsAt,
                                graceSeconds: DISCONNECT_GRACE_MS / 1000
                            });
                        }
                    }
                }
            }
        }
        broadcastOnlineCount();
    });
});

function startGame(p1Id, p2Id) {
    const roomId = `match_${Date.now()}`;
    const s1 = io.sockets.sockets.get(p1Id);
    const s2 = io.sockets.sockets.get(p2Id);

    // 雙方已配對成功，清除排隊轉 AI 計時器
    clearQueueAiTimer(p1Id);
    clearQueueAiTimer(p2Id);
    // 記下上一場對手，供結算畫面的「再戰一場」使用；再戰邀請一併清除
    delete rematchRequests[p1Id];
    delete rematchRequests[p2Id];
    if (s1) s1.lastMatchOpponent = p2Id;
    if (s2) s2.lastMatchOpponent = p1Id;

    io.sockets.sockets.get(p1Id).join(roomId);
    io.sockets.sockets.get(p2Id).join(roomId);

    rooms[roomId] = {
        p1: p1Id, 
        p2: p2Id, 
        p1Name: s1?.user?.username || `訪客-${p1Id.substring(0, 6)}`,
        p2Name: s2?.user?.username || `訪客-${p2Id.substring(0, 6)}`,
        choices: { p1: null, p2: null },
        shopChoices: { p1: null, p2: null },
        gameState: createInitialState(validatePieces(s1?.selectedPieces), validatePieces(s2?.selectedPieces)),
        spectators: [],
        roundsCount: 0,
        battleLogs: [],
        timerId: null,
        endTime: null,
        startedAt: Date.now()
    };

    // 雙向佇列清理
    matchmakingQueue = matchmakingQueue.filter(p => p.id !== p1Id && p.id !== p2Id);

    // 廣播遊戲開始 (附帶對手資訊以呈現精美 VS 介面)
    io.to(p1Id).emit('gameStart', { 
        roomId, 
        role: 'p1', 
        state: rooms[roomId].gameState,
        opponent: {
            username: s2?.user?.username || `訪客-${p2Id.substring(0, 6)}`,
            avatarUrl: s2?.user?.avatarUrl || '',
            mmr: s2?.user?.mmr || 900
        }
    });
    io.to(p2Id).emit('gameStart', { 
        roomId, 
        role: 'p2', 
        state: rooms[roomId].gameState,
        opponent: {
            username: s1?.user?.username || `訪客-${p1Id.substring(0, 6)}`,
            avatarUrl: s1?.user?.avatarUrl || '',
            mmr: s1?.user?.mmr || 900
        }
    });
    
    broadcastQueueStatus();
    broadcastActiveGames();
    startRoomTimer(roomId);
}

function resolveShopPhase(roomId) {
    const room = rooms[roomId];
    if (!room) return;

    // 提早結算（雙方都選了）時清除商店計時器，避免結算後又觸發一次
    clearShopTimer(room);

    let logs = [];
    const prices = {
        'disrupter': 5,
        'assault': 6,
        'bastion': 7,
        'defense': 7,
        'assassin': 8,
        'specter': 8
    };

    const processChoice = (playerRole, playerNum, teamName) => {
        const choice = room.shopChoices[playerRole];
        const state = room.gameState[playerRole];
        if (!choice || choice.buyType === 'PASS') {
            logs.push(`${teamName}選擇跳過本次角色購買交換。`);
            return;
        }

        const cost = prices[choice.buyType];
        if (state.ap >= cost) {
            state.ap -= cost;
            // 客觀戰報累計：只在購買成功扣款處累加
            if (!room.apSpent) room.apSpent = { p1: 0, p2: 0 };
            room.apSpent[playerRole] += cost;
            // 每回合明細：商店在第 15、30 回合結算後才開，購買算進剛打完的那回合
            recordRoundApSpent(room, room.roundsCount || 0,
                playerRole === 'p1' ? cost : 0, playerRole === 'p2' ? cost : 0);
            const pieceKey = choice.targetPiece;
            const oldPiece = state[pieceKey];
            const oldType = oldPiece ? oldPiece.type : '空';
            
            // Re-create the piece
            let newPiece = { type: choice.buyType, x: oldPiece.x, y: oldPiece.y };
            if (choice.buyType === 'bastion') {
                const dx = oldPiece.x - state.king.x;
                const dy = oldPiece.y - state.king.y;
                const extraOffset = getBastionExtraOffset(dx, dy, playerNum);
                newPiece.extraX = state.king.x + extraOffset.x;
                newPiece.extraY = state.king.y + extraOffset.y;
            } else if (choice.buyType === 'defense') {
                newPiece.shieldCharges = 1; // 初始 1 次充能
            }

            state[pieceKey] = newPiece;
            logs.push(`🛒 ${teamName}花費了 ${cost} AP，將 ${getChineseName(oldType)} 更換為 ${getChineseName(choice.buyType)}！`);
        } else {
            logs.push(`${teamName}因 AP 不足，購買 ${getChineseName(choice.buyType)} 失敗。`);
        }
    };

    processChoice('p1', 1, "藍方");
    processChoice('p2', 2, "紅方");

    room.gameState.isShopPhase = false;
    room.shopChoices = { p1: null, p2: null };

    const shopLog = `【商店交換階段結果】\n${logs.join('\n')}`;
    room.battleLogs.push(shopLog);

    io.to(roomId).emit('roundResolved', {
        gameState: room.gameState,
        log: shopLog,
        gameOver: false
    });

    startRoomTimer(roomId);
}

// 對局用時（秒）：結束時間減開局時間；開局時間缺失或不合法時回傳 null，
// 戰報就不顯示用時。未來時間算 0 秒，不出現負數。
function computeGameDurationSeconds(startedAt, nowMs) {
    if (!Number.isFinite(startedAt) || !Number.isFinite(nowMs)) return null;
    return Math.max(0, Math.floor((nowMs - startedAt) / 1000));
}

// 結算陣容：從結算時的 gameState 取雙方兵種；商店換過兵種時，顯示的是
// 結算當下的陣容。雙方都要完整且合法才回傳，缺一邊或兵種不合法時回傳 null，
// 戰報就不顯示陣容。
const LINEUP_PIECE_TYPES = ['assault', 'defense', 'assassin', 'bastion', 'disrupter', 'specter'];
function getRoomLineups(gameState) {
    if (!gameState || !gameState.p1 || !gameState.p2) return null;
    const sides = [];
    for (const side of [gameState.p1, gameState.p2]) {
        const types = [side.piece1 && side.piece1.type, side.piece2 && side.piece2.type];
        if (types.some(t => !LINEUP_PIECE_TYPES.includes(t))) return null;
        sides.push(types);
    }
    return { p1: sides[0], p2: sides[1] };
}

// 客觀戰報每回合明細：把某回合雙方花掉的 AP 記進同一筆，
// 行動扣費與商店購買都算進該回合；只在成功扣款處呼叫
function recordRoundApSpent(room, round, p1Cost, p2Cost) {
    if (!room || !Number.isFinite(round) || round < 1) return;
    if (!Array.isArray(room.apSpentByRound)) room.apSpentByRound = [];
    let entry = room.apSpentByRound.find(e => e.round === round);
    if (!entry) {
        entry = { round: round, p1: 0, p2: 0 };
        room.apSpentByRound.push(entry);
    }
    entry.p1 += p1Cost || 0;
    entry.p2 += p2Cost || 0;
}

function resolveGameLogic(room) {
    let state = room.gameState;
    let act1 = room.choices.p1;
    let act2 = room.choices.p2;
    let logs = [];
    let gameOver = false;
    let winnerKey = 'draw';
    let endReason = '';

    // 扣除 AP
    const p1Cost = getActionCost(act1, state.p1);
    const p2Cost = getActionCost(act2, state.p2);
    state.p1.ap = Math.max(0, (state.p1.ap || 0) - p1Cost);
    state.p2.ap = Math.max(0, (state.p2.ap || 0) - p2Cost);

    // 客觀戰報累計：只在成功扣款處累加，永不扣減或覆寫
    if (!room.apSpent) room.apSpent = { p1: 0, p2: 0 };
    room.apSpent.p1 += p1Cost;
    room.apSpent.p2 += p2Cost;
    // 每回合明細：roundsCount 在呼叫前已加到本回合，直接用它當回合號
    recordRoundApSpent(room, room.roundsCount || 0, p1Cost, p2Cost);

    if (act1 === 'PASS') {
        logs.push("藍方選擇空過並蓄力。");
    } else if (act1 && p1Cost > 0) {
        logs.push(`藍方執行行動消耗了 ${p1Cost} AP。`);
    }

    if (act2 === 'PASS') {
        logs.push("紅方選擇空過並蓄力。");
    } else if (act2 && p2Cost > 0) {
        logs.push(`紅方執行行動消耗了 ${p2Cost} AP。`);
    }

    // 執行防禦兵盾牌充能
    const executeShieldCharge = (action, playerState, teamName) => {
        if (action && typeof action === 'string' && action.startsWith('CHARGE_SHIELD_')) {
            const pieceKey = action.split('_')[2];
            const p = playerState[pieceKey];
            if (p && p.type === 'defense') {
                p.shieldCharges = Math.min(3, (p.shieldCharges || 0) + 1);
                logs.push(`🛡️ ${teamName}防禦兵獲得 1 次充能（當前充能次數：${p.shieldCharges} 次）。`);
            }
        }
    };
    executeShieldCharge(act1, state.p1, "藍方");
    executeShieldCharge(act2, state.p2, "紅方");

    // 施放隱形技能
    if (act1 && typeof act1 === 'string' && act1.startsWith('STEALTH_')) {
        state.p1.stealthTurns = 3;
        state.p1.decoyState = JSON.parse(JSON.stringify({
            king: state.p1.king,
            piece1: state.p1.piece1,
            piece2: state.p1.piece2
        }));
        logs.push("👻 藍方幽隱行者發動【深淵迷霧】，全隊進入隱形狀態！");
    }
    if (act2 && typeof act2 === 'string' && act2.startsWith('STEALTH_')) {
        state.p2.stealthTurns = 3;
        state.p2.decoyState = JSON.parse(JSON.stringify({
            king: state.p2.king,
            piece1: state.p2.piece1,
            piece2: state.p2.piece2
        }));
        logs.push("👻 紅方幽隱行者發動【深淵迷霧】，全隊進入隱形狀態！");
    }

    // 保存 Phase 1 原本的狀態，以備變陣碰撞時還原
    const p1OrigInner = JSON.parse(JSON.stringify(state.p1));
    const p2OrigInner = JSON.parse(JSON.stringify(state.p2));
    
    let p1InnerMoved = false;
    let p2InnerMoved = false;

    if (act1 && act1.type === 'INNER') {
        executeInnerMove(state.p1, act1.payload, logs, "藍方", 1);
        p1InnerMoved = true;
    }
    if (act2 && act2.type === 'INNER') {
        executeInnerMove(state.p2, act2.payload, logs, "紅方", 2);
        p2InnerMoved = true;
    }

    // 處理 Phase 1 (變陣) 碰撞
    if (p1InnerMoved || p2InnerMoved) {
        let p1Collision = hasCollision(state.p1, state.p2);
        let p2Collision = hasCollision(state.p2, state.p1);
        
        if (p1Collision || p2Collision) {
            if (state.p1.stealthTurns > 0) {
                state.p1.stealthTurns = 0;
                state.p1.decoyState = null;
                logs.push("💥 藍方變陣時與敵方發生碰撞，隱形狀態解除！");
            }
            if (state.p2.stealthTurns > 0) {
                state.p2.stealthTurns = 0;
                state.p2.decoyState = null;
                logs.push("💥 紅方變陣時與敵方發生碰撞，隱形狀態解除！");
            }
        }

        if (p1Collision) {
            state.p1 = JSON.parse(JSON.stringify(p1OrigInner));
            if (p1InnerMoved) {
                logs.push("藍方變陣位置與紅方棋子衝突，變陣被阻擋！");
            }
        }
        if (p2Collision) {
            state.p2 = JSON.parse(JSON.stringify(p2OrigInner));
            if (p2InnerMoved) {
                logs.push("紅方變陣位置與藍方棋子衝突，變陣被阻擋！");
            }
        }
    }

    // 刺客近身刺殺判定 (變陣後即時觸發，優先權最高)
    let p1AssassinWins = false;
    let p2AssassinWins = false;

    const checkAssassinSlash = (playerState, enemyKing) => {
        const checkPiece = (p) => {
            if (p && p.type === 'assassin') {
                const dist = Math.max(Math.abs(p.x - enemyKing.x), Math.abs(p.y - enemyKing.y));
                if (dist <= 1) return true;
            }
            return false;
        };
        return checkPiece(playerState.piece1) || checkPiece(playerState.piece2);
    };

    p1AssassinWins = checkAssassinSlash(state.p1, state.p2.king);
    p2AssassinWins = checkAssassinSlash(state.p2, state.p1.king);

    if (p1AssassinWins && p2AssassinWins) {
        logs.push("⚔️ 雙方影曜刺客同時完成近身刺殺！平手！");
        gameOver = true;
        winnerKey = 'draw';
        endReason = "雙方刺客同時近身刺殺";
    } else if (p1AssassinWins) {
        logs.push("🗡️ 藍方影曜刺客身手敏捷，成功近身刺殺紅方國王！藍方獲勝！");
        gameOver = true;
        winnerKey = 'p1';
        endReason = "藍方影曜刺客近身刺殺成功";
    } else if (p2AssassinWins) {
        logs.push("🗡️ 紅方影曜刺客身手敏捷，成功近身刺殺藍方國王！紅方獲勝！");
        gameOver = true;
        winnerKey = 'p2';
        endReason = "紅方影曜刺客近身刺殺成功";
    }

    let p1Hit = false, p2Hit = false;
    if (!gameOver) {
        // 攻擊破隱
        if (act1 && typeof act1 === 'string' && (act1.startsWith('CHARGE_') || act1.startsWith('DISRUPT_') || act1 === 'CHARGE')) {
            if (state.p1.stealthTurns > 0) {
                state.p1.stealthTurns = 0;
                state.p1.decoyState = null;
                logs.push("👻 藍方發動攻勢，隱形狀態解除！");
            }
        }
        if (act2 && typeof act2 === 'string' && (act2.startsWith('CHARGE_') || act2.startsWith('DISRUPT_') || act2 === 'CHARGE')) {
            if (state.p2.stealthTurns > 0) {
                state.p2.stealthTurns = 0;
                state.p2.decoyState = null;
                logs.push("👻 紅方發動攻勢，隱形狀態解除！");
            }
        }

        // Phase 2 (衝鋒 / 干擾)
        if (act1 && typeof act1 === 'string') {
            if (act1.startsWith('CHARGE_') || act1 === 'CHARGE') {
                let pieceKey = act1 === 'CHARGE' ? 'piece1' : act1.split('_')[1];
                const attacker = state.p1[pieceKey];
                if (attacker && attacker.type === 'assault') {
                    let dx = attacker.x - state.p1.king.x;
                    let dy = attacker.y - state.p1.king.y;
                    p1Hit = checkChargeHit(attacker, dx, dy, state.p2.king, state.p2, true, logs, "藍方");
                    logs.push(p1Hit ? "🔱 藍方突擊兵衝鋒，精準斬首！" : "🔱 藍方突擊兵衝鋒，但被阻擋或未命中。");
                }
            } else if (act1.startsWith('DISRUPT_')) {
                let pieceKey = act1.split('_')[1];
                const attacker = state.p1[pieceKey];
                if (attacker && attacker.type === 'disrupter') {
                    let dx = attacker.x - state.p1.king.x;
                    let dy = attacker.y - state.p1.king.y;
                    executeDisrupt(attacker, dx, dy, state.p1, state.p2, false, logs, "藍方", "紅方");
                }
            }
        }

        if (act2 && typeof act2 === 'string') {
            if (act2.startsWith('CHARGE_') || act2 === 'CHARGE') {
                let pieceKey = act2 === 'CHARGE' ? 'piece1' : act2.split('_')[1];
                const attacker = state.p2[pieceKey];
                if (attacker && attacker.type === 'assault') {
                    let dx = attacker.x - state.p2.king.x;
                    let dy = attacker.y - state.p2.king.y;
                    p2Hit = checkChargeHit(attacker, dx, dy, state.p1.king, state.p1, true, logs, "紅方");
                    logs.push(p2Hit ? "🔱 紅方突擊兵衝鋒，精準斬首！" : "🔱 紅方突擊兵衝鋒，但被阻擋或未命中。");
                }
            } else if (act2.startsWith('DISRUPT_')) {
                let pieceKey = act2.split('_')[1];
                const attacker = state.p2[pieceKey];
                if (attacker && attacker.type === 'disrupter') {
                    let dx = attacker.x - state.p2.king.x;
                    let dy = attacker.y - state.p2.king.y;
                    executeDisrupt(attacker, dx, dy, state.p2, state.p1, true, logs, "紅方", "藍方");
                }
            }
        }

        if (p1Hit && p2Hit) { 
            logs.push("雙方王同時被刺殺，平手！"); 
            gameOver = true; 
            winnerKey = 'draw';
            endReason = "雙方突擊兵同時得手";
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
    }

    if (!gameOver) {
        // 保存 Phase 2 原本的狀態，以備大移動碰撞時還原
        const p1BeforeMove = JSON.parse(JSON.stringify(state.p1));
        const p2BeforeMove = JSON.parse(JSON.stringify(state.p2));
        
        let p1Moved = false;
        let p2Moved = false;

        let p1ActionStr = (act1 && act1.type) ? 'INNER' : act1;
        let p2ActionStr = (act2 && act2.type) ? 'INNER' : act2;

        if (p1ActionStr && p1ActionStr.startsWith('MOVE_')) {
            executeMove(state.p1, p1ActionStr, 1);
            p1Moved = true;
        }
        if (p2ActionStr && p2ActionStr.startsWith('MOVE_')) {
            executeMove(state.p2, p2ActionStr, 2);
            p2Moved = true;
        }

        // 處理 Phase 2 (大移動) 碰撞
        if (p1Moved || p2Moved) {
            const p1CollidesNewP2 = hasCollision(state.p1, state.p2);
            if (p1CollidesNewP2) {
                if (state.p1.stealthTurns > 0) {
                    state.p1.stealthTurns = 0;
                    state.p1.decoyState = null;
                    logs.push("💥 藍方大移動時與敵方發生碰撞，隱形狀態解除！");
                }
                if (state.p2.stealthTurns > 0) {
                    state.p2.stealthTurns = 0;
                    state.p2.decoyState = null;
                    logs.push("💥 紅方大移動時與敵方發生碰撞，隱形狀態解除！");
                }

                const p1CollidesOrigP2 = hasCollision(state.p1, p2BeforeMove);
                const p2CollidesOrigP1 = hasCollision(state.p2, p1BeforeMove);
                
                if (p1Moved && p1CollidesOrigP2) {
                    state.p1 = JSON.parse(JSON.stringify(p1BeforeMove));
                    logs.push("藍方大移動位置與紅方棋子衝突，移動被阻擋！");
                }
                if (p2Moved && p2CollidesOrigP1) {
                    state.p2 = JSON.parse(JSON.stringify(p2BeforeMove));
                    logs.push("紅方大移動位置與藍方棋子衝突，移動被阻擋！");
                }
                
                // 再檢查一次以新位置判定（雙方都移動，且走到同一個格子）
                if (hasCollision(state.p1, state.p2)) {
                    if (p1Moved) {
                        state.p1 = JSON.parse(JSON.stringify(p1BeforeMove));
                        logs.push("藍方大移動路徑發生衝突，退回原位！");
                    }
                    if (p2Moved) {
                        state.p2 = JSON.parse(JSON.stringify(p2BeforeMove));
                        logs.push("紅方大移動路徑發生衝突，退回原位！");
                    }
                }
            }
        }

        // 扣減隱形移動次數
        const p1ReallyMoved = p1Moved && (state.p1.king.x !== p1BeforeMove.king.x || state.p1.king.y !== p1BeforeMove.king.y);
        const p2ReallyMoved = p2Moved && (state.p2.king.x !== p2BeforeMove.king.x || state.p2.king.y !== p2BeforeMove.king.y);

        if (p1ReallyMoved && state.p1.stealthTurns > 0) {
            state.p1.stealthTurns--;
            if (state.p1.stealthTurns === 0) {
                state.p1.decoyState = null;
                logs.push("👻 藍方全隊隱形效果結束，現出身形！");
            }
        }
        if (p2ReallyMoved && state.p2.stealthTurns > 0) {
            state.p2.stealthTurns--;
            if (state.p2.stealthTurns === 0) {
                state.p2.decoyState = null;
                logs.push("👻 紅方全隊隱形效果結束，現出身形！");
            }
        }

        if (state.p1.king.x === state.p2.king.x && state.p1.king.y === state.p2.king.y) {
            logs.push("雙方王正面相撞，同歸於盡！平手！");
            gameOver = true;
            winnerKey = 'draw';
            endReason = "雙方國王正面相撞";
        }
    }

    if (!gameOver) {
        state.p1.ap = Math.min(10, (state.p1.ap || 0) + 2);
        state.p2.ap = Math.min(10, (state.p2.ap || 0) + 2);
    }

    return { gameState: state, log: logs.join('\n'), gameOver, winnerKey, endReason };
}

function getOccupiedGrids(playerState) {
    const grids = [];
    if (playerState.king) {
        grids.push({ x: playerState.king.x, y: playerState.king.y });
    }
    if (playerState.piece1) {
        grids.push({ x: playerState.piece1.x, y: playerState.piece1.y });
        if (playerState.piece1.type === 'bastion') {
            grids.push({ x: playerState.piece1.extraX, y: playerState.piece1.extraY });
        }
    }
    if (playerState.piece2) {
        grids.push({ x: playerState.piece2.x, y: playerState.piece2.y });
        if (playerState.piece2.type === 'bastion') {
            grids.push({ x: playerState.piece2.extraX, y: playerState.piece2.extraY });
        }
    }
    // 相容舊版 logs 規格
    if (playerState.assault) {
        grids.push({ x: playerState.assault.x, y: playerState.assault.y });
    }
    if (playerState.defense) {
        grids.push({ x: playerState.defense.x, y: playerState.defense.y });
    }
    return grids;
}

function hasCollision(playerA, playerB) {
    const gridsA = getOccupiedGrids(playerA);
    const gridsB = getOccupiedGrids(playerB);
    for (const gA of gridsA) {
        for (const gB of gridsB) {
            if (gA.x === gB.x && gA.y === gB.y) {
                return true;
            }
        }
    }
    return false;
}

function executeInnerMove(playerState, payload, logs, teamName, playerNum) {
    const { piece, targetOffset } = payload;
    let pieceKey = piece;
    if (piece === 'assault') pieceKey = 'piece1';
    if (piece === 'defense') pieceKey = 'piece2';

    const p = playerState[pieceKey];
    if (!p) return;

    const maxDist = p.type === 'assassin' ? 2 : 1;
    const dx = Math.round(targetOffset.x);
    const dy = Math.round(targetOffset.y);
    if (Math.abs(dx) > maxDist || Math.abs(dy) > maxDist) return;
    if (dx === 0 && dy === 0) return;

    let targetX = playerState.king.x + dx;
    let targetY = playerState.king.y + dy;
    if (targetX < 0 || targetX > 8 || targetY < 0 || targetY > 8) return;

    // 國王重疊判定
    if (targetX === playerState.king.x && targetY === playerState.king.y) return;

    let extraX = null;
    let extraY = null;
    if (p.type === 'bastion') {
        const extraOffset = getBastionExtraOffset(dx, dy, playerNum);
        extraX = playerState.king.x + extraOffset.x;
        extraY = playerState.king.y + extraOffset.y;
        
        // 鋼鐵堡壘另一格的邊界檢測
        if (extraX < 0 || extraX > 8 || extraY < 0 || extraY > 8) {
            logs.push(`${teamName}：鋼鐵堡壘另一格超出棋盤邊界，變陣無效。`);
            return;
        }
        // 鋼鐵堡壘另一格與國王重疊判定
        if (extraX === playerState.king.x && extraY === playerState.king.y) return;
    }

    const otherPieceKey = pieceKey === 'piece1' ? 'piece2' : 'piece1';
    const otherP = playerState[otherPieceKey];

    let isSwap = false;
    if (otherP) {
        if (otherP.x === targetX && otherP.y === targetY) {
            isSwap = true;
        } else if (otherP.type === 'bastion' && otherP.extraX === targetX && otherP.extraY === targetY) {
            isSwap = true;
        }
        
        // 如果不是互換，還要檢查堡壘的另一格是否與 otherP 重疊
        if (!isSwap && p.type === 'bastion') {
            if ((otherP.x === extraX && otherP.y === extraY) || 
                (otherP.type === 'bastion' && otherP.extraX === extraX && otherP.extraY === extraY)) {
                logs.push(`${teamName}：鋼鐵堡壘變陣位置發生衝突！`);
                return;
            }
        }
    }

    if (isSwap) {
        if (p.type === 'bastion' || (otherP && otherP.type === 'bastion')) {
            logs.push(`${teamName}：鋼鐵堡壘因體積巨大，無法與其他部隊執行互換變陣。`);
            return;
        }
        const tempX = p.x;
        const tempY = p.y;
        p.x = otherP.x;
        p.y = otherP.y;
        otherP.x = tempX;
        otherP.y = tempY;
        logs.push(`${teamName}：${getChineseName(p.type)}與${getChineseName(otherP.type)}互換變陣。`);
    } else {
        p.x = targetX;
        p.y = targetY;
        if (p.type === 'bastion') {
            p.extraX = extraX;
            p.extraY = extraY;
        }
        logs.push(`${teamName}：${getChineseName(p.type)}位移變陣。`);
    }
}

function executeMove(playerState, action, playerNum) {
    let dx = 0, dy = 0;
    const upDy = playerNum === 1 ? -1 : 1;
    const downDy = playerNum === 1 ? 1 : -1;
    const leftDx = playerNum === 1 ? -1 : 1;
    const rightDx = playerNum === 1 ? 1 : -1;
    if (action.includes('UP')) dy = upDy;
    if (action.includes('DOWN')) dy = downDy;
    if (action.includes('LEFT')) dx = leftDx;
    if (action.includes('RIGHT')) dx = rightDx;
    
    const nextKing = playerState.king ? { ...playerState.king, x: playerState.king.x + dx, y: playerState.king.y + dy } : null;
    const nextPiece1 = playerState.piece1 ? { ...playerState.piece1, x: playerState.piece1.x + dx, y: playerState.piece1.y + dy } : null;
    const nextPiece2 = playerState.piece2 ? { ...playerState.piece2, x: playerState.piece2.x + dx, y: playerState.piece2.y + dy } : null;
    
    if (nextPiece1 && nextPiece1.type === 'bastion') {
        nextPiece1.extraX = playerState.piece1.extraX + dx;
        nextPiece1.extraY = playerState.piece1.extraY + dy;
    }
    if (nextPiece2 && nextPiece2.type === 'bastion') {
        nextPiece2.extraX = playerState.piece2.extraX + dx;
        nextPiece2.extraY = playerState.piece2.extraY + dy;
    }

    const isOut = (p) => p && (p.x < 0 || p.x > 8 || p.y < 0 || p.y > 8);
    const isBastionOut = (p) => p && p.type === 'bastion' && (p.extraX < 0 || p.extraX > 8 || p.extraY < 0 || p.extraY > 8);

    if (!isOut(nextKing) && !isOut(nextPiece1) && !isOut(nextPiece2) && !isBastionOut(nextPiece1) && !isBastionOut(nextPiece2)) {
        playerState.king = nextKing;
        if (playerState.piece1) playerState.piece1 = nextPiece1;
        if (playerState.piece2) playerState.piece2 = nextPiece2;
    }
}
    
function checkChargeHit(attacker, dx, dy, tKing, tPlayerState, resolveHit = false, logs = null, teamName = "") {
    if (dx === 0 && dy === 0) return false;
    let stepX = dx === 0 ? 0 : dx / Math.abs(dx);
    let stepY = dy === 0 ? 0 : dy / Math.abs(dy);
    let cX = attacker.x + stepX; let cY = attacker.y + stepY;

    const getBlockStatus = (x, y) => {
        if (!tPlayerState) return 'none';
        
        const checkPiece = (p) => {
            if (!p) return 'none';
            if (p.type === 'defense' && p.x === x && p.y === y) {
                if (p.shieldCharges && p.shieldCharges > 0) {
                    return 'defense_block';
                }
                return 'none';
            }
            if (p.type === 'bastion') {
                if ((p.x === x && p.y === y) || (p.extraX === x && p.extraY === y)) {
                    return 'bastion_block';
                }
            }
            return 'none';
        };
        
        let status1 = checkPiece(tPlayerState.piece1);
        if (status1 !== 'none') return status1;
        let status2 = checkPiece(tPlayerState.piece2);
        if (status2 !== 'none') return status2;
        return 'none';
    };

    while (cX >= 0 && cX <= 8 && cY >= 0 && cY <= 8) {
        let blockStatus = getBlockStatus(cX, cY);
        if (blockStatus !== 'none') {
            if (resolveHit) {
                if (blockStatus === 'defense_block') {
                    const p1 = tPlayerState.piece1;
                    const p2 = tPlayerState.piece2;
                    let targetPiece = null;
                    if (p1 && p1.type === 'defense' && p1.x === cX && p1.y === cY) targetPiece = p1;
                    else if (p2 && p2.type === 'defense' && p2.x === cX && p2.y === cY) targetPiece = p2;
                    
                    if (targetPiece) {
                        targetPiece.shieldCharges--;
                        if (logs) {
                            logs.push(`🛡️ 敵方防禦兵消耗 1 次充能（剩餘 ${targetPiece.shieldCharges} 次）完美阻擋了該次衝鋒！`);
                        }
                    }
                } else if (blockStatus === 'bastion_block') {
                    if (logs) {
                        logs.push(`🧱 敵方鋼鐵堡壘完美阻擋了該次衝鋒！`);
                    }
                }
            }
            return false;
        }
        if (cX === tKing.x && cY === tKing.y) return true;
        cX += stepX; cY += stepY;
    }
    return false;
}

function executeDisrupt(attacker, dx, dy, pState, oppState, isP2Attacker, logs, teamName, oppTeamName) {
    if (dx === 0 && dy === 0) return;
    // 判斷某格是否被任一方棋子佔據（傳送部隊時用來找國王周圍的空格）
    const isCellOccupied = (x, y) => {
        const occupied = [...getOccupiedGrids(pState), ...getOccupiedGrids(oppState)];
        return occupied.some(g => g.x === x && g.y === y);
    };
    let stepX = dx === 0 ? 0 : dx / Math.abs(dx);
    let stepY = dy === 0 ? 0 : dy / Math.abs(dy);

    let blockedByDefense = false;
    let blockedByBastion = false;
    let blockingPiece = null;
    let cX = attacker.x + stepX;
    let cY = attacker.y + stepY;
    let hitPieceKey = null;

    while (cX >= 0 && cX <= 8 && cY >= 0 && cY <= 8) {
        const checkBlock = (p) => {
            if (!p) return 'none';
            if (p.type === 'defense' && p.x === cX && p.y === cY) {
                if (p.shieldCharges && p.shieldCharges > 0) return 'defense';
            }
            if (p.type === 'bastion') {
                if ((p.x === cX && p.y === cY) || (p.extraX === cX && p.extraY === cY)) return 'bastion';
            }
            return 'none';
        };

        let b1 = checkBlock(oppState.piece1);
        let b2 = checkBlock(oppState.piece2);
        
        if (b1 === 'defense' || b2 === 'defense') {
            blockedByDefense = true;
            blockingPiece = b1 === 'defense' ? oppState.piece1 : oppState.piece2;
            break;
        }
        if (b1 === 'bastion' || b2 === 'bastion') {
            blockedByBastion = true;
            break;
        }

        if (oppState.king && cX === oppState.king.x && cY === oppState.king.y) {
            hitPieceKey = 'king';
            break;
        }

        if (oppState.piece1) {
            if (oppState.piece1.x === cX && oppState.piece1.y === cY) {
                hitPieceKey = 'piece1';
                break;
            }
            if (oppState.piece1.type === 'bastion' && oppState.piece1.extraX === cX && oppState.piece1.extraY === cY) {
                hitPieceKey = 'piece1';
                break;
            }
        }

        if (oppState.piece2) {
            if (oppState.piece2.x === cX && oppState.piece2.y === cY) {
                hitPieceKey = 'piece2';
                break;
            }
            if (oppState.piece2.type === 'bastion' && oppState.piece2.extraX === cX && oppState.piece2.extraY === cY) {
                hitPieceKey = 'piece2';
                break;
            }
        }

        cX += stepX;
        cY += stepY;
    }

    if (blockedByDefense) {
        blockingPiece.shieldCharges--;
        logs.push(`🌀 ${teamName}時空干擾者發射干擾波，但被${oppTeamName}防禦兵消耗 1 次充能（剩餘 ${blockingPiece.shieldCharges} 次）完美阻擋！`);
        return;
    }
    if (blockedByBastion) {
        logs.push(`🌀 ${teamName}時空干擾者發射干擾波，但被${oppTeamName}鋼鐵堡壘完美阻擋！`);
        return;
    }

    if (!hitPieceKey) {
        logs.push(`🌀 ${teamName}時空干擾者發射干擾波，但未命中任何目標。`);
        return;
    }

    if (hitPieceKey === 'king') {
        const deltas = [];
        for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
                if (ox === 0 && oy === 0) continue;
                
                let valid = true;
                
                // 1. 檢查國王新位置是否在邊界內
                const nKx = oppState.king.x + ox;
                const nKy = oppState.king.y + oy;
                if (nKx < 0 || nKx > 8 || nKy < 0 || nKy > 8) valid = false;
                
                // 2. 檢查部隊1新位置是否在邊界內
                let nP1x = null, nP1y = null;
                if (oppState.piece1) {
                    nP1x = oppState.piece1.x + ox;
                    nP1y = oppState.piece1.y + oy;
                    if (nP1x < 0 || nP1x > 8 || nP1y < 0 || nP1y > 8) valid = false;
                    if (oppState.piece1.type === 'bastion') {
                        const nP1ex = oppState.piece1.extraX + ox;
                        const nP1ey = oppState.piece1.extraY + oy;
                        if (nP1ex < 0 || nP1ex > 8 || nP1ey < 0 || nP1ey > 8) valid = false;
                    }
                }
                
                // 3. 檢查部隊2新位置是否在邊界內
                let nP2x = null, nP2y = null;
                if (oppState.piece2) {
                    nP2x = oppState.piece2.x + ox;
                    nP2y = oppState.piece2.y + oy;
                    if (nP2x < 0 || nP2x > 8 || nP2y < 0 || nP2y > 8) valid = false;
                    if (oppState.piece2.type === 'bastion') {
                        const nP2ex = oppState.piece2.extraX + ox;
                        const nP2ey = oppState.piece2.extraY + oy;
                        if (nP2ex < 0 || nP2ex > 8 || nP2ey < 0 || nP2ey > 8) valid = false;
                    }
                }
                
                if (!valid) continue;
                
                // 4. 檢查是否有與攻擊方 (pState) 棋子碰撞
                const oppNewState = {
                    king: { x: nKx, y: nKy },
                    piece1: oppState.piece1 ? { ...oppState.piece1, x: nP1x, y: nP1y } : null,
                    piece2: oppState.piece2 ? { ...oppState.piece2, x: nP2x, y: nP2y } : null
                };
                if (oppState.piece1 && oppState.piece1.type === 'bastion') {
                    oppNewState.piece1.extraX = oppState.piece1.extraX + ox;
                    oppNewState.piece1.extraY = oppState.piece1.extraY + oy;
                }
                if (oppState.piece2 && oppState.piece2.type === 'bastion') {
                    oppNewState.piece2.extraX = oppState.piece2.extraX + ox;
                    oppNewState.piece2.extraY = oppState.piece2.extraY + oy;
                }
                
                if (hasCollision(oppNewState, pState)) {
                    valid = false;
                }
                
                if (valid) {
                    deltas.push({ ox, oy, nKx, nKy });
                }
            }
        }

        if (deltas.length > 0) {
            const target = deltas[Math.floor(Math.random() * deltas.length)];
            oppState.king.x = target.nKx;
            oppState.king.y = target.nKy;
            if (oppState.piece1) {
                oppState.piece1.x += target.ox;
                oppState.piece1.y += target.oy;
                if (oppState.piece1.type === 'bastion') {
                    oppState.piece1.extraX += target.ox;
                    oppState.piece1.extraY += target.oy;
                }
            }
            if (oppState.piece2) {
                oppState.piece2.x += target.ox;
                oppState.piece2.y += target.oy;
                if (oppState.piece2.type === 'bastion') {
                    oppState.piece2.extraX += target.ox;
                    oppState.piece2.extraY += target.oy;
                }
            }
            logs.push(`🌀 ${teamName}時空干擾者命中${oppTeamName}國王！時空扭曲使${oppTeamName}國王與其方陣整體隨機傳送至新位置（偏移 ${target.ox}, ${target.oy}）。`);
        } else {
            logs.push(`🌀 ${teamName}時空干擾者命中${oppTeamName}國王！但方陣周圍已無足夠空間可位移，傳送失效。`);
        }
    } else {
        const pieceToTeleport = oppState[hitPieceKey];
        const emptySpaces = [];
        const isBastion = pieceToTeleport.type === 'bastion';
        const extraDx = isBastion ? (pieceToTeleport.extraX - pieceToTeleport.x) : 0;
        const extraDy = isBastion ? (pieceToTeleport.extraY - pieceToTeleport.y) : 0;

        for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
                if (ox === 0 && oy === 0) continue;
                const tx = oppState.king.x + ox;
                const ty = oppState.king.y + oy;
                if (tx >= 0 && tx <= 8 && ty >= 0 && ty <= 8) {
                    if (!isCellOccupied(tx, ty)) {
                        if (isBastion) {
                            const etx = tx + extraDx;
                            const ety = ty + extraDy;
                            if (etx >= 0 && etx <= 8 && ety >= 0 && ety <= 8) {
                                if (!isCellOccupied(etx, ety)) {
                                    emptySpaces.push({ x: tx, y: ty });
                                }
                            }
                        } else {
                            emptySpaces.push({ x: tx, y: ty });
                        }
                    }
                }
            }
        }

        if (emptySpaces.length > 0) {
            const target = emptySpaces[Math.floor(Math.random() * emptySpaces.length)];
            const oldX = pieceToTeleport.x;
            const oldY = pieceToTeleport.y;
            pieceToTeleport.x = target.x;
            pieceToTeleport.y = target.y;

            if (pieceToTeleport.type === 'bastion') {
                const diffX = pieceToTeleport.x - oldX;
                const diffY = pieceToTeleport.y - oldY;
                pieceToTeleport.extraX += diffX;
                pieceToTeleport.extraY += diffY;
            }

            logs.push(`🌀 ${teamName}時空干擾者命中${oppTeamName}的${getChineseName(pieceToTeleport.type)}！將其強行傳送至國王周圍的 (${target.x}, ${target.y})！`);
        } else {
            logs.push(`🌀 ${teamName}時空干擾者命中${oppTeamName}的${getChineseName(pieceToTeleport.type)}！但國王周圍已無空格可傳送，傳送失敗。`);
        }
    }
}

// 電腦 AI 決策演算法
function generateAIAction(room) {
    const p1 = room.gameState.p1;
    const p2 = room.gameState.p2;
    const ap = p2.ap || 0;

    // 簡單模式：35% 機率直接走軟行動（隨機國王大移動，AP 不夠就空過），
    // 跳過後面的斬首檢查，讓新手第一局有喘息空間；普通模式維持現有行為
    if (room.aiDifficulty === 'easy' && Math.random() < 0.35) {
        if (ap >= 2) {
            const moves = ['MOVE_LEFT', 'MOVE_RIGHT', 'MOVE_DOWN', 'MOVE_DOWN_LEFT', 'MOVE_DOWN_RIGHT'];
            return moves[Math.floor(Math.random() * moves.length)];
        }
        return 'PASS';
    }

    // 尋找某個玩家具備特定類型的棋子 key ('piece1' 或 'piece2')
    const findPieceKeyByType = (playerState, type) => {
        if (playerState.piece1 && playerState.piece1.type === type) return 'piece1';
        if (playerState.piece2 && playerState.piece2.type === type) return 'piece2';
        return null;
    };

    const p2AssaultKey = findPieceKeyByType(p2, 'assault');
    const p1AssaultKey = findPieceKeyByType(p1, 'assault');

    // 1. 檢查 AI 是否能利用突擊兵斬首玩家國王 (需要 3 AP) - 隱形期間無法攻擊
    if (ap >= 3 && p2AssaultKey && !(p2.stealthTurns > 0)) {
        const attacker = p2[p2AssaultKey];
        let dx = attacker.x - p2.king.x;
        let dy = attacker.y - p2.king.y;
        if (checkChargeHit(attacker, dx, dy, p1.king, p1)) {
            return `CHARGE_${p2AssaultKey}`;
        }
    }

    // 2. 檢查 AI 國王是否面臨玩家突擊兵的斬首威脅 (需要 2 AP)
    let isThreatened = false;
    if (p1AssaultKey) {
        const attacker = p1[p1AssaultKey];
        let dx = attacker.x - p1.king.x;
        let dy = attacker.y - p1.king.y;
        isThreatened = checkChargeHit(attacker, dx, dy, p2.king, p2);
    }

    if (isThreatened && ap >= 2) {
        // 面臨威脅：高機率發動大移動閃避
        const choices = ['MOVE_LEFT', 'MOVE_RIGHT', 'MOVE_DOWN', 'MOVE_DOWN_LEFT', 'MOVE_DOWN_RIGHT'];
        return choices[Math.floor(Math.random() * choices.length)];
    }

    // 3. 普通決策
    // 困難模式只調這段的機率：衝鋒、干擾、隱形或充能從 25% 提高到 40%，
    // 大移動的區間跟著往後移（困難 0.40-0.80，普通 0.25-0.65），機率還是 40%，
    // 變陣的份額從 35% 降到 20%。斬首檢查與受威脅閃避不動，簡單模式的軟行動也不動。
    const rand = Math.random();
    const isHard = room.aiDifficulty === 'hard';
    const attackThreshold = isHard ? 0.40 : 0.25;
    const moveThreshold = isHard ? 0.80 : 0.65;

    // 3.1 嘗試衝鋒、干擾、隱形或防禦兵充能 (如果有相應兵種)
    if (rand < attackThreshold) {
        if (ap >= 3 && p2AssaultKey && !(p2.stealthTurns > 0)) {
            return `CHARGE_${p2AssaultKey}`;
        }
        const p2DisrupterKey = findPieceKeyByType(p2, 'disrupter');
        if (ap >= 2 && p2DisrupterKey && !(p2.stealthTurns > 0)) {
            return `DISRUPT_${p2DisrupterKey}`;
        }
        const p2SpecterKey = findPieceKeyByType(p2, 'specter');
        if (ap >= 3 && p2SpecterKey && (!p2.stealthTurns || p2.stealthTurns === 0)) {
            return `STEALTH_${p2SpecterKey}`;
        }
        const p2DefenseKey = findPieceKeyByType(p2, 'defense');
        if (p2DefenseKey) {
            const shieldPiece = p2[p2DefenseKey];
            if (ap >= 2 && (!shieldPiece.shieldCharges || shieldPiece.shieldCharges < 3)) {
                return `CHARGE_SHIELD_${p2DefenseKey}`;
            }
        }
    }
    
    // 3.2 大移動 (40% 機率，需要 2 AP)
    if (rand < moveThreshold && ap >= 2) {
        const moves = ['MOVE_UP', 'MOVE_UP', 'MOVE_UP_LEFT', 'MOVE_UP_RIGHT', 'MOVE_LEFT', 'MOVE_RIGHT', 'MOVE_DOWN'];
        return moves[Math.floor(Math.random() * moves.length)];
    }
    
    // 3.3 變陣 (35% 機率，需要 1-2 AP)
    const pieceKeys = [];
    if (p2.piece1) pieceKeys.push('piece1');
    if (p2.piece2) pieceKeys.push('piece2');
    
    if (pieceKeys.length > 0) {
        const chosenKey = pieceKeys[Math.floor(Math.random() * pieceKeys.length)];
        const piece = p2[chosenKey];
        const cost = (piece.type === 'assassin' || piece.type === 'bastion') ? 2 : 1;
        
        if (ap >= cost) {
            const range = piece.type === 'assassin' ? 2 : 1;
            let offsets = [];
            for (let x = -range; x <= range; x++) {
                for (let y = -range; y <= range; y++) {
                    if (x === 0 && y === 0) continue;
                    offsets.push({ x, y });
                }
            }
            const targetOffset = offsets[Math.floor(Math.random() * offsets.length)];
            return {
                type: 'INNER',
                payload: { piece: chosenKey, targetOffset }
            };
        }
    }

    return 'PASS';
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`伺服器運行於埠號 ${PORT}`));