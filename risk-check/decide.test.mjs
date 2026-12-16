import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  HEAD,
  OLD,
  approval,
  colorReview,
  commit,
  files,
  merge,
  pr,
  run
} from './builders.mjs'
import { floorRule, globMatcher, parseConfig } from './decide.mjs'

const repoConfig = parseConfig(
  readFileSync(new URL('./testdata/risk-floors.yml', import.meta.url), 'utf8')
)
const botPr = pr({ authorLogin: 'github-actions[bot]', authorIsBot: true })

describe('the approver color', () => {
  it('is required: without one for the head the check fails and names the command', () => {
    const result = run({ reviews: [colorReview('green', { commitId: OLD })] })
    assert.equal(result.state, 'failure')
    assert.equal(result.color, null)
    assert.match(
      result.description,
      /Run \/approver https:\/\/github.com\/o\/r\/pull\/7/
    )
  })

  it('counts only from an account with write access', () => {
    const result = run({ reviews: [colorReview('green', { login: 'mallory' })] })
    assert.equal(result.state, 'failure')
  })

  it('ignores a result whose header names another commit', () => {
    const body = `Approver result for commit ${OLD.slice(0, 7)}: green`
    const result = run({ reviews: [colorReview('green', { body })] })
    assert.equal(result.color, null)
  })

  it('comes from the latest color review of the head', () => {
    const result = run({ reviews: [colorReview('red'), colorReview('green')] })
    assert.equal(result.color, 'green')
    assert.equal(result.state, 'success')
  })
})

describe('minimum colors', () => {
  it('raise the color to the floor of a changed path and mark that file', () => {
    const result = run({
      files: files('packages/server/modules/core/migrations/001.ts', 'src/a.ts'),
      reviews: [colorReview('green')]
    })
    assert.equal(result.color, 'yellow')
    assert.equal(result.state, 'success')
    assert.deepEqual(
      result.raisedBy.map(({ path }) => path),
      ['packages/server/modules/core/migrations/001.ts']
    )
  })

  it('keep .github/ red with no floors file entry', () => {
    const result = run({
      files: files('.github/workflows/x.yml'),
      reviews: [colorReview('green')],
      config: parseConfig('')
    })
    assert.equal(result.color, 'red')
    assert.equal(result.state, 'failure')
  })

  it('apply to the old path of a renamed file, on one target at its new path', () => {
    const result = run({
      files: [{ path: 'docs/x.yml', previousPath: '.github/x.yml' }],
      reviews: [colorReview('green')]
    })
    assert.equal(result.color, 'red')
    assert.deepEqual(result.floors, [
      { path: 'docs/x.yml', name: '.github/x.yml', color: 'red', rule: '.github/' }
    ])
  })
})

