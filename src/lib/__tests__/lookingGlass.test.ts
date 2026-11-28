import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  diagnosticCommand,
  diagnosticHost,
  diagnosticTools,
  lookingGlassFromRemark,
  lookingGlassPath,
  readPageRoute,
  remarkWithoutLookingGlass,
  resolveLookingGlassUrl,
  safeLookingGlassUrl,
} from '../lookingGlass'

test('reads case-insensitive LG remarks with bare host, HTTP(S), ports and IPv6', () => {
  assert.equal(lookingGlassFromRemark('[CT:Demo] [LG:lg.example.com]'), 'https://lg.example.com/')
  assert.equal(
    lookingGlassFromRemark('说明 [ lg : https://lg.example.com:8443/tools?q=ping ]'),
    'https://lg.example.com:8443/tools?q=ping',
  )
  assert.equal(
    lookingGlassFromRemark('[LG:http://[2001:db8::1]:8080/tools]'),
    'http://[2001:db8::1]:8080/tools',
  )
  assert.equal(
    lookingGlassFromRemark('[LG:javascript:alert(1)] [LG:lg.example.com]'),
    'https://lg.example.com/',
  )
  assert.equal(lookingGlassFromRemark('[LG:   ] [LG:http://]'), undefined)
  assert.equal(remarkWithoutLookingGlass('[CT:Demo] [LG:lg.example.com]'), '[CT:Demo]')
})

test('valid node configuration takes precedence with a safe remark fallback', () => {
  const remark = '[LG:https://remark.example.com]'
  assert.equal(
    resolveLookingGlassUrl(2, remark, { 2: 'https://override.example.com' }),
    'https://override.example.com/',
  )
  assert.equal(
    resolveLookingGlassUrl(2, remark, { 2: 'data:text/html,unsafe' }),
    'https://remark.example.com/',
  )
  assert.equal(
    resolveLookingGlassUrl(2, remark, { 3: 'https://override.example.com' }),
    'https://remark.example.com/',
  )
  assert.equal(resolveLookingGlassUrl('__proto__', undefined, {}), undefined)
})

test('LG URL validator rejects unsafe schemes, credentials, obfuscation, and malformed ports', () => {
  for (const input of [
    null,
    undefined,
    '',
    'javascript:alert(1)',
    'JaVaScRiPt:123',
    'data:text/html,unsafe',
    'ftp://lg.example.com',
    '//lg.example.com',
    'https:/lg.example.com',
    'https://user@lg.example.com',
    'https://lg.example.com:65536',
    'https://lg.example.com:foo',
    'https://lg.example.com\\test',
    'https://lg.exa\nmple.com',
    'https://0x7f000001',
  ])
    assert.equal(safeLookingGlassUrl(input), undefined, String(input))
  assert.equal(safeLookingGlassUrl('HTTP://lg.example.com/path#ping'), 'http://lg.example.com/path#ping')
  assert.equal(safeLookingGlassUrl('lg.example.com:8443/path'), 'https://lg.example.com:8443/path')
})

test('target validator accepts hostnames and canonical IPv4/IPv6 and rejects shell syntax', () => {
  for (const [value, expected] of [
    [' Edge-1.Example.COM. ', 'edge-1.example.com.'],
    ['192.0.2.1', '192.0.2.1'],
    ['[2001:0db8::abcd]', '2001:db8::abcd'],
    ['2001:db8::1', '2001:db8::1'],
    ['::ffff:192.0.2.1', '::ffff:c000:201'],
  ])
    assert.equal(diagnosticHost(value), expected)
  for (const value of [
    '',
    'https://example.com',
    'example.com:443',
    'example.com/path',
    'bad_example.com',
    '.example.com',
    'example..com',
    '-v',
    'example-.com',
    '192.0.2.999',
    '192.000.2.1',
    '127.1',
    '0x7f000001',
    'fe80::1%eth0',
    '::ffff:010.0.0.1',
    'example.com;id',
    'example.com\nid',
    'example.com$(id)',
    'a'.repeat(64) + '.example.com',
  ]) {
    assert.equal(diagnosticHost(value), undefined, value)
    for (const tool of diagnosticTools) assert.equal(diagnosticCommand(tool, value), undefined)
  }
  assert.equal(diagnosticCommand('ping', 'example.com'), 'ping -c 5 example.com')
  assert.equal(diagnosticCommand('mtr', '192.0.2.1'), 'mtr -rw -c 10 192.0.2.1')
  assert.equal(diagnosticCommand('traceroute', '[2001:db8::1]'), 'traceroute 2001:db8::1')
  assert.equal(diagnosticCommand('iperf3', 'example.com'), 'iperf3 -c example.com')
  assert.match(diagnosticCommand('bgp', 'example.com') ?? '', /getent ahosts example\.com/)
  assert.match(diagnosticCommand('bgp', '192.0.2.1') ?? '', / -v 192\.0\.2\.1/)
})

test('canonical LG and legacy node ping routes support encoded IDs and malformed paths', () => {
  assert.equal(lookingGlassPath(), '/lg')
  assert.equal(lookingGlassPath(0), '/lg?node=0')
  assert.equal(lookingGlassPath('x/y z'), '/lg?node=x%2Fy%20z')
  assert.deepEqual(readPageRoute('/lg/', '?node=x%2Fy%20z'), { page: 'lg', id: 'x/y z' })
  assert.deepEqual(readPageRoute('/node/x%2Fy', '?view=ping'), { page: 'lg', id: 'x/y' })
  assert.deepEqual(readPageRoute('/node/19', ''), { page: 'node', id: '19' })
  assert.deepEqual(readPageRoute('/node/%f', '?view=ping'), { page: 'fleet', id: null })
})
