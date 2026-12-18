import { Router } from 'express';
import { mayEdit, needs } from '../access.js';
import { pictureOf } from '../profile-pictures.js';
import { check, HttpError, id, oneOf, optional, text } from '../validate.js';
import { REACTION_KEYS } from '../../shared/reactions.js';

export const MAX_COMMENT = 4000;
export const MAX_QUOTE = 300;
export const MAX_COMMENTS = 500;
const KEEP_NOTIFICATIONS = 300;
const GONE = 'This comment is not there any more. Somebody deleted it, or its star.';
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The people of the crew that a comment names with @, without its writer. */
function mentioned(body, crew, authorId) {
  return crew.filter((member) => member.id !== authorId && member.name
    && new RegExp(`(^|[^\\p{L}\\p{N}_])@${escape(member.name)}(?![\\p{L}\\p{N}_])`, 'iu').test(body));
}

/** Comments on a star: threads with replies, about a heading or a piece of text. Editors write, the crew reads. */
export function commentRoutes({ db, tree, live, push, now }) {
  const router = Router({ mergeParams: true });
  const shape = `c.id, c.parent_id AS parentId, c.body, c.quote, c.heading, c.author_id AS authorId, u.display_name AS authorName, c.author_name AS nameThen,
    u.color AS authorColor, ${pictureOf('u')} AS authorPicture, c.created_at AS createdAt, c.edited_at AS editedAt, c.resolved_at AS resolvedAt, r.display_name AS resolvedBy`;
  const ofStar = db.prepare(`SELECT ${shape} FROM comments c LEFT JOIN users u ON u.id = c.author_id LEFT JOIN users r ON r.id = c.resolved_by
    WHERE c.star_id = ? AND c.galaxy_id = ? ORDER BY c.id`);
  const one = db.prepare(`SELECT ${shape}, c.star_id AS starId FROM comments c LEFT JOIN users u ON u.id = c.author_id
    LEFT JOIN users r ON r.id = c.resolved_by WHERE c.id = ? AND c.galaxy_id = ? AND c.star_id IN (SELECT id FROM stars WHERE galaxy_id = c.galaxy_id)`);
  const count = db.prepare('SELECT count(*) FROM comments WHERE star_id = ?').pluck();
  const insert = db.prepare(`INSERT INTO comments (galaxy_id, star_id, parent_id, body, quote, heading, author_id, created_at)
    VALUES (@galaxyId, @starId, @parentId, @body, @quote, @heading, @authorId, @at)`);
  const update = db.prepare('UPDATE comments SET body = ?, edited_at = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM comments WHERE id = ?');
  const resolve = db.prepare('UPDATE comments SET resolved_at = ?, resolved_by = ? WHERE id = ?');
  // Everybody who can open the galaxy, also through its cluster.
  const crewOf = db.prepare('SELECT DISTINCT u.id, u.display_name AS name FROM reach r JOIN users u ON u.id = r.user_id WHERE r.galaxy_id = ?');
  const notify = db.prepare(`INSERT INTO notifications (user_id, galaxy_id, kind, comment_id, actor_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`);
  const prune = db.prepare(`DELETE FROM notifications WHERE user_id = ? AND id NOT IN
    (SELECT id FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT ${KEEP_NOTIFICATIONS})`);

  // Somebody who left the galaxy has their initials: their picture is only for people who are somewhere together with them.
  // Somebody who wrote in the galaxy this one was made from, by a backup, is only a name.
  const person = (row, here) => (row.authorId === null ? row.nameThen && { id: null, name: row.nameThen, color: null, picture: null, isFromBackup: true } : { id: row.authorId, name: row.authorName, color: row.authorColor, picture: here.has(row.authorId) ? row.authorPicture : null });
  const reply = (row, userId, here) => ({ id: row.id, body: row.body, author: person(row, here), isYours: row.authorId === userId, createdAt: row.createdAt, editedAt: row.editedAt });
  const thread = (row, userId, here) => ({
    ...reply(row, userId, here), quote: row.quote, heading: row.heading, resolvedAt: row.resolvedAt, resolvedBy: row.resolvedBy, replies: [],
  });
  const idsIn = (galaxyId) => new Set(crewOf.all(galaxyId).map((member) => member.id));
  const comment = (req) => one.get(check(req.params, { comment: id }).comment, req.galaxy.id) ?? (() => { throw new HttpError(404, GONE); })();
  const changed = (galaxyId, star) => live.tell(galaxyId, { type: 'comments', star });

  /* Reactions: see src/shared/reactions.js. Whoever may comment may react, once with each. */
  const reactionsOnStar = db.prepare(`SELECT r.comment_id AS commentId, r.reaction, r.user_id AS userId, u.display_name AS name
    FROM comment_reactions r JOIN comments c ON c.id = r.comment_id JOIN users u ON u.id = r.user_id
    WHERE c.star_id = ? AND c.galaxy_id = ? ORDER BY r.created_at, u.display_name`);
  const react = db.prepare('INSERT OR IGNORE INTO comment_reactions (comment_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?)');
  const unreact = db.prepare('DELETE FROM comment_reactions WHERE comment_id = ? AND user_id = ? AND reaction = ?');
  /** Per comment, the reactions it has, in the order of the set: how many, whether one is yours, and the names of the others. */
  function reactionsOf(starId, galaxyId, userId) {
    const byComment = new Map();
    for (const row of reactionsOnStar.all(starId, galaxyId)) {
      if (!byComment.has(row.commentId)) byComment.set(row.commentId, new Map());
      const kinds = byComment.get(row.commentId);
      if (!kinds.has(row.reaction)) kinds.set(row.reaction, { key: row.reaction, count: 0, isYours: false, others: [] });
      const kind = kinds.get(row.reaction);
      kind.count += 1;
      if (row.userId === userId) kind.isYours = true;
      else kind.others.push(row.name);
    }
    return (commentId) => REACTION_KEYS.map((key) => byComment.get(commentId)?.get(key)).filter(Boolean);
  }
  const reaction = (req) => check(req.params, { reaction: oneOf(REACTION_KEYS, 'Choose one of the reactions.') }).reaction;
  for (const [method, write] of [['put', react], ['delete', unreact]]) {
    router[method]('/comments/:comment/reactions/:reaction', needs('editor'), (req, res) => {
      const found = comment(req);
      const key = reaction(req);
      if (method === 'put') write.run(found.id, req.user.id, key, now().toISOString());
      else write.run(found.id, req.user.id, key);
      changed(req.galaxy.id, found.starId);
      res.json({ reactions: reactionsOf(found.starId, req.galaxy.id, req.user.id)(found.id) });
    });
  }

  router.get('/stars/:id/comments', (req, res) => {
    const star = tree.getStar(req.galaxy.id, check(req.params, { id }).id).id;
    const threads = new Map();
    const here = idsIn(req.galaxy.id);
    const reactions = reactionsOf(star, req.galaxy.id, req.user.id);
    for (const row of ofStar.all(star, req.galaxy.id)) {
      if (row.parentId === null) threads.set(row.id, { ...thread(row, req.user.id, here), reactions: reactions(row.id) });
      else threads.get(row.parentId)?.replies.push({ ...reply(row, req.user.id, here), reactions: reactions(row.id) });
    }
    res.json({ threads: [...threads.values()] });
  });

  router.post('/stars/:id/comments', needs('editor'), (req, res) => {
    const star = tree.getStar(req.galaxy.id, check(req.params, { id }).id).id;
    const input = check(req.body, {
      body: text({ max: MAX_COMMENT, multiline: true, required: 'Write a comment.' }),
      quote: text({ max: MAX_QUOTE, multiline: true }),
      heading: text({ max: 200 }),
      parentId: optional(id),
    });
    let parent = null;
    if (input.parentId) {
      parent = one.get(input.parentId, req.galaxy.id);
      if (!parent || parent.starId !== star) throw new HttpError(404, GONE);
      if (parent.parentId !== null) throw new HttpError(400, 'Answer the thread itself, not a reply in it.');
    }
    if (count.get(star) >= MAX_COMMENTS) throw new HttpError(400, `A star can have at most ${MAX_COMMENTS} comments. Delete the ones that are done.`);
    const at = now().toISOString();
    const made = db.transaction(() => {
      const commentId = Number(insert.run({
        galaxyId: req.galaxy.id, starId: star, parentId: parent?.id ?? null, body: input.body,
        quote: parent ? null : input.quote, heading: parent ? null : input.heading, authorId: req.user.id, at,
      }).lastInsertRowid);
      // Who is named gets a mention; who started the thread hears about a reply.
      const told = new Map(mentioned(input.body, crewOf.all(req.galaxy.id), req.user.id).map((member) => [member.id, 'mention']));
      if (parent && parent.authorId !== null && parent.authorId !== req.user.id && !told.has(parent.authorId)) told.set(parent.authorId, 'reply');
      for (const [userId, kind] of told) {
        notify.run(userId, req.galaxy.id, kind, commentId, req.user.id, at);
        prune.run(userId, userId);
      }
      return { commentId, told: [...told.keys()] };
    })();
    changed(req.galaxy.id, star);
    made.told.forEach((userId) => {
      live.tellUser(userId, { type: 'inbox' });
      // Browsers with notifications on, which can be closed. Nobody waits for the push services.
      push.tell(userId).catch((error) => console.warn(`A notification was not sent: ${error.message}`));
    });
    res.status(201).json({ comment: reply(one.get(made.commentId, req.galaxy.id), req.user.id, idsIn(req.galaxy.id)) });
  });

  router.put('/comments/:comment', needs('editor'), (req, res) => {
    const found = comment(req);
    if (found.authorId !== req.user.id) throw new HttpError(403, 'Only who wrote a comment can change it.');
    const { body } = check(req.body, { body: text({ max: MAX_COMMENT, multiline: true, required: 'Write a comment.' }) });
    update.run(body, now().toISOString(), found.id);
    changed(req.galaxy.id, found.starId);
    res.json({ comment: reply(one.get(found.id, req.galaxy.id), req.user.id, idsIn(req.galaxy.id)) });
  });

  router.delete('/comments/:comment', (req, res) => {
    const found = comment(req);
    const isOwn = found.authorId === req.user.id && mayEdit(req.galaxy.role);
    if (!isOwn && req.galaxy.role !== 'owner') throw new HttpError(403, 'Only who wrote a comment, or an owner, can delete it.');
    remove.run(found.id);
    changed(req.galaxy.id, found.starId);
    res.status(204).end();
  });

  for (const [action, isResolved] of [['resolve', true], ['reopen', false]]) {
    router.post(`/comments/:comment/${action}`, needs('editor'), (req, res) => {
      const found = comment(req);
      if (found.parentId !== null) throw new HttpError(400, 'A thread is resolved as a whole.');
      resolve.run(isResolved ? now().toISOString() : null, isResolved ? req.user.id : null, found.id);
      changed(req.galaxy.id, found.starId);
      res.json({ comment: thread(one.get(found.id, req.galaxy.id), req.user.id, idsIn(req.galaxy.id)) });
    });
  }

  return router;
}

