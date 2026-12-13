import assert from 'node:assert/strict'
import { test } from 'node:test'
import { snapshotOrder, isMeAdmin, parseNodesAdmin } from '../api'

test('isMeAdmin accepts any explicit true auth flag', () => {
  assert.equal(isMeAdmin({ authed: true }), true)
  assert.equal(isMeAdmin({ authed: false, admin: true }), true)
  assert.equal(isMeAdmin({ authenticated: true }), true)
  assert.equal(isMeAdmin({ logged_in: true }), true)
  assert.equal(isMeAdmin({ authed: false, admin: false, authenticated: false, logged_in: false }), false)
  assert.equal(isMeAdmin({}), false)
  assert.equal(isMeAdmin(null), false)
  assert.equal(isMeAdmin(undefined), false)
})

test('parseNodesAdmin preserves boolean flags and ignores missing or invalid values', () => {
  assert.equal(parseNodesAdmin({ nodes: [], admin: true }), true)
  assert.equal(parseNodesAdmin({ nodes: [], admin: false }), false)
  assert.equal(parseNodesAdmin({ nodes: [] }), undefined)
  assert.equal(parseNodesAdmin({ admin: 'true' }), undefined)
  assert.equal(parseNodesAdmin({ admin: 0 }), undefined)
  assert.equal(parseNodesAdmin(null), undefined)
})

test('an older fetch cannot publish after a newer fetch, live frame or teardown', () => {
  const order = snapshotOrder()
  const poll = order.ticket()
  const refresh = order.ticket()
  assert.equal(refresh(), true)
  assert.equal(poll(), false)
  order.invalidate()
  assert.equal(refresh(), false)
  const resumed = order.ticket()
  assert.equal(resumed(), true)
  order.invalidate()
  assert.equal(resumed(), false)
})
