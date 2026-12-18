window.updateSubmissionStatus = function (players) {
    const list = document.getElementById('submission-status-list');
    if (!list || !Array.isArray(players)) return;

    list.replaceChildren(...players.map(player => {
        const item = document.createElement('li');
        const name = document.createElement('span');
        const avatar = document.createElement('span');
        const status = document.createElement('span');

        name.className = 'submission-player-name';
        avatar.className = 'submission-avatar';
        avatar.setAttribute('aria-hidden', 'true');
        name.append(avatar, document.createTextNode(player.name));
        status.className = `submission-state${player.submitted ? ' is-submitted' : ''}`;
        status.textContent = player.submitted ? 'Submitted' : 'Writing';
        item.append(name, status);
        return item;
    }));
};
