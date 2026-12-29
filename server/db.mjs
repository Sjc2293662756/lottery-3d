import mysql from 'mysql2/promise'
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, relative, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))
const local = join(homedir(), '.lottery-3d', 'mysql-local')
const keyFn = promisify(scrypt)
export const token = (size = 16) => randomBytes(size).toString('hex')
export const hash = value => createHash('sha256').update(value).digest('hex')
export const folder = external(process.env.EVENTS_HOME || join(homedir(), '.lottery-3d', 'events'))
function external(path) {
  const rel = relative(root, resolve(path))
  if (!rel.startsWith('..' + sep) && !isAbsolute(rel)) throw new Error('密钥与活动数据必须在仓库外')
  return resolve(path)
}

export function poolFor(role = 'app') {
  const custom = process.env['EVENTS_MYSQL_' + role.toUpperCase()]
  if (!custom && role !== 'test' && (process.env.EVENTS_MYSQL_APP || process.env.EVENTS_MYSQL_SETUP)) {
    throw new Error('未指定 ' + role + ' 的连接配置，拒绝改用本地实例')
  }
  const cfg = JSON.parse(readFileSync(external(custom || join(local, 'lottery_' + role + '.json')), 'utf8'))
  const { host, port, user, password, database, caFile, publicKeyFile } = cfg
  if (!host || !user || !password || !database || database.endsWith('_test') !== (role === 'test')) {
    throw new Error('检查数据库连接信息。测试库必须以 _test 结尾，业务库禁止该后缀')
  }
  if (!['localhost', '127.0.0.1', '::1'].includes(host) && !caFile) throw new Error('远程数据库需要 caFile')
  const key = custom ? publicKeyFile : join(local, 'data', 'public_key.pem')
  return mysql.createPool({
    host, port: port ?? 3306, user, password, database, charset: 'utf8mb4', timezone: 'Z',
    // 覆盖千人同时打开签到页的短时排队，连接数仍有上限。
    connectionLimit: 10, queueLimit: 1600, connectTimeout: 5000,
    ...(caFile ? { ssl: { ca: readFileSync(caFile), rejectUnauthorized: true, verifyIdentity: true } } : {}),
    ...(key ? { serverPublicKey: readFileSync(key, 'utf8') } : {}),
  })
}

export function queries(c) {
  const run = async (sql, ...args) => (await c.execute(sql, args))[0]
  const one = async (...args) => (await run(...args))[0]
  const audit = (id, actor, action, detail = '') => run('INSERT INTO audit_log(event_id,actor,action,detail,created_at) VALUES(?,?,?,?,UTC_TIMESTAMP(3))', id,actor,action,detail)
  return { one, run, audit }
}

export async function transaction(pool, work) {
  for (let attempt = 0; ; attempt++) {
    const c = await pool.getConnection()
    try {
      await c.beginTransaction()
      const result = await work(queries(c))
      await c.commit()
      return result
    } catch (error) {
      try { await c.rollback() } catch { c.destroy() }
      if (error.code !== 'ER_LOCK_DEADLOCK' || attempt >= 2) throw error
    } finally { c.release() }
  }
}

export async function secret(password, salt = token()) {
  return salt + ':' + (await keyFn(password, salt, 32)).toString('hex')
}
export async function matches(password, stored) {
  const value = await secret(password, stored.split(':')[0])
  return value.length === stored.length && timingSafeEqual(Buffer.from(stored), Buffer.from(value))
}
export async function prepare(pool, directory, schemaOnly=false) {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  for (const stmt of sql.split(';')) if (stmt.trim()) await pool.query(stmt)
  const [columns]=await pool.query("SHOW COLUMNS FROM publications LIKE 'log_length'")
  if(!columns.length) await pool.query('ALTER TABLE publications ADD COLUMN log_length INT UNSIGNED NOT NULL DEFAULT 0')
  await pool.query('INSERT IGNORE INTO schema_history(version) VALUES(2)')
  if(schemaOnly) return
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, 'access.json')
  const db = queries(pool)
  const found = await db.one("SELECT username FROM accounts WHERE is_admin=1 LIMIT 1")
  if (!existsSync(path)) {
    if (found) throw new Error('数据库已初始化，请恢复原服务密钥文件')
    writeFileSync(path, JSON.stringify({ username:'admin', password:token(10), signingKey:token(32) },null,2), { mode:0o600,flag:'wx' })
  }
  const keys = JSON.parse(readFileSync(path, 'utf8'))
  if (!found) await db.run('INSERT INTO accounts(username,secret,is_admin) VALUES(?,?,1)', keys.username,await secret(keys.password))
  return keys
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pool = poolFor('setup')
  try {
    await prepare(pool, folder, process.argv.includes('--schema-only'))
    console.log('MySQL 结构已就绪，首次登录信息位于', join(folder, 'access.json'))
  } finally { await pool.end() }
}
