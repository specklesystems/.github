import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readSummary } from './builders.mjs'
import { floorSummary } from './floor-summary.mjs'

const HEAD = 'a'.repeat(40)
const yellow = (path) => ({
  path,
  name: path,
  color: 'yellow',
  rule: '.github/risk-floors.yml'
})

describe('a floor summary', () => {
  it('shows a path that starts or ends with a backtick or a space as it is', () => {
    const paths = ['`lead.md', 'trail.md`', ' both ', '`', ' lead.md', 'a``b`']
    const body = floorSummary({ headSha: HEAD, floors: paths.map(yellow) })
    assert.deepEqual(
      readSummary(body).yellow.map(([path]) => path).sort(),
      [...paths].sort()
    )
  })

  it('leaves out what does not fit in one comment, and counts it', () => {
    const floors = Array.from({ length: 80 }, (_, index) =>
      yellow(`docs/agents/${index}-${'x'.repeat(1000)}.md`)
    )
    const body = floorSummary({ headSha: HEAD, floors })
    assert.ok(body.length <= 65_536)
    const shown = readSummary(body).yellow.length
    assert.ok(shown > 0 && shown < 80)
    assert.match(
      body,
      new RegExp(`^${80 - shown} more files are left out to stay within GitHub's comment limit`, 'm')
    )
  })
})
