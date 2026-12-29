import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMeeting } from './meeting.mjs'

test('开放签到、最小权限、锁定、结果修订与单次核销', async t => {
  const origin = 'http://127.0.0.1'
  const admin = 'test-admin-secret'
  const staff = 'test-staff-secret'
  const { app, close } = createMeeting({ file: ':memory:', origin, admin, staff })
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => { server.close(); close() })
  const endpoint = origin + ':' + server.address().port
  // 测试服务器随机分配端口，仍走真实 HTTP 和同源检查。
  const { request } = await import('node:http')
  function client() {
    let cookie = ''
    return (path, data, expected = 200) => new Promise((resolve, reject) => {
      const req = request(endpoint + '/api/' + path, { method: data ? 'POST' : 'GET', headers: { host: '127.0.0.1', origin, cookie, 'Content-Type': 'application/json' } }, res => {
        let text = ''
        if (res.headers['set-cookie']) cookie = res.headers['set-cookie'][0].split(';')[0]
        res.setEncoding('utf8')
        res.on('data', part => { text += part })
        res.on('end', () => {
          try {
            assert.equal(res.statusCode, expected, path + ' ' + text)
            resolve(JSON.parse(text))
          } catch (e) { reject(e) }
        })
      })
      req.on('error', reject)
      req.end(data ? JSON.stringify(data) : undefined)
    })
  }
  const manager = client(), phone = client(), worker = client()
  await phone('admin', null, 401)
  await manager('login', { password: admin })
  await worker('login', { password: staff, staff: true })
  await worker('admin', null, 401)
  const { id } = await manager('admin/open', { title: '年会' })
  await phone('checkin', { id, name: ' ' }, 400)
  await phone('checkin', { id, name: '李明', wish: '新年好' })
  await phone('checkin', { id, name: '李明' })
  await client()('checkin', { id, name: '李明', employeeId: '01' })
  await client()('checkin', { id, name: '李明', employeeId: '01' }, 409)
  assert.equal((await manager('admin/wall')).wishes.length, 0)
  await manager('admin/approve', { id, num: 1, approved: true })
  assert.equal((await manager('admin/wall')).wishes[0].wish, '新年好')
  await manager('admin/lock', { id, count: 1 }, 409)
  await manager('admin/lock', { id, count: 2 })
  await client()('checkin', { id, name: '迟到' }, 409)
  const list = await manager('admin/roster?id=' + id)
  assert.deepEqual(list.people.map(p => p.num), [1, 2])
  const result = { id, revision: 2, binding: 'test', winners: [{ num: 1, prize: '头奖' }] }
  await manager('admin/results', result)
  await manager('admin/results', { ...result, revision: 1 }, 409)
  const code = (await phone('me?id=' + id)).guest.claim
  await phone('redeem', { code, confirm: true }, 401)
  await worker('redeem', { code, confirm: true })
  await worker('redeem', { code, confirm: true }, 409)
  await manager('admin/results', { ...result, revision: 3, winners: [] }, 409)
})
