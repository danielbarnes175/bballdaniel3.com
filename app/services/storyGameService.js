const crypto = require('crypto');
const { renderMarkdown } = require('../helpers/sanitizeMarkdown');
const { sendStoryGameToDiscord } = require('../helpers/sendToDiscord');
const { convertToMedieval } = require('../helpers/convertToMedieval');
const { getStoryToken, safeEqual } = require('../helpers/security');

const rooms = Object.create(null);
const MAX_PLAYERS = 12;
const MAX_CONTENT_LENGTH = 20000;
const MAX_PROMPT_LENGTH = 2000;
const MAX_ROOMS = 1000;
const ROOM_IDLE_TTL = 24 * 60 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

function clearRoomTimers(room) {
    for (const timer of ['turnTimer', 'readingPhaseTimer', 'cleanupTimeout']) {
        if (room[timer]) clearTimeout(room[timer]);
    }
}

function deleteRoom(code) {
    const room = rooms[code];
    if (room) clearRoomTimers(room);
    delete rooms[code];
}

setInterval(() => {
    const now = Date.now();
    try {
        for (const [code, room] of Object.entries(rooms)) {
            if (!room) continue;
            const expiredFinishedRoom = room.state === 'finished' && now - (room.completedAt || 0) > ONE_HOUR;
            const expiredIdleRoom = now - (room.lastActivity || room.createdAt || 0) > ROOM_IDLE_TTL;
            if (expiredFinishedRoom || expiredIdleRoom) deleteRoom(code);
        }
    } catch (error) {
        console.error('StoryGame cleanup sweep error:', error && error.message ? error.message : error);
    }
}, 60 * 1000).unref();

function findPlayerByToken(room, token) {
    if (!room || !token) return null;
    return room.players.find(player => safeEqual(player.token, token)) || null;
}

function getAuthenticatedPlayer(req, room, code) {
    return findPlayerByToken(room, getStoryToken(req, code));
}

function generateRoomCode() {
    let code;
    do code = crypto.randomBytes(8).toString('hex').toUpperCase(); while (rooms[code]);
    return code;
}

function publicRoom(room) {
    return {
        currentTurn: room.currentTurn,
        host: room.host,
        players: room.players.map(({ name }) => ({ name })),
        settings: room.settings
    };
}

function turnSubmissionStatus(room) {
    return room.players.map(player => ({
        name: player.name,
        submitted: Boolean(room.progress && room.progress[player.id] === room.currentTurn)
    }));
}

function readingPhaseStatus(room) {
    return {
        voters: room.players.map(player => player.name),
        votes: room.players
            .filter(player => room.readingVotes && room.readingVotes[player.id])
            .map(player => player.name)
    };
}

function startTurn(room, code, io) {
    if (room.state !== 'active' || room.currentTurn >= room.players.length) return;
    room.turnStartTime = Date.now();
    room.lastActivity = Date.now();
    room.submissions = Object.create(null);
    room.drafts = Object.create(null);

    io.to(code).emit('start-turn', {
        turn: room.currentTurn,
        endsIn: room.turnLength / 1000
    });

    const expectedTurn = room.currentTurn;
    if (room.turnTimer) clearTimeout(room.turnTimer);
    room.turnTimer = setTimeout(() => {
        if (rooms[code] === room && room.state === 'active' && room.currentTurn === expectedTurn) {
            finishTurn(room, code, io);
        }
    }, room.turnLength + room.bufferTime);
}

function finishTurn(room, code, io) {
    room.players.forEach((player, index) => {
        const storyIndex = (index + room.currentTurn) % room.players.length;
        const story = room.stories[storyIndex];
        const submission = room.submissions[player.id] || story.content;

        story.content = submission;
        story.authors.push(player.name);
        if (room.settings.keepHistory && Array.isArray(story.history)) {
            story.history.push({
                turn: room.currentTurn,
                author: player.name,
                content: submission,
                html: renderMarkdown(submission)
            });
        }
    });

    room.currentTurn++;
    const justFinishedTurn = room.currentTurn - 1;
    room.players.forEach(player => {
        if (room.progress && typeof room.progress[player.id] === 'number' && room.progress[player.id] < justFinishedTurn) {
            room.progress[player.id] = justFinishedTurn;
        }
    });

    if (room.settings.enableReadingPhase && room.currentTurn < room.players.length) {
        room.state = 'reading';
        room.readingPhaseStartTime = Date.now();
        room.readingVotes = Object.create(null);
        io.to(code).emit('start-reading-phase', {
            turn: room.currentTurn,
            endsIn: room.settings.readingPhaseTime,
            ...readingPhaseStatus(room)
        });

        if (room.readingPhaseTimer) clearTimeout(room.readingPhaseTimer);
        room.readingPhaseTimer = setTimeout(() => {
            if (rooms[code] === room && room.state === 'reading') {
                room.state = 'active';
                startTurn(room, code, io);
            }
        }, room.settings.readingPhaseTime * 1000);
        return;
    }

    if (room.currentTurn < room.players.length) {
        startTurn(room, code, io);
        return;
    }

    room.state = 'finished';
    if (room.settings.enableMedievalMode) {
        room.stories = room.stories.map(story => {
            story.content = convertToMedieval(story.content);
            return story;
        });
    }

    room.resultVotes = room.stories.map(() => ({ likes: [], dislikes: [] }));
    room.completedAt = Date.now();
    const completionMarker = room.completedAt;
    if (room.cleanupTimeout) clearTimeout(room.cleanupTimeout);
    room.cleanupTimeout = setTimeout(() => {
        const current = rooms[code];
        if (current && current.state === 'finished' && current.completedAt === completionMarker) {
            deleteRoom(code);
        }
    }, ONE_HOUR);

    io.to(code).emit('game-finished');
    sendStoryGameToDiscord({
        code,
        stories: room.stories,
        players: room.players.map(({ name }) => ({ name })),
        keepHistory: room.settings.keepHistory
    });
}

function canJoinSocketRoom(code, token) {
    const room = rooms[String(code || '').toUpperCase()];
    return Boolean(room && findPlayerByToken(room, token));
}

function getTurnSubmissionStatus(code, token) {
    const room = rooms[String(code || '').toUpperCase()];
    if (!room || room.state !== 'active' || !findPlayerByToken(room, token)) return null;
    return turnSubmissionStatus(room);
}

function getRoomState(code, token) {
    const room = rooms[String(code || '').toUpperCase()];
    if (!room || !findPlayerByToken(room, token)) return null;
    return { state: room.state, turn: room.currentTurn };
}

module.exports = {
    MAX_CONTENT_LENGTH,
    MAX_PLAYERS,
    MAX_PROMPT_LENGTH,
    MAX_ROOMS,
    canJoinSocketRoom,
    findPlayerByToken,
    finishTurn,
    generateRoomCode,
    getAuthenticatedPlayer,
    getRoomState,
    getTurnSubmissionStatus,
    publicRoom,
    readingPhaseStatus,
    rooms,
    startTurn,
    turnSubmissionStatus
};
