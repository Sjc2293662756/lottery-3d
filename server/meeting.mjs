import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { rateLimit } from 'express-rate-limit'

const random = () => randomBytes(24).toString('hex')
const root = fileURLToPath(new URL('../', import.meta.url))
function check(condition, error, status = 400) {
  if (!condition) throw Object.assign(new Error(error), { status })
}
function field(value, max, required = false) {
  check(typeof value === 'string' && value.length <= max && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value), '字段格式或长度不正确')
  const text = value.trim()
  check(!required || text, '请填写必填项')
  return text
}
function cookie(req, key) {
  return req.headers.cookie?.split(/;\s*/).find(s => s.startsWith(key + '='))?.slice(key.length + 1) || ''
}

export function createMeeting({ file, admin, staff, origin }) {
  check(admin?.length >= 12 && staff?.length >= 12 && admin !== staff, '请设置不同的管理员和核销口令，至少 12 位')
  const url = new URL(origin)
  check(url.origin === origin && (url.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(url.hostname)), '公网访问需要 HTTPS，地址末尾不加斜杠')
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000')
  db.exec('CREATE TABLE IF NOT EXISTS event(id TEXT PRIMARY KEY, title TEXT, locked INTEGER DEFAULT 0, revision INTEGER DEFAULT 0, binding TEXT);' +
    'CREATE TABLE IF NOT EXISTS guest(num INTEGER PRIMARY KEY, name TEXT, employeeId TEXT UNIQUE, department TEXT, avatar TEXT, wish TEXT, approved INTEGER DEFAULT 0, ticket TEXT UNIQUE, prize TEXT, claim TEXT UNIQUE, redeemed INTEGER, created INTEGER);')
  const get = (sql, ...args) => db.prepare(sql).get(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const all = sql => db.prepare(sql).all()
  const current = () => get('SELECT id,title,locked,revision FROM event')
  const sessions = new Map()
  const app = express()
  app.disable('x-powered-by')
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', path: '/api', maxAge: 24 * 3600_000 }
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' })
    next()
  })
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    check(req.headers.host === url.host, '访问地址与服务配置不一致', 403)
    if (req.method !== 'GET') check(req.headers.origin === origin && req.is('application/json'), '请求来源不匹配', 403)
    next()
  })
  const limit = (count) => rateLimit({ windowMs: 60000, limit: count, message: { error: '操作太频繁，请稍后再试' } })
  app.use('/api/login', limit(30))
  app.use('/api/checkin', limit(1200))
  app.use('/api', express.json({ limit: '1mb' }))
  app.post('/api/login', (req, res) => {
    const role = req.body.password === admin ? 'admin' : req.body.password === staff ? 'staff' : ''
    check(role && (role === 'admin' || req.body.staff === true), '口令不正确', 401)
    const key = random()
    for (const [id, session] of sessions) if (session.until < Date.now()) sessions.delete(id)
    sessions.set(key, { role, until: Date.now() + cookieOptions.maxAge })
    res.cookie('manager', key, cookieOptions).json({ role })
  })
  app.post('/api/logout', (req, res) => {
    sessions.delete(cookie(req, 'manager'))
    res.clearCookie('manager', { path: '/api' }).json({})
  })
  function user(req) {
    const session = sessions.get(cookie(req, 'manager'))
    return session && session.until > Date.now() ? session.role : null
  }
  function eventFor(id) {
    const event = current()
    check(event && event.id === id, '签到链接无效，请重新扫码', 404)
    return event
  }
  function personal(req) {
    return get('SELECT num,name,prize,claim,redeemed FROM guest WHERE ticket=?', cookie(req, 'ticket'))
  }
  app.get('/api/me', (req, res) => {
    const { title, locked } = eventFor(req.query.id)
    res.json({ title, locked, guest: personal(req) })
  })
  app.post('/api/checkin', (req, res) => {
    const { id, name, employeeId = '', department = '', wish = '', avatar = '' } = req.body
    const event = eventFor(id)
    if (personal(req)) return res.json({ ok: true })
    check(!event.locked, '签到已经截止', 409)
    const emp = field(employeeId, 32)
    check(!emp || !get('SELECT num FROM guest WHERE employeeId=?', emp), '该工号已签到，请在原设备打开', 409)
    check(!avatar || (typeof avatar === 'string' && avatar.length <= 32000 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(avatar)), '请重新选择头像')
    const ticket = random()
    run('INSERT INTO guest(name,employeeId,department,avatar,wish,ticket,created) VALUES(?,?,?,?,?,?,?)',
      field(name, 24, true), emp || null, field(department, 32), avatar, field(wish, 60), ticket, Date.now())
    res.cookie('ticket', ticket, { ...cookieOptions, maxAge: 7 * 86400_000 }).json({ ok: true })
  })
  // 工作人员扫描手机里的单次凭证，先查验再确认。核销权限不能读取完整名单。
  app.post('/api/redeem', limit(180), (req, res) => {
    check(user(req), '请使用核销口令登录', 401)
    const code = field(req.body.code, 48, true)
    const lookup = () => get('SELECT num,name,prize,redeemed FROM guest WHERE claim=?', code)
    check(lookup(), '领奖码无效或已撤销', 404)
    if (req.body.confirm === true) {
      check(run('UPDATE guest SET redeemed=? WHERE claim=? AND redeemed IS NULL', Date.now(), code).changes, '奖品已经核销', 409)
    }
    res.json(lookup())
  })
  app.use('/api/admin', (req, _res, next) => {
    check(user(req) === 'admin', '请使用管理员口令登录', 401)
    next()
  })
  app.get('/api/admin', (req, res) => {
    const event = current()
    const people = all('SELECT num,name,employeeId,department,wish,approved,prize,redeemed,created FROM guest ORDER BY num')
    res.json({ event, people })
  })
  app.post('/api/admin/open', (req, res) => {
    check(!current(), '已有活动，请刷新', 409)
    run('INSERT INTO event(id,title) VALUES(?,?)', random(), field(req.body.title, 50, true))
    res.json(current())
  })
  app.post('/api/admin/approve', (req, res) => {
    eventFor(req.body.id)
    check(run('UPDATE guest SET approved=? WHERE num=?', req.body.approved === true ? 1 : 0, req.body.num).changes, '签到记录不存在')
    res.json({})
  })
  app.get('/api/admin/wall', (req, res) => {
    const event = current()
    check(event, '请先创建活动')
    // 幸运号只追加。每次只传尚未上墙的头像，祝福单独查询以响应审核和撤下。
    const count = get('SELECT COUNT(*) AS count FROM guest').count
    const after = Number(req.query.after ?? 0)
    check(Number.isSafeInteger(after) && after >= 0, '无效的签到序号')
    const people = db.prepare('SELECT num,name,avatar FROM guest WHERE num>? ORDER BY num').all(after)
    res.json({ event, count, people, wishes: all('SELECT num,name,wish FROM guest WHERE approved=1 ORDER BY num DESC LIMIT 16') })
  })
  app.post('/api/admin/lock', (req, res) => {
    eventFor(req.body.id)
    const count = get('SELECT COUNT(*) AS count FROM guest').count
    check(count, '还没有人签到')
    check(count === req.body.count, '签到人数已有变化，请重新确认', 409)
    run('UPDATE event SET locked=1')
    res.json(current())
  })
  app.get('/api/admin/roster', (req, res) => {
    const event = eventFor(req.query.id)
    check(event.locked, '请先锁定名单')
    res.json({ event, people: all('SELECT num,name,employeeId,department,avatar FROM guest ORDER BY num') })
  })
  // 仅接收已落盘的有效获奖快照，不接收种子或随机流水。已核销的奖品不能被覆盖。
  app.post('/api/admin/results', (req, res) => {
    const { id, revision, binding, winners } = req.body
    const event = eventFor(id)
    check(event.locked && Number.isSafeInteger(revision) && revision > 0 && Array.isArray(winners), '同步信息无效')
    field(binding, 128, true)
    const previous = get('SELECT binding FROM event').binding
    check(!previous || previous === binding, '已绑定另一场抽奖，请核对配置', 409)
    check(event.revision <= revision, '当前窗口的结果已过期', 409)
    const byNumber = new Map(winners.map(w => [w.num, field(w.prize, 256, true)]))
    const people = all('SELECT num,prize,redeemed FROM guest')
    check(winners.length === byNumber.size && winners.every(w => Number.isInteger(w.num) && w.num > 0 && w.num <= people.length), '中奖人员无效')
    const changed = people.filter(p => (byNumber.get(p.num) ?? null) !== p.prize)
    check(!changed.some(p => p.redeemed), '已核销奖品发生变更，请联系工作人员', 409)
    check(event.revision < revision || !changed.length, '结果版本冲突', 409)
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const p of changed) {
        const prize = byNumber.get(p.num)
        run('UPDATE guest SET prize=?,claim=? WHERE num=?', prize ?? null, prize ? random() : null, p.num)
      }
      run('UPDATE event SET revision=?,binding=?', revision, binding)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    res.json({ ok: true })
  })
  app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }))
  app.use(express.static(join(root, 'dist')))
  app.use((err, _req, res, _next) => {
    const status = err.status || 500
    res.status(status).json({ error: err.type ? '请检查提交内容或文件大小' : status >= 500 ? '服务异常，请稍后重试' : err.message })
  })
  return { app, close: () => db.close() }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = resolve(process.env.MEETING_DIR || join(homedir(), '.lottery-3d', 'meeting'))
  check(!directory.toLowerCase().startsWith(resolve(root).toLowerCase()), '请将签到数据存放在项目目录之外')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const keys = join(directory, 'credentials.json')
  if (!existsSync(keys)) writeFileSync(keys, JSON.stringify({ admin: random().slice(0, 20), staff: random().slice(0, 20) }, null, 2), { mode: 0o600, flag: 'wx' })
  const port = Number(process.env.MEETING_PORT || 18183)
  const origin = process.env.MEETING_ORIGIN || 'http://127.0.0.1:' + port
  const { app } = createMeeting({ ...JSON.parse(readFileSync(keys, 'utf8')), origin, file: join(directory, 'meeting.sqlite') })
  app.listen(port, '127.0.0.1', () => console.log('签到后台 ' + origin + '/?meet=admin\n本机口令文件 ' + keys))
}
