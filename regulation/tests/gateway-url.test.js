import test from 'node:test';
import assert from 'node:assert/strict';
import gatewayUrl from '../desktop/gateway-url.cjs';

const {parseGateway, resolveGatewayUrl} = gatewayUrl;

test('网关地址保留用户填写的路径前缀', () => {
  assert.equal(resolveGatewayUrl('http://127.0.0.1:8787', '/plan').href, 'http://127.0.0.1:8787/plan');
  assert.equal(resolveGatewayUrl('http://127.0.0.1:8787/', 'plan').href, 'http://127.0.0.1:8787/plan');
  assert.equal(resolveGatewayUrl('https://example.org/studio/', '/plan').href, 'https://example.org/studio/plan');
  assert.equal(resolveGatewayUrl('https://example.org/studio', 'dialogue').href, 'https://example.org/studio/dialogue');
  assert.equal(resolveGatewayUrl('https://example.org', 'speech').href, 'https://example.org/speech');
  assert.equal(resolveGatewayUrl('https://example.org/a/b/', 'organize').href, 'https://example.org/a/b/organize');
});

test('空地址、格式错误与不安全的明文网关给出中文提示', () => {
  for (const value of ['', '   ', null, undefined]) {
    assert.throws(() => parseGateway(value), /填写规划网关地址/, String(value));
  }
  assert.throws(() => parseGateway('127.0.0.1:8787'), /格式不正确/);
  assert.throws(() => parseGateway('不是地址'), /格式不正确/);
  assert.throws(() => parseGateway('http://example.org'), /必须使用 HTTPS/);
  assert.throws(() => parseGateway('ftp://example.org'), /必须使用 HTTPS/);
  for (const value of ['https://example.org', 'http://localhost:8787', 'http://127.0.0.1:8787', 'http://[::1]:8787']) {
    assert.ok(parseGateway(value), value);
  }
});
