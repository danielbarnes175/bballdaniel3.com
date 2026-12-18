(function () {
    const page = document.querySelector('[data-story-page="results"]');
    if (!page) return;

    const code = page.dataset.storyCode;
    const socket = StoryGameSocket.connect({ code, page: 'results' });

    document.querySelectorAll('.story-card').forEach(card => {
        const historyData = card.querySelector('.story-history');
        if (!historyData) return;

        let history = [];
        try {
            history = JSON.parse(historyData.textContent || '[]').sort((a, b) => a.turn - b.turn);
        } catch (error) {
            console.error(error);
        }

        const content = card.querySelector('.story-content');
        const status = card.querySelector('.hist-status');
        const previous = card.querySelector('.hist-prev');
        const next = card.querySelector('.hist-next');
        const finalHtml = content.innerHTML;
        let index = history.length;

        function renderHistory() {
            if (index === history.length) {
                content.innerHTML = finalHtml;
                status.textContent = `Final (${history.length} / ${history.length} turns)`;
            } else {
                const entry = history[index];
                content.innerHTML = entry.html;
                status.textContent = `After Turn ${entry.turn + 1} by ${entry.author} (${index + 1} / ${history.length})`;
            }
            previous.disabled = index === 0;
            next.disabled = index === history.length;
        }

        previous.addEventListener('click', () => {
            if (index > 0) {
                index--;
                renderHistory();
            }
        });
        next.addEventListener('click', () => {
            if (index < history.length) {
                index++;
                renderHistory();
            }
        });
        renderHistory();
    });

    const wrapper = document.querySelector('.carousel-wrapper');
    const track = document.querySelector('.carousel-track');
    const cards = document.querySelectorAll('.story-card');
    const previousButtons = [document.querySelector('.prev-btn'), document.querySelector('.prev-btn-bottom')];
    const nextButtons = [document.querySelector('.next-btn'), document.querySelector('.next-btn-bottom')];
    const counters = [document.querySelector('.current-story'), document.querySelector('.current-story-bottom')];
    let currentSlide = 0;

    function updateHeight() {
        const card = cards[currentSlide];
        if (!card) return;
        wrapper.style.height = 'auto';
        requestAnimationFrame(() => {
            wrapper.style.height = `${card.offsetHeight}px`;
        });
    }

    function updateCarousel() {
        track.style.transform = `translateX(-${currentSlide * 100}%)`;
        counters.forEach(counter => { if (counter) counter.textContent = currentSlide + 1; });
        previousButtons.forEach(button => { if (button) button.disabled = currentSlide === 0; });
        nextButtons.forEach(button => { if (button) button.disabled = currentSlide === cards.length - 1; });
        updateHeight();
    }

    function moveSlide(change) {
        const nextSlide = Math.max(0, Math.min(currentSlide + change, cards.length - 1));
        if (nextSlide === currentSlide) return;
        currentSlide = nextSlide;
        updateCarousel();
        document.querySelector('.carousel-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    previousButtons.forEach(button => button?.addEventListener('click', () => moveSlide(-1)));
    nextButtons.forEach(button => button?.addEventListener('click', () => moveSlide(1)));

    const handleKeydown = event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        moveSlide(event.key === 'ArrowLeft' ? -1 : 1);
    };
    document.addEventListener('keydown', handleKeydown);

    let touchStart;
    track.addEventListener('touchstart', event => { touchStart = event.touches[0].clientX; });
    track.addEventListener('touchend', event => {
        if (!Number.isFinite(touchStart)) return;
        const distance = touchStart - event.changedTouches[0].clientX;
        if (Math.abs(distance) > 50) moveSlide(distance > 0 ? 1 : -1);
        touchStart = undefined;
    });

    let resizeTimeout;
    const handleResize = () => {
        window.clearTimeout(resizeTimeout);
        resizeTimeout = window.setTimeout(updateHeight, 100);
    };
    window.addEventListener('resize', handleResize);
    StoryGameSocket.onCleanup(() => {
        document.removeEventListener('keydown', handleKeydown);
        window.removeEventListener('resize', handleResize);
        window.clearTimeout(resizeTimeout);
    });
    updateCarousel();

    const votePanels = new Map();
    document.querySelectorAll('.vote-section').forEach(panel => {
        const storyIndex = Number(panel.dataset.story);
        const likes = panel.querySelector('.likes-list');
        const dislikes = panel.querySelector('.dislikes-list');
        const likesCount = panel.querySelector('.likes-count');
        const dislikesCount = panel.querySelector('.dislikes-count');

        function updateVote(payload) {
            const likeNames = payload.likes || [];
            const dislikeNames = payload.dislikes || [];
            likes.textContent = likeNames.join(', ');
            dislikes.textContent = dislikeNames.join(', ');
            likesCount.textContent = likeNames.length;
            dislikesCount.textContent = dislikeNames.length;
            updateHeight();
        }

        try {
            updateVote(JSON.parse(panel.querySelector('.story-votes')?.textContent || '{}'));
        } catch (error) {
            updateVote({ likes: [], dislikes: [] });
        }
        votePanels.set(storyIndex, updateVote);

        async function sendVote(voteType) {
            try {
                const response = await fetch(`/games/story/${code}/results/vote`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ storyIndex, voteType })
                });
                if (!response.ok) return;
                updateVote(await response.json());
            } catch (error) {
                console.error(error);
            }
        }

        panel.querySelector('.btn-like')?.addEventListener('click', () => sendVote('like'));
        panel.querySelector('.btn-dislike')?.addEventListener('click', () => sendVote('dislike'));
    });

    socket.on('results-vote-update', payload => {
        votePanels.get(payload?.storyIndex)?.(payload);
    });
})();
