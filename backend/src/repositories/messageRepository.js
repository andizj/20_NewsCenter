const { pool } = require("../db");

// Reusable SELECT columns for messages with author name and aggregated tags
const MESSAGE_COLUMNS = `
  m.id,
  m.author_id    AS "authorId",
  u.display_name AS "authorName",
  m.target_role  AS "targetRole",
  m.target_faculties AS "targetFaculties",
  m.title,
  m.body,
  m.created_at   AS "createdAt",
  COALESCE(array_agg(t.name) FILTER (WHERE t.name IS NOT NULL), '{}') AS tags
`;

/**
 * Sichtbarkeit einer Nachricht für einen Nutzer (serverseitig erzwungen):
 * - Rolle passt oder Nachricht ist für ALL
 * - keine Ziel-Fakultät gesetzt oder die Fakultät des Nutzers ist enthalten
 *   (Nutzer ohne Fakultät sehen nur Nachrichten ohne Fakultäts-Targeting)
 * @param {number} roleParam    - Index des SQL-Parameters mit der Nutzerrolle
 * @param {number} facultyParam - Index des SQL-Parameters mit der Nutzerfakultät
 */
function visibleTo(roleParam, facultyParam) {
  return `(m.target_role = $${roleParam} OR m.target_role = 'ALL')
     AND (cardinality(m.target_faculties) = 0
          OR m.target_faculties @> ARRAY[$${facultyParam}::text])`;
}

const MESSAGE_JOINS = `
  LEFT JOIN users u         ON m.author_id = u.id
  LEFT JOIN message_tags mt ON m.id        = mt.message_id
  LEFT JOIN tags t          ON mt.tag_id   = t.id
`;

/**
 * Inserts a new message and returns the created record.
 * @param {{ authorId: string, targetRole: string, targetFaculties?: string[],
 *           title: string, body: string }} param0
 */
async function create({ authorId, targetRole, targetFaculties = [], title, body }) {
  const result = await pool.query(
    `INSERT INTO messages (author_id, target_role, target_faculties, title, body)
     VALUES ($1::uuid, $2, $3::text[], $4, $5)
     RETURNING id,
               author_id        AS "authorId",
               target_role      AS "targetRole",
               target_faculties AS "targetFaculties",
               title,
               body,
               created_at       AS "createdAt"`,
    [authorId, targetRole, targetFaculties, title, body]
  );
  return result.rows[0];
}

/**
 * Links several tags to a message in one statement (all or nothing).
 * Returns the join rows.
 * @param {string} messageId
 * @param {string[]} tagIds
 */
async function addTags(messageId, tagIds) {
  const result = await pool.query(
    `INSERT INTO message_tags (message_id, tag_id)
     SELECT $1::uuid, tag_id FROM unnest($2::uuid[]) AS tag_id
     RETURNING message_id AS "messageId", tag_id AS "tagId"`,
    [messageId, tagIds]
  );
  return result.rows;
}

/**
 * Returns how many tags are currently assigned to a message.
 * @param {string} messageId
 */
