import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capitals } from '../../data/capitals'
import { cityRules, countryNameEn, formatGeoLocation, nodeGeo, withPopCodes } from '../geo'
import type { Node } from '../types'

test('English regions and locations avoid repeating a city-state or an existing country suffix', () => {
  assert.equal(countryNameEn(' jp '), 'Japan')
  assert.equal(countryNameEn('uk'), 'United Kingdom')
  assert.equal(countryNameEn('ZZ'), '')
  assert.equal(formatGeoLocation('Singapore', 'SG'), 'Singapore')
  assert.equal(formatGeoLocation('香港', 'HK'), 'Hong Kong')
  assert.equal(formatGeoLocation('东京', 'JP'), 'Tokyo, Japan')
  assert.equal(formatGeoLocation('Amsterdam, Netherlands', 'NL'), 'Amsterdam, Netherlands')
  assert.equal(formatGeoLocation('San Jose', 'US'), 'San Jose, United States')
  assert.equal(formatGeoLocation(undefined, 'NL'), 'Netherlands')
})

test('Chinese city matches, configured aliases and capital fallbacks display English while keeping POP codes', () => {
  const node: Node = { id: 1, name: '日本 大阪', country: 'JP', online: true, metrics: null }
  const geo = nodeGeo(node, undefined, [])!
  assert.equal(geo.city, 'Osaka')
  assert.equal(withPopCodes([{ node, geo }])[0].pop, 'KIX')
  assert.equal(nodeGeo({ ...node, name: 'Test Edge', country: 'DE' }, undefined, [])?.city, 'Berlin')
  assert.equal(nodeGeo(node, { city: '东京', lat: 35.6, lng: 139.5 }, [])?.city, 'Tokyo')
  assert.equal(nodeGeo(node, undefined, cityRules('大阪|新加坡|1.35|103.82'))?.city, 'Singapore')
  assert.equal(nodeGeo({ ...node, name: 'Test Edge' }, { lat: 1, lng: 2 }, [])?.city, 'Custom')
  assert.ok(Object.values(capitals).every(([city]) => !/\p{Script=Han}/u.test(city)))
})
