const test = require('node:test');
const assert = require('node:assert/strict');

const {
    publicRoom,
    readingPhaseStatus,
    turnSubmissionStatus
} = require('../app/services/storyGameService');

function makeRoom() {
    return {
        currentTurn: 1,
        host: 'Host',
        players: [
            { id: 'one', name: 'Host', token: 'private-one' },
            { id: 'two', name: 'Guest', token: 'private-two' }
        ],
        progress: { one: 1, two: 0 },
        readingVotes: { two: true },
        settings: { turnTime: 60 }
    };
}

test('story game public room omits private player state', () => {
    const room = makeRoom();

    assert.deepEqual(publicRoom(room), {
        currentTurn: 1,
        host: 'Host',
        players: [{ name: 'Host' }, { name: 'Guest' }],
        settings: room.settings
    });
});

test('story game status formatters derive submission and reading state', () => {
    const room = makeRoom();

    assert.deepEqual(turnSubmissionStatus(room), [
        { name: 'Host', submitted: true },
        { name: 'Guest', submitted: false }
    ]);
    assert.deepEqual(readingPhaseStatus(room), {
        voters: ['Host', 'Guest'],
        votes: ['Guest']
    });
});