describe('a red PR', () => {
  it('fails on the approval of its own author', () => {
    const result = run({ reviews: [colorReview('red'), approval('alice')] })
    assert.equal(result.state, 'failure')
  })

  it('fails on an approval of an earlier commit', () => {
    const result = run({
      reviews: [colorReview('red'), approval('bob', { commitId: OLD })]
    })
    assert.equal(result.state, 'failure')
  })

  it('passes on an approval of the head from another engineer', () => {
    const result = run({ reviews: [colorReview('red'), approval('bob')] })
    assert.equal(result.state, 'success')
  })

  it('fails again once that approval is dismissed', () => {
    const result = run({
      reviews: [
        colorReview('red'),
        approval('bob'),
        approval('bob', { state: 'DISMISSED' })
      ]
    })
    assert.equal(result.state, 'failure')
  })

  it('fails when the approving engineer later requests changes', () => {
    const result = run({
      reviews: [
        colorReview('red'),
        approval('bob'),
        approval('bob', { state: 'CHANGES_REQUESTED' })
      ]
    })
    assert.equal(result.state, 'failure')
  })

  it('does not count a machine account listed in a repo floors file', () => {
    const result = run({
      reviews: [colorReview('red'), approval('SpeckleDevBot')],
      config: repoConfig
    })
    assert.equal(result.state, 'failure')
  })

  it('from a bot fails on one approval', () => {
    const result = run({
      pr: botPr,
      reviews: [colorReview('red', { login: 'bob' }), approval('bob')]
    })
    assert.equal(result.state, 'failure')
  })

  it('from a bot passes on two approvals', () => {
    const result = run({
      pr: botPr,
      reviews: [
        colorReview('red', { login: 'bob' }),
        approval('bob'),
        approval('carol')
      ]
    })
    assert.equal(result.state, 'success')
  })

  it('from an outside contributor fails on one approval', () => {
    const result = run({
      pr: pr({ authorLogin: 'mallory' }),
      reviews: [colorReview('red', { login: 'bob' }), approval('bob')]
    })
    assert.equal(result.state, 'failure')
  })

  it('passes with the emergency label', () => {
    const result = run({
      pr: pr({ labels: ['emergency'], emergencyBy: 'alice' }),
      reviews: [colorReview('red')]
    })
    assert.equal(result.state, 'success')
    assert.equal(result.emergency, true)
  })

  it('gets no pass from an emergency label that a writer outside engineering added', () => {
    const result = run({
      pr: pr({ labels: ['emergency'], emergencyBy: 'dave' }),
      reviews: [colorReview('red')]
    })
    assert.equal(result.state, 'failure')
    assert.equal(result.emergency, false)
    assert.equal(
      result.description,
      'red: needs an approval of a1b2c3d from an engineer other than the author; ' +
        'emergency label not counted'
    )
  })

  it('from a bot gets no pass from the emergency label', () => {
    const result = run({
      pr: { ...botPr, labels: ['emergency'], emergencyBy: 'alice' },
      reviews: [colorReview('red', { login: 'bob' }), approval('bob')]
    })
    assert.equal(result.state, 'failure')
    assert.equal(result.emergency, false)
  })
})

describe('a color review', () => {
  it('from a writer outside engineering does not count on the PR of an engineer', () => {
    const result = run({ reviews: [colorReview('green', { login: 'dave' })] })
    assert.equal(result.state, 'failure')
    assert.equal(
      result.description,
      'No approver color for a1b2c3d. Run /approver https://github.com/o/r/pull/7'
    )
  })

  it('from a writer outside engineering does not lower the red of an engineer', () => {
    const result = run({
      reviews: [colorReview('red'), colorReview('green', { login: 'dave' })]
    })
    assert.equal(result.color, 'red')
    assert.equal(result.state, 'failure')
  })
})

describe('a PR from a machine account', () => {
  it('from Dependabot passes at green without an approval', () => {
    const result = run({ pr: botPr, reviews: [colorReview('green', { login: 'bob' })] })
    assert.equal(result.state, 'success')
  })

  it('from an account the floors file lists under bots passes at green without an approval', () => {
    const result = run({
      pr: pr({ authorLogin: 'SpeckleDevBot' }),
      reviews: [colorReview('green', { login: 'bob' })]
    })
    assert.equal(result.state, 'success')
  })
})

describe('a PR from somebody with write access outside engineering', () => {
  const outside = pr({ authorLogin: 'dave' })
  const own = (color) => colorReview(color, { login: 'dave' })

  it('fails at green without an approval of the head from an engineer', () => {
    const result = run({ pr: outside, reviews: [own('green')] })
    assert.equal(result.color, 'green')
    assert.equal(result.state, 'failure')
    assert.equal(
      result.description,
      'green: a PR from outside engineering needs an approval of a1b2c3d from an engineer'
    )
  })

  it('passes at yellow on an approval of the head from an engineer', () => {
    const result = run({ pr: outside, reviews: [own('yellow'), approval('bob')] })
    assert.equal(result.state, 'success')
  })

  it('does not count an approval from another writer outside engineering', () => {
    const result = run({ pr: outside, reviews: [own('green'), approval('erin')] })
    assert.equal(result.state, 'failure')
  })

  it('gets no pass from the emergency label at red, also when an engineer added it', () => {
    const result = run({
      pr: pr({ authorLogin: 'dave', labels: ['emergency'], emergencyBy: 'bob' }),
      reviews: [own('red')]
    })
    assert.equal(result.state, 'failure')
    assert.equal(result.emergency, false)
  })

  it('passes at red on one approval from an engineer', () => {
    const result = run({ pr: outside, reviews: [own('red'), approval('bob')] })
    assert.equal(result.state, 'success')
  })

  it('cannot approve the red PR of an engineer', () => {
    const result = run({ reviews: [colorReview('red'), approval('dave')] })
    assert.equal(result.state, 'failure')
  })
})

