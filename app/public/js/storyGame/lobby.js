(function () {
    const page = document.querySelector('[data-story-page="lobby"]');
    if (!page) return;

    const code = page.dataset.storyCode;
    const socket = StoryGameSocket.connect({ code, page: 'lobby' });
    socket.on('player-joined', players => {
        const list = document.getElementById('player-list');
        const count = document.getElementById('player-count');
        list.replaceChildren(...players.map(player => {
            const item = document.createElement('li');
            const avatar = document.createElement('span');
            const name = document.createElement('span');
            avatar.className = 'story-player-avatar';
            avatar.setAttribute('aria-hidden', 'true');
            name.textContent = player.name;
            item.append(avatar, name);
            return item;
        }));
        count.textContent = `${players.length} / 12`;
    });

    const checkbox = document.getElementById('startingPromptEnabled');
    const container = document.getElementById('startingPromptContainer');
    const generateButton = document.getElementById('generatePromptBtn');
    const prompt = document.getElementById('startingPrompt');
    const copyButton = document.getElementById('copyLobbyLink');
    const lobbyLink = document.getElementById('lobby-link');
    const copyFeedback = document.getElementById('copyLobbyFeedback');

    checkbox?.addEventListener('change', () => {
        container.hidden = !checkbox.checked;
    });

    generateButton?.addEventListener('click', async () => {
        generateButton.disabled = true;
        generateButton.textContent = 'Generating...';
        try {
            const response = await fetch('/api/getWritingPrompt');
            if (!response.ok) throw new Error('Failed to generate prompt');
            const data = await response.json();
            prompt.value = data.prompt;
        } catch (error) {
            console.error(error);
            alert('Unable to generate a prompt right now.');
        } finally {
            generateButton.disabled = false;
            generateButton.textContent = 'Generate Prompt';
        }
    });

    copyButton.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(lobbyLink.value);
        } catch (error) {
            lobbyLink.select();
            document.execCommand('copy');
        }
        copyFeedback.textContent = 'Invite link copied.';
        copyButton.textContent = 'Copied!';
        window.setTimeout(() => {
            copyButton.textContent = 'Copy Link';
            copyFeedback.textContent = '';
        }, 2000);
    });
})();
