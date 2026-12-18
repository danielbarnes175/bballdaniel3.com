(function () {
    const page = document.querySelector('[data-story-page="wait"]');
    if (!page) return;

    const code = page.dataset.storyCode;
    const submittedTurn = Number(page.dataset.storyTurn);
    const nextUrl = page.dataset.nextUrl;
    const loadingStartedAt = Date.now();
    const minimumLoadingTime = 700;

    function continueAfterLoading(url) {
        const elapsed = Date.now() - loadingStartedAt;
        const timeout = window.setTimeout(() => {
            if (window.swup) {
                window.swup.navigate(url);
            } else {
                window.location.href = url;
            }
        }, Math.max(0, minimumLoadingTime - elapsed));
        StoryGameSocket.onCleanup(() => window.clearTimeout(timeout));
    }

    const socket = StoryGameSocket.connect({
        code,
        page: 'wait',
        turn: submittedTurn,
        navigate: continueAfterLoading
    });

    if (nextUrl) {
        const timeout = window.setTimeout(() => continueAfterLoading(nextUrl), minimumLoadingTime);
        StoryGameSocket.onCleanup(() => window.clearTimeout(timeout));
    }

    if (document.getElementById('submission-status-list')) {
        socket.on('turn-submission-update', updateSubmissionStatus);
    }
})();