describe('a Dependabot PR', () => {
  const dependabot = pr({ authorLogin: 'dependabot[bot]', authorIsBot: true })

  it('is green with no approver run when it changes only dependency files', () => {
    const result = run({
      pr: dependabot,
      files: files('package.json', 'packages/server/package.json', 'pnpm-lock.yaml')
    })
    assert.equal(result.color, 'green')
    assert.equal(result.state, 'success')
  })

  it('needs the approver when it changes a file under .github/', () => {
    const result = run({
      pr: dependabot,
      files: files('.github/workflows/package.json')
    })
    assert.equal(result.state, 'failure')
    assert.equal(result.color, null)
  })

  it('needs the approver when it changes source code', () => {
    const result = run({
      pr: dependabot,
      files: files('pnpm-lock.yaml', 'packages/server/app.ts')
    })
    assert.equal(result.color, null)
  })
})

describe('a repo floors file', () => {
  const cases = [
    ['packages/server/modules/core/migrations/2026-x.ts', 'yellow'],
    ['packages/server/modules/workspaces/authz/x.ts', 'yellow'],
    ['packages/shared/src/authz/policies/x.ts', 'yellow'],
    ['AGENTS.md', 'yellow'],
    ['agents/skills/approver/SKILL.md', 'yellow'],
    ['.claude/settings.json', 'yellow'],
    ['.betterleaks.toml', 'yellow'],
    ['packages/frontend-3/components/agents/AgentCard.vue', null],
    ['packages/frontend-3/pages/index.vue', null]
  ]
  for (const [path, color] of cases) {
    it(`gives ${path} the minimum color ${color}`, () => {
      assert.equal(floorRule({ path, config: repoConfig })?.color ?? null, color)
    })
  }
})

describe('a PR that changes the floors file', () => {
  const unreadable = { text: 'yellow:\n  src/**\n' }
  const approved = {
    files: files('.github/risk-floors.yml'),
    reviews: [colorReview('red'), approval('bob')]
  }

  it('fails while the file at its head has a line the check cannot read', () => {
    const result = run({ ...approved, headFloors: unreadable })
    assert.equal(result.state, 'failure')
    assert.equal(
      result.description,
      'This PR breaks the floors file: .github/risk-floors.yml line 2: ' +
        'expected one of "yellow:", "red:", "bots:" or "  - <value>"'
    )
    assert.equal(result.color, 'red')
  })

  it('fails while the file at its head has a path the check cannot match', () => {
    const result = run({
      ...approved,
      headFloors: { text: 'red:\n  - src/a**b\n' }
    })
    assert.equal(result.state, 'failure')
    assert.match(result.description, /whole path segment: src\/a\*\*b/)
  })

  it('does not pass on the emergency label', () => {
    const result = run({
      pr: pr({ labels: ['emergency'], emergencyBy: 'alice' }),
      files: files('.github/risk-floors.yml'),
      reviews: [colorReview('red')],
      headFloors: unreadable
    })
    assert.equal(result.state, 'failure')
    assert.equal(result.emergency, false)
  })

  it('passes on its approval when the file at its head reads', () => {
    const result = run({ ...approved, headFloors: { text: 'red:\n  - src/**\n' } })
    assert.equal(result.state, 'success')
  })

  it('fails when the check got no file at its head, also with the emergency label', () => {
    const result = run({
      pr: pr({ labels: ['emergency'], emergencyBy: 'alice' }),
      files: files('.github/risk-floors.yml'),
      reviews: [colorReview('red')],
      headFloors: { unread: 'HTTP 502' }
    })
    assert.equal(result.state, 'failure')
    assert.equal(result.emergency, false)
    assert.equal(
      result.description,
      'The check could not read the floors file of this PR (HTTP 502); run it again'
    )
  })
})

