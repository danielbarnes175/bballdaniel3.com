const { getWritingPrompt } = require('../helpers/getWritingPrompt');
const {
    getStoryToken,
    normalizeName,
    publicOrigin,
    randomToken,
    safeEqual,
    setStoryToken
} = require('../helpers/security');
const {
    MAX_CONTENT_LENGTH,
    MAX_PLAYERS,
    MAX_PROMPT_LENGTH,
    MAX_ROOMS,
    findPlayerByToken,
    finishTurn,
    generateRoomCode,
    getAuthenticatedPlayer,
    publicRoom,
    readingPhaseStatus,
    rooms,
    startTurn,
    turnSubmissionStatus
} = require('../services/storyGameService');

module.exports = {
    createRoom: (req, res) => {
        const username = normalizeName(req.query.username);

        if (!username) {
            return res.render("storyGame/enterName", { startGame: true, layout: "storyGame" });
        }
        if (Object.keys(rooms).length >= MAX_ROOMS) return res.status(503).send('No room capacity available');

        const code = generateRoomCode();
        const hostToken = randomToken();
        rooms[code] = {
            host: username,
            hostToken,
            settings: { turnTime: 60, keepHistory: false, enableReadingPhase: false, readingPhaseTime: 30 },
            players: [],
            stories: [],
            state: "waiting",
            createdAt: Date.now(),
            lastActivity: Date.now()
        };
        setStoryToken(res, code, hostToken, publicOrigin(req).startsWith('https://'));
        res.redirect(`/games/story/${code}`);
    },

    joinRoom: (req, res) => {
        const code = req.params.code.toUpperCase();
        let username = normalizeName(req.query.username);
        const io = req.app.get('io');
        const room = rooms[code];

        if (!room || !/^[A-F0-9]{16}$/.test(code)) return res.status(404).render('404');

        const presentedToken = getStoryToken(req, code);
        let player = findPlayerByToken(room, presentedToken);
        if (player) username = player.name;
        if (!player && safeEqual(presentedToken, room.hostToken)) username = room.host;

        if (!username && !player) {
            if (room.state !== "waiting") {
                return res.status(403).send("Game already started");
            }
            return res.render("storyGame/enterName", { code, layout: "storyGame" });
        }

        if (room.state !== "waiting" && !player) {
            return res.status(403).send("Game already started");
        }

        if (!player) {
            if (room.players.length >= MAX_PLAYERS) return res.status(409).send("Room is full");
            if (room.players.some(p => p.name.toLowerCase() === username.toLowerCase())) {
                return res.status(409).send("That name is already in use");
            }
            const token = safeEqual(presentedToken, room.hostToken) ? room.hostToken : randomToken();
            player = { id: randomToken(12), name: username, token };
            room.players.push(player);
            setStoryToken(res, code, token, publicOrigin(req).startsWith('https://'));
            room.lastActivity = Date.now();
            io.to(code).emit('player-joined', room.players.map(({ name }) => ({ name })));
        }

        if (room.state === "active") {
            if (room.progress && room.progress[player.id] !== room.currentTurn) {
                return res.redirect(`/games/story/${code}/write?turn=${room.currentTurn}`);
            }
            return res.render("storyGame/wait", {
                code,
                turn: room.currentTurn,
                message: "Please wait...",
                turnStatus: turnSubmissionStatus(room),
                canUnsubmit: true,
                layout: "storyGame"
            });
        }
        if (room.state === 'reading') {
            return res.redirect(`/games/story/${code}/reading`);
        }
        if (room.state === 'finished') {
            return res.redirect(`/games/story/${code}/results`);
        }

        res.render("storyGame/lobby", {
            code,
            room: publicRoom(room),
            username,
            joinUrl: `${publicOrigin(req)}/games/story/${code}`,
            layout: "storyGame"
        });

    },

    reading: (req, res) => {
        const code = req.params.code.toUpperCase();
        const room = rooms[code];
        const participant = room && getAuthenticatedPlayer(req, room, code);

        if (!room || room.state !== "reading") return res.status(404).render('404');

        const now = Date.now();
        const elapsed = Math.floor((now - (room.readingPhaseStartTime || now)) / 1000);
        const timeLeft = Math.max(0, (room.settings.readingPhaseTime || 0) - elapsed);
        const { voters, votes } = readingPhaseStatus(room);
        // Determine the next story this player will write for
        if (!participant) return res.status(403).send('Not a player');
        const playerIndex = room.players.findIndex(p => p.id === participant.id);
        if (playerIndex === -1) return res.status(404).render('404');
        const storyIndex = (playerIndex + room.currentTurn) % room.players.length;
        const story = room.stories[storyIndex];

        res.render("storyGame/read", {
            code,
            timeLeft,
            voters,
            votes,
            nextStoryIndex: storyIndex + 1,
            nextContent: story ? story.content : '',
            layout: "storyGame"
        });
    },

    voteReadingPhase: (req, res) => {
        const code = req.params.code.toUpperCase();
        const room = rooms[code];
        const io = req.app.get('io');

        if (!room || room.state !== "reading") return res.status(404).send("No reading phase");
        const player = getAuthenticatedPlayer(req, room, code);
        if (!player) return res.status(403).send("Not a player");

        if (!room.readingVotes) room.readingVotes = Object.create(null);
        room.readingVotes[player.id] = true;
        const { voters, votes } = readingPhaseStatus(room);
        io.to(code).emit("reading-phase-vote-update", { voters, votes });

        // End phase early if all have voted
        if (room.players.every(p => room.readingVotes[p.id])) {
            if (room.readingPhaseTimer) clearTimeout(room.readingPhaseTimer);
            room.state = "active";
            startTurn(room, code, io);
        }

        res.json({ voters, votes });
    },

    startGame: (req, res) => {
        const code = req.params.code.toUpperCase();
        const io = req.app.get('io');
        const room = rooms[code];
        if (!room) return res.status(404).render('404');
        const token = getStoryToken(req, code);
        if (!safeEqual(token, room.hostToken)) return res.status(403).send("Host authorization required");
        if (room.state !== 'waiting') return res.status(409).send("Game already started");
        if (room.players.length === 0) return res.status(409).send("At least one player is required");

        // Apply host settings
        room.settings.keepHistory = !!req.body.keepHistory;
        room.settings.enableReadingPhase = !!req.body.enableReadingPhase;
        room.settings.readingPhaseTime = Math.min(300, Math.max(5, parseInt(req.body.readingPhaseTime) || 30));
        room.settings.enableScotlandMode = !!req.body.enableScotlandMode;
        room.settings.enableMedievalMode = !!req.body.enableMedievalMode;
        const startingPrompt = !!req.body.startingPromptEnabled ? String(req.body.startingPrompt || '').slice(0, MAX_PROMPT_LENGTH) : "";

        // Init game state
        room.currentTurn = 0;
        room.bufferTime = 5000;
        room.stories = room.players.map(() => ({ authors: [], content: startingPrompt, history: room.settings.keepHistory ? [] : undefined }));
        room.state = "active";
        room.progress = Object.create(null);

        // lastCompletedTurn semantics: -1 means none completed yet; writable turn is lastCompletedTurn + 1
        room.players.forEach(player => {
            room.progress[player.id] = -1;
        });
        const submittedTime = parseInt(req.body.turnTime);
        const validatedTime = isNaN(submittedTime) ? 60 : Math.min(600, Math.max(10, submittedTime));
        room.settings.turnTime = validatedTime;
        room.turnLength = room.settings.turnTime * 1000;

        startTurn(room, code, io);

        res.redirect(`/games/story/${code}`);
    },

    writeTurn: (req, res) => {
        const code = req.params.code.toUpperCase();
        const requestedTurn = parseInt(req.query.turn);

        const room = rooms[code];
        if (!room || room.state !== "active") return res.status(404).render('404');

        const player = getAuthenticatedPlayer(req, room, code);
        if (!player) return res.status(403).send('Not a player');
        const playerIndex = room.players.findIndex(p => p.id === player.id);
        if (playerIndex === -1) return res.status(404).render('404');

        const lastCompletedTurn = room.progress[player.id];
        // If player somehow fell more than one turn behind, fast-forward them (missed submissions are auto-filled)
        if (lastCompletedTurn < room.currentTurn - 1) {
            room.progress[player.id] = room.currentTurn - 1;
        }

        // After potential fast-forward
        const authoritativeWritableTurn = room.progress[player.id] + 1;

        // Writable turn must be the room.currentTurn; otherwise redirect to server authoritative URL
        if (authoritativeWritableTurn !== room.currentTurn) {
            return res.status(302).redirect(`/games/story/${code}/write?turn=${room.currentTurn}`);
        }

        if (isNaN(requestedTurn) || requestedTurn !== room.currentTurn) {
            return res.status(302).redirect(`/games/story/${code}/write?turn=${room.currentTurn}`);
        }

        const storyIndex = (playerIndex + room.currentTurn) % room.players.length;
        const story = room.stories[storyIndex];

        const now = Date.now();
        const elapsed = now - room.turnStartTime;
        const timeLeft = Math.max(0, Math.floor((room.turnLength - elapsed) / 1000));

        const showGeneratePromptButton = room.currentTurn === 0 && (!story.content || !story.content.trim());

        res.render("storyGame/write", {
            code,
            storyIndex: storyIndex + 1,
            showGeneratePromptButton,
            previousContent: room.drafts[player.id] || story.content,
            timeLeft,
            editorAssets: true,
            layout: "storyGame",
            room: publicRoom(room),
            turnStatus: turnSubmissionStatus(room)
        });
    },


    submitTurn: (req, res) => {
        const code = req.params.code.toUpperCase();
        const { turn, content } = req.body;
        const room = rooms[code];
        if (!room || room.state !== "active") return res.status(404).render('404');
        const player = getAuthenticatedPlayer(req, room, code);
        if (!player) return res.status(403).send('Not a player');
        if (typeof content !== 'string' || !content.trim() || content.length > MAX_CONTENT_LENGTH) {
            return res.status(400).send('Story content must be between 1 and 20,000 characters');
        }

        const currentTurn = room.currentTurn; // active turn index
        if (parseInt(turn) !== currentTurn) {
            return res.status(403).send("Wrong turn");
        }

        room.submissions[player.id] = content;
        delete room.drafts[player.id];
        room.progress[player.id] = currentTurn; // mark this turn as completed
        room.lastActivity = Date.now();

        const turnStatus = turnSubmissionStatus(room);
        req.app.get('io').to(code).emit('turn-submission-update', turnStatus);

        const allSubmitted = room.players.every(candidate => room.progress[candidate.id] === currentTurn);
        if (allSubmitted) {
            if (room.turnTimer) clearTimeout(room.turnTimer);
            finishTurn(room, code, req.app.get('io'));

            let nextUrl;
            if (room.state === 'reading') {
                nextUrl = `/games/story/${code}/reading`;
            } else if (room.state === 'finished') {
                nextUrl = `/games/story/${code}/results`;
            } else {
                nextUrl = `/games/story/${code}/write?turn=${room.currentTurn}`;
            }

            return res.render('storyGame/wait', {
                code,
                turn: currentTurn,
                message: 'Loading...',
                nextUrl,
                layout: 'storyGame'
            });
        }

        // Player gets a waiting screen
        res.render("storyGame/wait", {
            code,
            turn: currentTurn,
            message: "Waiting for other players...",
            turnStatus,
            canUnsubmit: true,
            layout: "storyGame"
        });
    },

    unsubmitTurn: (req, res) => {
        const code = req.params.code.toUpperCase();
        const room = rooms[code];
        if (!room || room.state !== 'active') return res.status(409).send('This turn has already ended');

        const player = getAuthenticatedPlayer(req, room, code);
        if (!player) return res.status(403).send('Not a player');

        const currentTurn = room.currentTurn;
        if (parseInt(req.body.turn) !== currentTurn || room.progress[player.id] !== currentTurn) {
            return res.status(409).send('This submission can no longer be changed');
        }

        // Move the submission back to a draft so it no longer counts at turn end.
        room.drafts[player.id] = room.submissions[player.id];
        delete room.submissions[player.id];
        room.progress[player.id] = currentTurn - 1;
        room.lastActivity = Date.now();
        req.app.get('io').to(code).emit('turn-submission-update', turnSubmissionStatus(room));

        res.redirect(303, `/games/story/${code}/write?turn=${currentTurn}`);
    },

    results: (req, res) => {
        const code = req.params.code.toUpperCase();
        const room = rooms[code];
        if (!room || room.state !== "finished") return res.status(404).render('404');

        res.render("storyGame/results", {
            code,
            stories: room.stories,
            keepHistory: room.settings.keepHistory,
            votes: room.resultVotes || room.stories.map(() => ({ likes: [], dislikes: [] })),
            layout: "storyGame"
        });
    },

    // Record a like/dislike for a story on the results screen
    resultsVote: (req, res) => {
        const code = req.params.code.toUpperCase();
        const room = rooms[code];
        const io = req.app.get('io');
        if (!room || room.state !== "finished") return res.status(404).send("Voting unavailable");

        const { storyIndex, voteType } = req.body || {};
        const player = getAuthenticatedPlayer(req, room, code);
        if (!player) return res.status(403).send("Not a player");
        const username = player.name;
        const sIdx = parseInt(storyIndex);
        if (!Number.isInteger(sIdx) || sIdx < 0 || sIdx >= room.stories.length) {
            return res.status(400).send("Bad request");
        }

        if (!room.resultVotes) {
            room.resultVotes = room.stories.map(() => ({ likes: [], dislikes: [] }));
        }
        const bucket = room.resultVotes[sIdx];
        if (!bucket) return res.status(400).send("Invalid story");

        // Ensure arrays exist
        bucket.likes = Array.isArray(bucket.likes) ? bucket.likes : [];
        bucket.dislikes = Array.isArray(bucket.dislikes) ? bucket.dislikes : [];

        function remove(arr, name) {
            const i = arr.indexOf(name);
            if (i !== -1) arr.splice(i, 1);
        }

        if (voteType === 'like') {
            // Toggle like; mutually exclusive with dislike
            if (bucket.likes.includes(username)) {
                remove(bucket.likes, username);
            } else {
                remove(bucket.dislikes, username);
                bucket.likes.push(username);
            }
        } else if (voteType === 'dislike') {
            if (bucket.dislikes.includes(username)) {
                remove(bucket.dislikes, username);
            } else {
                remove(bucket.likes, username);
                bucket.dislikes.push(username);
            }
        } else {
            return res.status(400).send("Unknown vote type");
        }

        const payload = { storyIndex: sIdx, likes: bucket.likes, dislikes: bucket.dislikes };
        io.to(code).emit('results-vote-update', payload);
        res.json(payload);
    },

    getWritingPrompt: (req, res) => {
        res.json({ prompt: getWritingPrompt() });
    }
};
