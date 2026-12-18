(function () {
    const page = document.querySelector('[data-story-page="read"]');
    if (!page) return;

    const code = page.dataset.storyCode;
    const socket = StoryGameSocket.connect({ code, page: 'read' });
    const timer = document.getElementById('timer');
    const voteButton = document.getElementById('vote-btn');
    let time = Number(timer.textContent);

    const countdown = window.setInterval(() => {
        time = Math.max(0, time - 1);
        timer.textContent = time;
        if (time === 0) window.clearInterval(countdown);
    }, 1000);
    StoryGameSocket.onCleanup(() => window.clearInterval(countdown));

    voteButton.addEventListener('click', async () => {
        try {
            const response = await fetch(`/games/story/${code}/reading/vote`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            });
            if (!response.ok) throw new Error('Unable to record ready vote');
            voteButton.disabled = true;
        } catch (error) {
            console.error(error);
        }
    });

    socket.on('reading-phase-vote-update', ({ votes }) => {
        document.querySelectorAll('#vote-list li').forEach(item => {
            const status = item.querySelector('.status');
            const isReady = votes.includes(item.dataset.name);
            status.textContent = isReady ? 'Ready' : 'Reading';
            status.classList.toggle('is-ready', isReady);
        });
    });
})();