describe('the floors file format', () => {
  it('rejects a list item without a dash', () => {
    assert.throws(() => parseConfig('yellow:\n  migrations/**\n'), /line 2/)
  })

  it('rejects an unknown section', () => {
    assert.throws(() => parseConfig('green:\n  - a\n'), /line 1/)
  })

  it('rejects a "**" inside a path segment', () => {
    assert.throws(() => parseConfig('red:\n  - src/a**b\n'), /whole path segment/)
  })

  const globCases = [
    ['**/migrations/**', 'migrations/1.ts', true],
    ['**/migrations/**', 'a/b/migrations/c/1.ts', true],
    ['packages/*/auth/**', 'packages/server/auth/x.ts', true],
    ['packages/*/auth/**', 'packages/a/b/auth/x.ts', false],
    ['src/?.ts', 'src/😀.ts', true],
    ['src/??.ts', 'src/😀.ts', true],
    ['src/???.ts', 'src/😀.ts', false],
    ['.betterleaks.toml', 'x.betterleaks.toml', false]
  ]
  for (const [glob, path, expected] of globCases) {
    it(`${expected ? 'matches' : 'does not match'} ${path} with ${glob}`, () => {
      assert.equal(globMatcher(glob)(path), expected)
    })
  }

  it('matches a path with a line break in it, before and after the named segment', () => {
    for (const path of [
      'db/migrations/a\nb.sql',
      'db/migrations/a\rb.sql',
      'db\n/migrations/1.sql',
      'db\u2028x/migrations/1.sql',
      'db/migrations/\u2029/1.sql'
    ]) {
      assert.equal(globMatcher('**/migrations/**')(path), true, JSON.stringify(path))
    }
  })
})

