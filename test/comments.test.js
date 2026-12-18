import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewed } from './helpers.js';
import { connect } from './live-client.js';

async function started(t) {
  const crew = await crewed(t);
  const ownerId = crew.db.prepare("SELECT id FROM users WHERE email = 'owner@example.com'").pluck().get();
  const [titan] = crew.tree.addAll(crew.galaxy, ownerId, [{ path: [], title: 'Titan', body: '# Lakes\n\nMethane lakes near the poles.\n\n# Haze\n\nOrange haze.' }]);
  return { ...crew, titan, on: `${crew.at}/stars/${titan}/comments` };
}

test('editors comment on a heading or a piece of text, and the crew reads along', async (t) => {
  const { editor, viewer, outsider, on, elsewhere, titan } = await started(t);
  const made = await editor.post(on, { body: 'Which lakes?', quote: 'Methane lakes', heading: 'Lakes' });
  assert.equal(made.status, 201);
  assert.equal(made.body.comment.body, 'Which lakes?');

  const { threads } = (await viewer.get(on)).body;
  assert.equal(threads.length, 1);
  assert.deepEqual({ ...threads[0], id: 0, createdAt: 0 }, {
    id: 0, createdAt: 0, body: 'Which lakes?', quote: 'Methane lakes', heading: 'Lakes', author: threads[0].author,
    editedAt: null, resolvedAt: null, resolvedBy: null, replies: [], isYours: false, reactions: [],
  });
  assert.equal(threads[0].author.name, 'editor');

  assert.equal((await viewer.post(on, { body: 'Me too' })).status, 403);
  assert.equal((await outsider.get(on)).status, 404);
  assert.equal((await outsider.get(`/api/galaxies/${elsewhere}/stars/${titan}/comments`)).status, 404);
  assert.equal((await editor.post(on, { body: '   ' })).status, 400);
  assert.equal((await editor.post(on, { body: 'x'.repeat(4001) })).status, 400);
  assert.equal((await editor.post(on, { body: 'ok', quote: 'q'.repeat(301) })).status, 400);
});

test('a thread has replies, and is resolved and opened again', async (t) => {
  const { owner, editor, viewer, at, on } = await started(t);
  const thread = (await editor.post(on, { body: 'Is this right?' })).body.comment.id;
  const reply = await owner.post(on, { body: 'Yes', parentId: thread });
  assert.equal(reply.status, 201);
  assert.equal((await owner.post(on, { body: 'Deeper', parentId: reply.body.comment.id })).status, 400, 'a reply to a reply is a reply to the thread');

  assert.equal((await viewer.post(`${at}/comments/${thread}/resolve`)).status, 403);
  assert.equal((await editor.post(`${at}/comments/${thread}/resolve`)).status, 200);
  let [shown] = (await viewer.get(on)).body.threads;
  assert.ok(shown.resolvedAt);
  assert.equal(shown.resolvedBy, 'editor');
  assert.deepEqual(shown.replies.map((one) => one.body), ['Yes']);
  assert.equal((await editor.post(`${at}/comments/${reply.body.comment.id}/resolve`)).status, 400);

  assert.equal((await owner.post(`${at}/comments/${thread}/reopen`)).status, 200);
  [shown] = (await viewer.get(on)).body.threads;
  assert.equal(shown.resolvedAt, null);
});

test('people change their own comments; owners can delete any', async (t) => {
  const { owner, editor, at, on } = await started(t);
  const thread = (await editor.post(on, { body: 'First' })).body.comment.id;
  const reply = (await owner.post(on, { body: 'Reply', parentId: thread })).body.comment.id;

  assert.equal((await owner.put(`${at}/comments/${thread}`, { body: 'Not mine' })).status, 403);
  const edited = await editor.put(`${at}/comments/${thread}`, { body: 'First, better' });
  assert.equal(edited.status, 200);
  assert.ok(edited.body.comment.editedAt);
  assert.equal((await editor.del(`${at}/comments/${reply}`)).status, 403);
  assert.equal((await owner.del(`${at}/comments/${thread}`)).status, 204);
  assert.deepEqual((await editor.get(on)).body.threads, [], 'the replies go with the thread');
  assert.equal((await editor.del(`${at}/comments/${thread}`)).status, 404);
});

