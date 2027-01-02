/**
 * reportProblem (functions/src/diagnostics.ts): the server log for failed syncs
 * and app verifications. Runs against the emulators: npm run test:firebase
 */

import { describe, it, expect, afterAll } from 'vitest'
import { testUser, cleanupUsers } from './helpers'

afterAll(cleanupUsers)

describe('reportProblem', () => {
  it('accepts a report from a signed-in user without an App Check token', async () => {
    const user = await testUser('diag-user')
    const report = { kind: 'sync', codes: ['permission-denied'], client: { device: 'iPad, installed app', build: 'dev' } }
    await expect(user.call('reportProblem', report)).resolves.toEqual({ ok: true })
  })

  it('takes nothing from someone who is not signed in', async () => {
    const anon = await testUser(null)
    await expect(anon.call('reportProblem', { kind: 'sync', codes: [] })).rejects.toThrow()
  })

  it('survives malformed input', async () => {
    const user = await testUser('diag-odd')
    for (const data of [null, 'text', { codes: 'x', client: null }, { kind: {}, codes: [1, {}, null], client: 'x' }]) {
      await expect(user.call('reportProblem', data)).resolves.toEqual({ ok: true })
    }
  })
})