describe('the code review line', () => {
  const head7 = HEAD.slice(0, 7)
  const EARLIER = '1234567890abcdef1234567890abcdef12345678'
  const BASE_TIP = '9999999999999999999999999999999999999999'
  const FEATURE = '8888888888888888888888888888888888888888'
  const described = (description, overrides = {}) => pr({ description, ...overrides })
  const green = [colorReview('green')]
  const missing = `The description must end with "Reviewed at ${head7}" (the pr skill writes it)`
  const old = (named) =>
    `The description ends with "Reviewed at ${named}"; the newest commit is ${head7}. ` +
    `Review it, then end with "Reviewed at ${head7}"`

  it('fails a PR that would pass when the description has none', () => {
    const result = run({ pr: described('Summary.'), reviews: green })
    assert.equal(result.state, 'failure')
    assert.equal(result.color, 'green')
    assert.equal(result.description, missing)
  })

  it('fails when the line is not the last line', () => {
    const result = run({
      pr: described(`Reviewed at ${head7}\n\nOne more thing.`),
      reviews: green
    })
    assert.equal(result.description, missing)
  })

  it('fails when the line names a commit that is not one of the PR', () => {
    const result = run({
      pr: described(`Reviewed at ${OLD}`),
      reviews: green,
      commits: [commit(HEAD, [EARLIER, false])]
    })
    assert.equal(result.state, 'failure')
    assert.equal(result.description, old('fffffff'))
  })

  it('passes on the newest commit, with backticks, a full sha and blank lines around it', () => {
    for (const line of [`Reviewed at \`${head7}\``, `  Reviewed at ${HEAD}  `]) {
      const result = run({
        pr: described(`Summary.\r\n\r\n${line}\r\n\n`),
        reviews: green
      })
      assert.equal(result.state, 'success', line)
    }
  })

  it('passes on an earlier commit when only merges from the base branch follow it', () => {
    const result = run({
      pr: described(`Reviewed at ${EARLIER.slice(0, 7)}`),
      reviews: green,
      commits: [
        commit(EARLIER, [OLD, true]),
        commit(FEATURE, [EARLIER, false], [BASE_TIP, true]),
        commit(HEAD, [FEATURE, false], [BASE_TIP, true])
      ]
    })
    assert.equal(result.state, 'success')
  })

  it('fails on an earlier commit when a merge of another branch follows it', () => {
    const result = run({
      pr: described(`Reviewed at ${EARLIER.slice(0, 7)}`),
      reviews: green,
      commits: [
        commit(EARLIER, [OLD, true]),
        commit(HEAD, [EARLIER, false], [FEATURE, false])
      ]
    })
    assert.equal(result.description, old('1234567'))
  })

  it('fails on an earlier commit when an ordinary commit follows it', () => {
    const result = run({
      pr: described(`Reviewed at ${EARLIER.slice(0, 7)}`),
      reviews: green,
      commits: [commit(EARLIER, [OLD, true]), commit(HEAD, [EARLIER, false])]
    })
    assert.equal(result.state, 'failure')
  })

  it('fails on the last listed commit when it is not the head', () => {
    const result = run({
      pr: described(`Reviewed at ${EARLIER.slice(0, 7)}`),
      reviews: green,
      commits: [commit(OLD, [BASE_TIP, true]), commit(EARLIER, [OLD, false])]
    })
    assert.equal(result.description, old('1234567'))
  })

  it('fails on an earlier commit with more than 20 merges from the base branch after it', () => {
    const later = (count) =>
      Array.from({ length: count }, (_, index) =>
        commit(
          index === count - 1 ? HEAD : `${index}`.padStart(40, '7'),
          [EARLIER, false],
          [BASE_TIP, true]
        )
      )
    const traced = (count) =>
      run({
        pr: described(`Reviewed at ${EARLIER.slice(0, 7)}`),
        reviews: green,
        commits: [commit(EARLIER, [OLD, true]), ...later(count)]
      })
    assert.equal(traced(20).state, 'success')
    assert.equal(traced(21).description, old('1234567'))
  })

  it('fails on an earlier commit when the check got no list of commits', () => {
    const result = run({
      pr: described(`Reviewed at ${EARLIER.slice(0, 7)}`),
      reviews: green
    })
    assert.equal(result.description, old('1234567'))
  })

  it('is not waived by the emergency label', () => {
    const result = run({
      pr: described('Summary.', { labels: ['emergency'], emergencyBy: 'alice' }),
      reviews: [colorReview('red')]
    })
    assert.equal(result.state, 'failure')
    assert.equal(result.emergency, false)
    assert.equal(result.description, missing)
  })

  it('comes after the other failures', () => {
    const noColor = run({ pr: described('Summary.') })
    assert.match(noColor.description, /^No approver color/)
    const brokenFloors = run({
      pr: described('Summary.'),
      files: files('.github/risk-floors.yml'),
      reviews: [colorReview('red'), approval('bob')],
      headFloors: { text: 'nope\n' }
    })
    assert.match(brokenFloors.description, /^This PR breaks the floors file/)
  })

  it('is not needed on a PR from a fork', () => {
    const result = run({
      pr: described('Summary.', { authorLogin: 'mallory', fromFork: true }),
      reviews: [approval('bob')]
    })
    assert.equal(result.state, 'success')
  })

  it('is not needed on a Dependabot dependency update', () => {
    const result = run({
      pr: described('Bumps x.', { authorLogin: 'dependabot[bot]', authorIsBot: true }),
      files: files('package.json')
    })
    assert.equal(result.state, 'success')
  })

  it('is not needed on a hotfix PR of exact copies', () => {
    const file = { path: 'src/a.ts', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }
    const result = run({
      pr: described('Hotfix.', { baseRef: 'hotfix-1', headRef: 'alice/pick' }),
      picks: [{ sourceGated: true, copy: [file], source: [file] }]
    })
    assert.equal(result.state, 'success')
  })
})