test('a mention and a reply reach the inbox, and nobody else’s', async (t) => {
  const { owner, editor, viewer, outsider, galaxy, on } = await started(t);
  const { today, ...thread } = (await viewer.get('/api/inbox')).body;
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(thread, { reminders: [], notifications: [], unread: 0 });

  const first = (await editor.post(on, { body: '@viewer and @Owner, look. @outsider cannot. @editor is me.' })).body.comment.id;
  await owner.post(on, { body: 'Seen', parentId: first });

  const inbox = (await viewer.get('/api/inbox')).body;
  assert.equal(inbox.unread, 1);
  assert.equal(inbox.notifications[0].kind, 'mention');
  assert.equal(inbox.notifications[0].actor, 'editor');
  assert.deepEqual(inbox.notifications[0].galaxy, { id: galaxy, name: 'Secret galaxy' });
  assert.equal(inbox.notifications[0].star.title, 'Titan');
  assert.match(inbox.notifications[0].excerpt, /^@viewer and @Owner/);

  assert.deepEqual((await owner.get('/api/inbox')).body.notifications.map((one) => one.kind), ['mention']);
  assert.deepEqual((await editor.get('/api/inbox')).body.notifications.map((one) => one.kind), ['reply'], 'a reply tells who started the thread');
  assert.equal((await outsider.get('/api/inbox/count')).body.unread, 0);

  assert.equal((await viewer.post('/api/inbox/read', { ids: [inbox.notifications[0].id] })).status, 204);
  assert.equal((await viewer.get('/api/inbox/count')).body.unread, 0);
  await editor.post(on, { body: 'Again @viewer' });
  assert.equal((await viewer.get('/api/inbox/count')).body.unread, 1);
  assert.equal((await viewer.post('/api/inbox/read', { all: true })).status, 204);
  assert.equal((await viewer.get('/api/inbox/count')).body.unread, 0);
  // Somebody else's notification cannot be marked.
  const ownersFirst = (await owner.get('/api/inbox')).body.notifications[0].id;
  await viewer.post('/api/inbox/read', { ids: [ownersFirst] });
  assert.equal((await owner.get('/api/inbox/count')).body.unread, 1);
});

test('who has the galaxy open hears about comments, and the mentioned person about their inbox', async (t) => {
  const { base, editor, viewer, galaxy, on, titan } = await started(t);
  const tab = await connect(base, viewer, galaxy);
  await editor.post(on, { body: 'Hello @viewer' });
  await tab.until(() => tab.messages.some((message) => message.type === 'comments' && message.star === titan), 'the comments message');
  await tab.until(() => tab.last('inbox'), 'the inbox message');
});

test('whoever may comment reacts, once with each of the set, and the crew sees who', async (t) => {
  const { owner, editor, viewer, db, on, at } = await started(t);
  const { id } = (await editor.post(on, { body: 'Lakes of methane!' })).body.comment;
  const reply = (await owner.post(on, { body: 'Yes', parentId: id })).body.comment.id;
  const to = (comment, key) => `${at}/comments/${comment}/reactions/${key}`;

  assert.equal((await viewer.put(to(id, 'heart'))).status, 403);
  assert.equal((await editor.put(to(id, 'thumbs-down'))).status, 400);
  assert.equal((await editor.put(to(999_999, 'heart'))).status, 404);
  const given = await editor.put(to(id, 'heart'));
  assert.deepEqual(given.body.reactions, [{ key: 'heart', count: 1, isYours: true, others: [] }]);
  // Twice is once.
  await editor.put(to(id, 'heart'));
  await owner.put(to(id, 'heart'));
  await owner.put(to(id, 'thumbs-up'));
  await owner.put(to(reply, 'party'));

  const [thread] = (await viewer.get(on)).body.threads;
  // In the order of the set, not of when they came.
  assert.deepEqual(thread.reactions, [
    { key: 'thumbs-up', count: 1, isYours: false, others: ['owner'] },
    { key: 'heart', count: 2, isYours: false, others: ['editor', 'owner'] },
  ]);
  assert.deepEqual(thread.replies[0].reactions, [{ key: 'party', count: 1, isYours: false, others: ['owner'] }]);

  assert.deepEqual((await editor.del(to(id, 'heart'))).body.reactions, [
    { key: 'thumbs-up', count: 1, isYours: false, others: ['owner'] },
    { key: 'heart', count: 1, isYours: false, others: ['owner'] },
  ]);
  // They go with their comment.
  await owner.del(`${at}/comments/${id}`);
  assert.equal(db.prepare('SELECT count(*) FROM comment_reactions').pluck().get(), 0);
});

test('a person who left the galaxy no longer sees its notifications', async (t) => {
  const { owner, editor, viewer, at, on, db } = await started(t);
  await editor.post(on, { body: '@viewer here' });
  const viewerId = db.prepare("SELECT id FROM users WHERE email = 'viewer@example.com'").pluck().get();
  assert.equal((await owner.del(`${at}/crew/${viewerId}`)).status, 204);
  const { notifications, unread } = (await viewer.get('/api/inbox')).body;
  assert.deepEqual({ notifications, unread }, { notifications: [], unread: 0 });
});

test('comments wait with their star in Wreckage, and go when it is deleted for good', async (t) => {
  const { owner, editor, viewer, at, on, titan, db } = await started(t);
  await editor.post(on, { body: 'About @viewer' });
  await owner.del(`${at}/stars/${titan}`);
  assert.equal((await editor.get(on)).status, 404);
  const [note] = (await viewer.get('/api/inbox')).body.notifications;
  assert.equal(note.star, null, 'a star in Wreckage is not linked');

  const [wreck] = (await owner.get(`${at}/wreckage`)).body.wrecks;
  await owner.post(`${at}/wreckage/${wreck.id}/restore`);
  assert.equal((await editor.get(on)).body.threads.length, 1);

  await owner.del(`${at}/stars/${titan}`);
  const [again] = (await owner.get(`${at}/wreckage`)).body.wrecks;
  await owner.del(`${at}/wreckage/${again.id}`);
  assert.equal(db.prepare('SELECT count(*) FROM comments').pluck().get(), 0);
  assert.equal(db.prepare('SELECT count(*) FROM notifications').pluck().get(), 0);
});
