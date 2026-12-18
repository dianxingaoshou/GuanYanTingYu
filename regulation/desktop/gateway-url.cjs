// 规划网关地址的解析：桌面主进程与测试共用，避免 /plan 之类被拼到站点根目录。
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
function parseGateway(value) {
  const text = String(value ?? '').trim();
  if (!text) throw Error('请先在「连接与隐私」中填写规划网关地址');
  let url;
  try {
    url = new URL(text);
  } catch {
    throw Error('网关地址格式不正确，请填写完整地址，例如 http://127.0.0.1:8787');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname))) {
    throw Error('远程网关必须使用 HTTPS');
  }
  return url;
}
// 保留用户填写的路径前缀：https://host/studio 与 https://host/studio/ 都得到 /studio/plan。
function resolveGatewayUrl(value, route) {
  const base = parseGateway(value);
  const directory = base.href.endsWith('/') ? base.href : base.href + '/';
  return new URL(String(route ?? '').replace(/^\/+/, ''), directory);
}
module.exports = {parseGateway, resolveGatewayUrl};
