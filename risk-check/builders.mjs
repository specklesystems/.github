import { decide, parseConfig } from './decide.mjs'

export const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
export const OLD = 'ffffffffffffffffffffffffffffffffffffffff'

export const config = parseConfig(`
yellow:
  - "**/migrations/**"
bots:
  - SpeckleDevBot
`)

export const pr = (overrides = {}) => ({
  headSha: HEAD,
  url: 'https://github.com/o/r/pull/7',
  authorLogin: 'alice',
  authorIsBot: false,
  labels: [],
  emergencyBy: null,
  baseRef: 'main',
  headRef: 'alice/change',
  headGated: false,
  fromFork: false,
  description: `Summary.\n\nReviewed at ${HEAD.slice(0, 7)}`,
  ...overrides
})

export const commit = (sha, ...parents) => ({
  sha,
  parents: parents.map(([parentSha, onBase]) => ({ sha: parentSha, onBase }))
})

export const merge = (overrides = {}) => ({ requiredApprovals: 1, ...overrides })

export const colorReview = (color, overrides = {}) => ({
  login: 'alice',
  state: 'COMMENTED',
  commitId: HEAD,
  body: `Approver result for commit ${HEAD.slice(0, 7)}: ${color}\n\n1 finding.`,
  ...overrides
})

export const approval = (login, overrides = {}) => ({
  login,
  state: 'APPROVED',
  commitId: HEAD,
  body: '',
  ...overrides
})

export const writers = new Set(['alice', 'bob', 'carol', 'dave', 'erin', 'SpeckleDevBot'])
// SpeckleDevBot has the role too, so the tests show that the floors file still
// keeps a machine account from counting.
export const engineers = new Set(['alice', 'bob', 'carol', 'SpeckleDevBot'])
export const files = (...paths) => paths.map((path) => ({ path }))

export const run = (input) =>
  decide({
    pr: pr(),
    files: files('src/a.ts'),
    reviews: [],
    writers,
    engineers,
    config,
    ...input
  })

// Reads a floor summary as Markdown shows it, so a fence that breaks fails the test:
// the text of the code spans of each list line, under the color of its heading.
export const readSummary = (body) => {
  const sections = {}
  let color = null
  for (const line of body.split('\n')) {
    const heading = /^\*\*(Red|Yellow)\*\*, /.exec(line)
    if (heading) sections[(color = heading[1].toLowerCase())] = []
    if (!line.startsWith('- ')) continue
    const spans = [...line.matchAll(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g)].map(
      ([, , text]) =>
        (/^ .* $/.test(text) && text.trim() ? text.slice(1, -1) : text).replace(
          /\\u\{([0-9a-f]+)\}/g,
          (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16))
        )
    )
    sections[color].push(spans)
  }
  return sections
}