describe('after the merge', () => {
  const green = colorReview('green')
  const merged = (input) =>
    run({ reviews: [green], merge: merge(), ...input }).afterMerge

  it('owes a review when the branch requires an approval and the PR has none', () => {
    assert.deepEqual(merged({}), { owes: true, reviewed: false })
  })

  it('owes none with an approval of the head from another engineer', () => {
    const result = merged({ reviews: [green, approval('bob')] })
    assert.deepEqual(result, { owes: false, reviewed: true })
  })

  const notCounted = [
    ['the author', [approval('alice')]],
    ['an account GitHub calls a bot', [approval('bob', { isBot: true })]],
    ['a machine account in the floors file', [approval('SpeckleDevBot')]],
    ['an account without write access', [approval('mallory')]],
    ['a writer outside engineering', [approval('dave')]],
    ['an earlier commit', [approval('bob', { commitId: OLD })]],
    [
      'a reviewer who later requested changes',
      [approval('bob'), approval('bob', { state: 'CHANGES_REQUESTED' })]
    ],
    ['a dismissed approval', [approval('bob'), approval('bob', { state: 'DISMISSED' })]]
  ]
  for (const [who, reviews] of notCounted) {
    it(`does not count an approval from ${who}`, () => {
      const result = merged({ reviews: [green, ...reviews] })
      assert.deepEqual(result, { owes: true, reviewed: false })
    })
  }

  it('owes a review when the branch requires two approvals and the PR has one', () => {
    const result = merged({
      reviews: [green, approval('bob')],
      merge: merge({ requiredApprovals: 2 })
    })
    assert.equal(result.owes, true)
  })

  it('owes none on a branch that requires no approval', () => {
    const result = merged({ merge: merge({ requiredApprovals: 0 }) })
    assert.deepEqual(result, { owes: false, reviewed: false })
  })

  it('owes a review when the evaluation fails or passes on the emergency label', () => {
    assert.equal(
      merged({ reviews: [], merge: merge({ requiredApprovals: 0 }) }).owes,
      true
    )
    const emergency = merged({
      pr: pr({ labels: ['emergency'], emergencyBy: 'alice' }),
      reviews: [colorReview('red')],
      merge: merge({ requiredApprovals: 0 })
    })
    assert.equal(emergency.owes, true)
  })

  it('owes a review, and settles none, when the check could not read the rules of the branch', () => {
    const result = merged({
      reviews: [green, approval('bob')],
      merge: merge({ requiredApprovals: null })
    })
    assert.deepEqual(result, { owes: true, reviewed: false })
  })

  it('takes no later color review from the author as the review after an emergency', () => {
    const result = merged({
      pr: pr({ labels: ['emergency'], emergencyBy: 'alice' }),
      reviews: [colorReview('red'), colorReview('green')],
      merge: merge({ requiredApprovals: 0 })
    })
    assert.equal(result.reviewed, false)
  })

  it('settles a review with the count the gate asks for the color', () => {
    const outsider = pr({ authorLogin: 'mallory' })
    const green = colorReview('green', { login: 'bob' })
    assert.deepEqual(merged({ pr: outsider, reviews: [green, approval('bob')] }), {
      owes: false,
      reviewed: true
    })
    const red = [colorReview('red', { login: 'bob' }), approval('bob')]
    assert.equal(merged({ pr: outsider, reviews: red }).reviewed, false)
    assert.equal(
      merged({ pr: outsider, reviews: [...red, approval('carol')] }).reviewed,
      true
    )
  })

  it('is only worked out for a merged PR', () => {
    assert.equal(run({ reviews: [green] }).afterMerge, undefined)
  })
})
