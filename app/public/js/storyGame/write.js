(function initializeWritePage() {
    const page = document.querySelector('[data-story-page="write"]');
    if (!page) return;
    if (!window.EasyMDE || !window.DOMPurify) {
        window.setTimeout(initializeWritePage, 10);
        return;
    }

    const code = page.dataset.storyCode;
    const displayedTurn = Number(page.dataset.storyTurn);
    const scotlandMode = page.dataset.scotlandMode === 'true';
    const socket = StoryGameSocket.connect({ code, page: 'write', turn: displayedTurn });
    const form = document.getElementById('writeForm');
    const contentField = form.elements.content;
    const submitButtons = document.querySelectorAll('.submit-turn-button');
    const timer = document.getElementById('timer');
    const mobileTimer = document.getElementById('timer2');
    const maxContentLength = 20000;

    if (scotlandMode) {
        document.body.classList.add('scotland-mode');
        form.addEventListener('click', () => {
            document.getElementById('bagpipe-audio').play().catch(() => {});
        }, { once: true });
    }

    const easyMDE = new EasyMDE({
        element: document.querySelector('.story-textarea'),
        autoDownloadFontAwesome: false,
        toolbar: ['bold', 'italic', '|', 'preview'],
        status: ['lines', 'words'],
        spellChecker: false,
        renderingConfig: {
            sanitizerFunction: renderedHTML => DOMPurify.sanitize(renderedHTML, {
                ADD_TAGS: ['img', 'h1', 'h2', 'span'],
                ADD_ATTR: ['alt', 'title']
            })
        }
    });

    easyMDE.codemirror.on('beforeChange', (editor, change) => {
        const currentLength = editor.getValue().length;
        const replacedLength = editor.indexFromPos(change.to) - editor.indexFromPos(change.from);
        const insertedLength = change.text.join('\n').length;
        if (currentLength - replacedLength + insertedLength > maxContentLength && insertedLength > replacedLength) {
            change.cancel();
        }
    });

    form.addEventListener('submit', event => {
        const content = easyMDE.value();
        contentField.value = content;
        if (!content.trim()) {
            event.preventDefault();
            easyMDE.codemirror.focus();
            return;
        }

        submitButtons.forEach(button => {
            button.disabled = true;
            button.textContent = 'Submitting...';
        });

        if (window.swup) {
            event.preventDefault();
            const body = new URLSearchParams(new FormData(form));
            body.set('content', content);
            window.swup.navigate(form.action, {
                method: 'POST',
                body,
                cache: { read: false, write: true }
            }, { el: form, event });
        }
    });

    let time = Number(timer.textContent);
    const countdown = window.setInterval(() => {
        time = Math.max(0, time - 1);
        timer.textContent = time;
        mobileTimer.textContent = time;
        if (time === 0) {
            window.clearInterval(countdown);
            form.requestSubmit();
        }
    }, 1000);

    StoryGameSocket.onCleanup(() => {
        window.clearInterval(countdown);
        easyMDE.toTextArea();
    });

    socket.on('turn-submission-update', updateSubmissionStatus);

    document.getElementById('generatePromptBtn')?.addEventListener('click', async () => {
        try {
            const response = await fetch('/api/getWritingPrompt');
            if (!response.ok) throw new Error('Unable to generate prompt');
            const data = await response.json();
            easyMDE.value(data.prompt);
        } catch (error) {
            console.error(error);
        }
    });
})();
