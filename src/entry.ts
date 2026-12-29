const page = new URLSearchParams(location.search).get('meet')
// 手机签到与后台页面不初始化抽奖引擎，也不读取本机的正式进度。
if (page && ['admin', 'join', 'wall', 'redeem'].includes(page)) {
  void import('./meeting/Portal')
} else {
  void import('./main')
}
