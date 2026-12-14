import { COLORS } from './decide.mjs'

export const SUMMARY_MARKER = '<!-- risk-check:floor-summary -->'

// GitHub refuses a comment body over 65,536 characters, and a PR can change 3,000
// files. The cut leaves room for the headings and the closing lines, and the run
// log prints every floor.
const MAX_LIST_LENGTH = 60_000

// A changed path is text from the PR author. Control and format characters show as
// escapes, so a path cannot break its line or reorder what the reader sees (bidi),
// and a code span fenced longer than any backtick run in the path keeps it literal:
// no HTML, link or mention.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

const code = (text) => {
  const shown = text.replace(
    HIDDEN,
    (char) => `\\u{${char.codePointAt(0).toString(16)}}`
  )
  const longest = Math.max(0, ...(shown.match(/`+/g) ?? []).map(({ length }) => length))
  const fence = '`'.repeat(longest + 1)
  // Markdown drops one space at each end of a code span that has both.
  const pad = /^[ `]|[ `]$/.test(shown) ? ' ' : ''
  return `${fence}${pad}${shown}${pad}${fence}`
}

const entry = ({ path, name, rule }) =>
  name === path
    ? `- ${code(path)} matches ${code(rule)}`
    : `- ${code(path)}: its old name ${code(name)} matches ${code(rule)}`

const changedFiles = (count) => `${count} changed ${count === 1 ? 'file' : 'files'}`

const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

const FOOTER = 'For information only: this comment needs no reply.'

// No time or run link in the body, and the paths in a fixed order: a rerun that
// finds the same floors compares equal and writes nothing.
export const floorSummary = ({ headSha, floors }) => {
  const title = `${SUMMARY_MARKER}\n**Minimum colors at ${headSha.slice(0, 7)}:**`
  if (!floors) {
    return `${title} none apply, because the risk check colors this PR green itself.\n\n${FOOTER}`
  }
  if (!floors.length) return `${title} none apply to the changed files.\n\n${FOOTER}`
  const top = COLORS.findLast((color) => floors.some((floor) => floor.color === color))
  const verb = floors.length === 1 ? 'has' : 'have'
  const lines = [
    `${title} ${changedFiles(floors.length)} ${verb} a minimum color, so this PR is at least ${top}.`
  ]
  let length = 0
  let left = 0
  for (const color of [...COLORS].reverse()) {
    const group = floors.filter((floor) => floor.color === color).sort(byPath)
    if (!group.length) continue
    const approval = color === 'red' ? ', so another engineer approves the latest commit' : ''
    const heading = `**${color[0].toUpperCase()}${color.slice(1)}**, ${changedFiles(group.length)}${approval}:`
    lines.push('', heading)
    for (const floor of group) {
      const line = entry(floor)
      if (left || length + line.length > MAX_LIST_LENGTH) {
        left++
        continue
      }
      lines.push(line)
      length += line.length + 1
    }
  }
  if (left) {
    const files = left === 1 ? '1 more file is' : `${left} more files are`
    lines.push(
      '',
      `${files} left out to stay within GitHub's comment limit; the run log lists every one.`
    )
  }
  return [...lines, '', FOOTER].join('\n')
}
