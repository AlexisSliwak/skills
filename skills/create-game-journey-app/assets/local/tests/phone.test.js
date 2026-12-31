import assert from 'node:assert/strict'
import { test } from 'node:test'
import { phoneAddress } from '../server/playthroughs.js'
import { requestedRun } from '../src/scope.js'

test('The phone opens the scanned playthrough even when the device remembers a different one', () => {
  const other = 'a'.repeat(32)
  for (const id of ['main', '1'.repeat(32), 'f'.repeat(32)]) {
    const link = new URL(phoneAddress('192.168.1.7', '4180', id))
    assert.equal(link.origin, 'http://192.168.1.7:4180')
    assert.equal(link.search, '?run=' + id)
    assert.equal(requestedRun(link.search, other), id)
  }
  assert.equal(phoneAddress('10.0.0.5'), 'http://10.0.0.5:4173/?run=main')
  assert.equal(phoneAddress('172.31.3.5', 4311), 'http://172.31.3.5:4311/?run=main')
})

test('Phone links require a local network, a valid port and one explicit playthrough', () => {
  for (const host of ['', '192.168.1.256', '172.32.0.2', '172.15.0.9', '10.0.0.1/other', '127.0.0.1'])
    assert.equal(phoneAddress(host, '4155'), null)
  for (const bad of ['-1', '65536', '1.5', '0', 'NaN']) assert.equal(phoneAddress('172.16.0.1', bad), null)
  for (const bad of ['invalid', '', 'main#notes', ['main'], null])
    assert.equal(phoneAddress('172.16.0.1', '4173', bad), null)
})
