// 本机开发实例。只初始化全新目录，不读取或改变系统 MySQL 配置。
import { randomBytes } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createServer } from 'node:net'

const home = join(homedir(), '.lottery-3d', 'mysql-local')
const data = join(home, 'data')
const init = join(home, 'provision.sql')
const marker = join(home, 'instance.json')
const port = 13306
const binary = process.env.MEETING_MYSQLD || 'mysqld'
const args = ['--no-defaults', '--datadir=' + data, '--bind-address=127.0.0.1', '--port=' + port,
  '--mysqlx=OFF', '--skip-log-bin', '--innodb-buffer-pool-size=64M', '--innodb-redo-log-capacity=32M',
  '--log-error=' + join(home, 'mysql.log')]
const probe = createServer()
await new Promise((resolve, reject) => probe.once('error', reject).listen(port, '127.0.0.1', resolve))
await new Promise(resolve => probe.close(resolve))
const write = (path, value) => writeFileSync(path, value, { flag: 'wx', mode: 0o600 })
if (!existsSync(marker)) {
  if (existsSync(home)) throw new Error('目录已存在，拒绝覆盖。请核对 ' + home)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const sql = []
  for (const [user, database, grants] of [
    ['root', '', ''],
    ['lottery_app', 'lottery_meeting', 'SELECT, INSERT, UPDATE, DELETE'],
    ['lottery_setup', 'lottery_meeting', 'SELECT, INSERT, UPDATE, CREATE, REFERENCES, INDEX, ALTER'],
    ['lottery_test', 'lottery_meeting_test', 'SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES, INDEX, ALTER'],
  ]) {
    const password = randomBytes(32).toString('hex')
    write(join(home, user + '.json'), JSON.stringify({ host: '127.0.0.1', port, user, password, database }, null, 2))
    if (!database) {
      sql.push("ALTER USER 'root'@'localhost' IDENTIFIED BY '" + password + "';")
    } else {
      sql.push('CREATE DATABASE IF NOT EXISTS ' + database + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;')
      sql.push("CREATE USER '" + user + "'@'127.0.0.1' IDENTIFIED BY '" + password + "';")
      sql.push('GRANT ' + grants + ' ON ' + String.fromCharCode(96) + database.replaceAll('_', '\\_') + String.fromCharCode(96) + ".* TO '" + user + "'@'127.0.0.1';")
    }
  }
  execFileSync(binary, [...args, '--initialize'], { windowsHide: true })
  write(init, sql.join('\n') + '\n')
  write(marker, JSON.stringify({ port, data }))
  args.push('--init-file=' + init)
} else if (JSON.parse(readFileSync(marker, 'utf8')).data !== data || !existsSync(join(data, 'auto.cnf')) || existsSync(init)) {
  throw new Error('实例目录未通过检查，请查看本机 mysql.log，勿重复初始化')
}
const child = spawn(binary, args, { windowsHide: true, stdio: 'inherit' })
console.log('独立 MySQL 正在启动，地址 127.0.0.1:' + port + '，目录 ' + home)
const timer = setInterval(() => {
  if (!existsSync(join(home, 'mysql.log'))) return
  const log = readFileSync(join(home, 'mysql.log'), 'utf8')
  if (log.includes('ready for connections')) {
    clearInterval(timer)
    if (existsSync(init)) unlinkSync(init)
    console.log('请使用 pnpm db:prepare 核对数据库连接并准备表结构')
  }
}, 1000)
child.on('exit', code => {
  clearInterval(timer)
  process.exitCode = code ?? 1
  if (code) console.error('请核对 ' + join(home, 'mysql.log'))
})

