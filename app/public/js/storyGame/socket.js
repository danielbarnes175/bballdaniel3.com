(function () {
    let activeSocket = null;
    let cleanupTasks = [];

    function storyUrl(code, state, turn) {
        const base = `/games/story/${encodeURIComponent(code)}`;
        if (state === 'active') return `${base}/write?turn=${turn}`;
        if (state === 'reading') return `${base}/reading`;
        if (state === 'finished') return `${base}/results`;
        return base;
    }

    function navigateTo(url) {
        if (window.swup) {
            window.swup.navigate(url);
        } else {
            window.location.href = url;
        }
    }

    function disconnect() {
        if (activeSocket) {
            activeSocket.disconnect();
            activeSocket = null;
        }
        cleanupTasks.splice(0).forEach(task => task());
    }

    function onCleanup(task) {
        cleanupTasks.push(task);
    }

    function connect({ code, page, turn, navigate = navigateTo }) {
        if (activeSocket) activeSocket.disconnect();
        const socket = window.io();
        activeSocket = socket;
        const goToState = (state, serverTurn) => {
            const shouldOpenActiveTurn = page === 'lobby'
                || page === 'read'
                || (page === 'write' && serverTurn !== turn)
                || (page === 'wait' && serverTurn > turn);
            if (state === 'active' && shouldOpenActiveTurn) {
                navigate(storyUrl(code, state, serverTurn));
            } else if (state === 'reading' && page !== 'read') {
                navigate(storyUrl(code, state, serverTurn));
            } else if (state === 'finished' && page !== 'results') {
                navigate(storyUrl(code, state, serverTurn));
            }
        };

        socket.on('connect', () => socket.emit('join-room', code));
        socket.on('room-state', ({ state, turn: serverTurn }) => goToState(state, serverTurn));
        socket.on('start-turn', ({ turn: serverTurn }) => goToState('active', serverTurn));
        socket.on('start-reading-phase', ({ turn: serverTurn }) => goToState('reading', serverTurn));
        socket.on('game-finished', () => goToState('finished'));
        return socket;
    }

    window.StoryGameSocket = { connect, disconnect, onCleanup };
})();
