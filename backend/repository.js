import { randomUUID } from 'node:crypto';

const diagramColumns = 'id, title, content, version, created_at AS createdAt, updated_at AS updatedAt';
const userColumns = 'CAST(id AS CHAR) AS id, name, email, auth_version AS authVersion';
const unpack = row => row && ({ ...row, content: typeof row.content === 'string' ? JSON.parse(row.content) : row.content });

export function mysqlRepository(pool) {
  return {
    async createUser(name, email, hash) {
      await pool.execute('INSERT INTO users (name, email, password_hash, email_verified_at) VALUES (?, ?, ?, NULL)', [name, email, hash]);
      const [rows] = await pool.execute('SELECT ' + userColumns + ' FROM users WHERE email = ?', [email]);
      return rows[0];
    },
    async findUser(email) {
      const [rows] = await pool.execute('SELECT ' + userColumns + ', password_hash AS hash, email_verified_at IS NOT NULL AS verified FROM users WHERE email = ?', [email]);
      return rows[0];
    },
    async findSessionUser(id, version) {
      const [[user]] = await pool.execute(
        'SELECT ' + userColumns + ' FROM users WHERE id = ? AND auth_version = ? AND email_verified_at IS NOT NULL',
        [id, version]
      );
      return user;
    },
    async updateName(id, authVersion, name) {
      const [result] = await pool.execute(
        'UPDATE users SET name = ? WHERE id = ? AND auth_version = ?', [name, id, authVersion]
      );
      return result.affectedRows === 1;
    },
    async listDiagrams(owner, query) {
      const [rows] = await pool.execute(
        'SELECT ' + diagramColumns + ' FROM diagrams WHERE user_id = ? AND LOCATE(?, title) > 0 ORDER BY updated_at DESC, id',
        [owner, query]
      );
      return rows.map(unpack);
    },
    async createDiagram(owner, title, content) {
      const id = randomUUID();
      await pool.execute('INSERT INTO diagrams (id, user_id, title, content) VALUES (?, ?, ?, ?)',
        [id, owner, title, JSON.stringify(content)]);
      return this.getDiagram(owner, id);
    },
    async getDiagram(owner, id) {
      const [rows] = await pool.execute('SELECT ' + diagramColumns + ' FROM diagrams WHERE id = ? AND user_id = ?', [id, owner]);
      return unpack(rows[0]);
    },
    async updateDiagram(owner, id, version, patch) {
      const [result] = await pool.execute(
        'UPDATE diagrams SET title = COALESCE(?, title), content = COALESCE(?, content), version = version + 1, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND user_id = ? AND version = ?',
        [patch.title ?? null, patch.content ? JSON.stringify(patch.content) : null, id, owner, version]
      );
      return result.affectedRows > 0;
    },
    async deleteDiagram(owner, id) {
      const [result] = await pool.execute('DELETE FROM diagrams WHERE id = ? AND user_id = ?', [id, owner]);
      return result.affectedRows > 0;
    }
  };
}
