const query = new URLSearchParams(location.search)
const page = query.get('meet')
const path = location.pathname.split('/').filter(Boolean)
const events = import.meta.env.MODE === 'events'
// 手机签到与后台页面不初始化抽奖引擎，也不读取本机的正式进度。
if (events && !path.length && page) {
  const id = encodeURIComponent(query.get('id') || '')
  const destination = page === 'admin' ? '/admin' : page === 'join' ? '/h5/' + id :
    page === 'redeem' ? '/h5/redeem' + location.hash : query.has('demo') ? '/screen/demo' : '/screen/' + id
  location.replace(destination)
} else if (events && (path[0] === 'admin' || path[0] === 'control')) {
  void import('./events/Admin')
} else if (events && (path[0] === 'h5' || (path[0] === 'screen' && !query.has('show') && !query.has('mode')))) {
  void import('./meeting/Portal')
} else if (events && path[0] === 'screen' && path[1] && query.get('mode') === 'rehearsal') {
  void import('./events/preview').then(m => m.loadPreview(path[1])).then(() => import('./main')).catch(error => {
    document.getElementById('app')!.textContent = '无法载入本场彩排，请从后台或已配对设备重试。' + error.message
  })
} else if (page && ['admin', 'join', 'wall', 'redeem'].includes(page)) {
  void import('./meeting/Portal')
} else {
  void import('./main')
}
