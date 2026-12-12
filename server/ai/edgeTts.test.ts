import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { generateSecMsGecV2 } from './edgeTts.js'

test('GEC v2 token matches the reference implementation vectors', () => {
  assert.equal(
    generateSecMsGecV2(1700000000),
    '2CD23A2CA0B2595A-F3C846C370E05F9CC83ACC5F995C5F5D87A4D0F14CE8936A0F902E64099E38A2',
  )
  assert.equal(
    generateSecMsGecV2(1735689600),
    '54404AFE67C9B44A-E72E51D8B4F5F75E9A96B7E20D7877227455BC310433BD30C817CD54A1D9313E',
  )
})