async function countTags(messageId) {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS count FROM message_tags WHERE message_id = $1::uuid`,
    [messageId]
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * Links a tag to a message. Returns the join row.
 * @param {string} messageId
 * @param {string} tagId
 */
async function addTag(messageId, tagId) {
  const result = await pool.query(
    `INSERT INTO message_tags (message_id, tag_id)
     VALUES ($1::uuid, $2::uuid)
     RETURNING message_id AS "messageId", tag_id AS "tagId"`,
    [messageId, tagId]
  );
  return result.rows[0];
}

/**
 * Returns messages filtered by tag, subscriptions, or role.
 * - If `tag` is given: filter by that tag name.
 * - Else if user has subscriptions: show subscribed-tag messages + untagged messages.
 * - Else: show all messages the user's role can see.
 *
 * @param {{ userRole: string, userFaculty?: string|null, userId: string,
 *           tag?: string, filter?: string }} param0
 */
async function findFiltered({ userRole, userFaculty = null, userId, tag, filter }) {
  if (tag) {
    const result = await pool.query(
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages m
       LEFT JOIN users u ON m.author_id = u.id
       JOIN message_tags mt_filter ON m.id = mt_filter.message_id
       JOIN tags t_filter           ON mt_filter.tag_id = t_filter.id
       LEFT JOIN message_tags mt2  ON m.id = mt2.message_id
       LEFT JOIN tags t            ON mt2.tag_id = t.id
       WHERE LOWER(t_filter.name) = LOWER($1)
         AND ${visibleTo(2, 3)}
       GROUP BY m.id, u.display_name
       ORDER BY m.created_at DESC`,
      [tag, userRole, userFaculty]
    );
    return result.rows;
  }

  // If filter is explicitly 'all', skip subscription filtering
  if (filter === 'all') {
    const result = await pool.query(
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages m
       ${MESSAGE_JOINS}
       WHERE ${visibleTo(1, 2)}
       GROUP BY m.id, u.display_name
       ORDER BY m.created_at DESC`,
      [userRole, userFaculty]
    );
    return result.rows;
  }

  // Otherwise, if filter is 'subscribed' or not specified, apply subscription logic if user has subs
  const subResult = await pool.query(
    `SELECT tag_id FROM subscriptions WHERE user_id = $1::uuid`,
    [userId]
  );

  if (subResult.rows.length > 0) {
    const result = await pool.query(
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages m
       ${MESSAGE_JOINS}
       WHERE ${visibleTo(2, 3)}
         AND (
           m.id IN (
             SELECT message_id FROM message_tags
             WHERE tag_id IN (SELECT tag_id FROM subscriptions WHERE user_id = $1::uuid)
           )
           OR m.id NOT IN (SELECT message_id FROM message_tags)
         )
       GROUP BY m.id, u.display_name
       ORDER BY m.created_at DESC`,
      [userId, userRole, userFaculty]
    );
    return result.rows;
  }

  const result = await pool.query(
    `SELECT ${MESSAGE_COLUMNS}
     FROM messages m
     ${MESSAGE_JOINS}
     WHERE ${visibleTo(1, 2)}
     GROUP BY m.id, u.display_name
     ORDER BY m.created_at DESC`,
    [userRole, userFaculty]
  );
  return result.rows;
}

/**
 * Full-text search across title, body, and tag names using a list of terms.
 * @param {{ terms: string[], userRole: string, userFaculty?: string|null }} param0
 */
async function search({ terms, userRole, userFaculty = null }) {
  const likeTerms = terms.map((term) => `%${term}%`);
  const result = await pool.query(
    `SELECT ${MESSAGE_COLUMNS}
     FROM messages m
     ${MESSAGE_JOINS}
     WHERE ${visibleTo(1, 3)}
       AND (
         LOWER(m.title) LIKE ANY($2::text[])
         OR LOWER(m.body) LIKE ANY($2::text[])
         OR LOWER(COALESCE(t.name, '')) LIKE ANY($2::text[])
       )
     GROUP BY m.id, u.display_name
     ORDER BY m.created_at DESC`,
    [userRole, likeTerms, userFaculty]
  );
  return result.rows;
}

/**
 * Returns a single message by ID, respecting the user's role.
 * @param {string} id
 * @param {string} userRole
 * @param {string|null} [userFaculty]
 */
async function findById(id, userRole, userFaculty = null) {
  const result = await pool.query(
    `SELECT ${MESSAGE_COLUMNS}
     FROM messages m
     ${MESSAGE_JOINS}
     WHERE m.id = $1::uuid
       AND ${visibleTo(2, 3)}
     GROUP BY m.id, u.display_name`,
    [id, userRole, userFaculty]
  );
  return result.rows[0] || null;
}

/**
 * Returns a single message by ID with NO role filter.
 * Used exclusively for SSE broadcasting after tag assignment.
 * @param {string} id
 */
async function findByIdAdmin(id) {
  const result = await pool.query(
    `SELECT ${MESSAGE_COLUMNS}
     FROM messages m
     ${MESSAGE_JOINS}
     WHERE m.id = $1::uuid
     GROUP BY m.id, u.display_name`,
    [id]
  );
  return result.rows[0] || null;
}

module.exports = { create, addTag, addTags, countTags, findFiltered, search, findById, findByIdAdmin };