/** Everybody's own inbox: mentions and replies, from the galaxies they are in. No email, ever. */
// Only about galaxies this person can still open.
const CAN_OPEN = 'EXISTS (SELECT 1 FROM reach r WHERE r.galaxy_id = n.galaxy_id AND r.user_id = n.user_id)';

export function inboxRoutes({ db, reminders }) {
  const router = Router();
  const list = db.prepare(`SELECT n.id, n.kind, n.read_at AS readAt, n.created_at AS createdAt, a.display_name AS actor,
      g.id AS galaxyId, g.name AS galaxyName, s.id AS starId, s.title AS starTitle, c.id AS commentId, c.body
    FROM notifications n
    JOIN galaxies g ON g.id = n.galaxy_id
    JOIN comments c ON c.id = n.comment_id
    LEFT JOIN stars s ON s.id = c.star_id AND s.galaxy_id = c.galaxy_id
    LEFT JOIN users a ON a.id = n.actor_id
    WHERE n.user_id = ? AND ${CAN_OPEN} ORDER BY n.id DESC LIMIT 100`);
  const unread = db.prepare(`SELECT count(*) FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND ${CAN_OPEN}`).pluck();
  const readOne = db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL');
  const readAll = db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL');

  router.get('/inbox', (req, res) => {
    const { today, reminders: due, unread: unreadTasks } = reminders.list(req.user);
    res.json({
      today,
      // Tasks this person is reminded of. They are worked out each time, and go when the task is done.
      reminders: due,
      notifications: list.all(req.user.id).map((row) => ({
        id: row.id,
        kind: row.kind,
        read: row.readAt !== null,
        createdAt: row.createdAt,
        actor: row.actor ?? null,
        galaxy: { id: row.galaxyId, name: row.galaxyName },
        // A star in Wreckage has no page to go to.
        star: row.starId === null ? null : { id: row.starId, title: row.starTitle },
        comment: row.commentId,
        excerpt: row.body.length > 200 ? `${row.body.slice(0, 199)}…` : row.body,
      })),
      unread: unread.get(req.user.id) + unreadTasks,
    });
  });

  router.get('/inbox/count', (req, res) => res.json({ unread: unread.get(req.user.id) + reminders.unread(req.user) }));

  router.post('/inbox/read', (req, res) => {
    const at = new Date().toISOString();
    if (req.body?.all === true) {
      readAll.run(at, req.user.id);
      reminders.read(req.user);
    } else {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 100) : [];
      for (const one of ids) if (Number.isSafeInteger(one) && one > 0) readOne.run(at, one, req.user.id);
      const seen = Array.isArray(req.body?.reminders) ? req.body.reminders.slice(0, 200).filter((one) => one && typeof one === 'object') : [];
      if (seen.length) reminders.read(req.user, seen);
    }
    res.status(204).end();
  });

  return router;
}
