import { parseConfig } from './decide.mjs'
import { ENGINEER_ROLES, api, labelAddedBy, paginate, unless404 } from './github.mjs'
import { reviewedCommit } from './review-line.mjs'

const FLOORS_FILE = '.github/risk-floors.yml'
const { GITHUB_REPOSITORY, HEAD_SHA } = process.env

const loadBots = async ({ defaultBranch }) =>
  parseConfig(
    await api({
      path: `/contents/${FLOORS_FILE}?ref=${defaultBranch}`,
      raw: true
    }).catch(unless404(''))
  ).bots

// As in the normal gate, a machine account is never an engineer, whatever its role.
const isEngineer = async ({ login, bots }) =>
  Boolean(login) &&
  !login.endsWith('[bot]') &&
  !bots.includes(login) &&
  ENGINEER_ROLES.has(
    (await api({ path: `/collaborators/${encodeURIComponent(login)}/permission` }))
      .role_name
  )

// A PR that changes the floors file can make the run fail on purpose, so it gets
// no pass; nor does a PR whose changed files the check cannot list in full. The
// normal gate does not waive the code review line, so neither does this pass. As in
// the normal gate, the label counts only on an engineer's PR and only when an
// engineer added it.
const passes = async ({ number, head, base, labels, user }) => {
  if (head.repo?.full_name !== GITHUB_REPOSITORY) return false
  if (!labels.some(({ name }) => name === 'emergency')) return false
  const bots = await loadBots({ defaultBranch: base.repo.default_branch })
  const [{ changed_files, body }, files, byEngineer, labeler] = await Promise.all([
    api({ path: `/pulls/${number}` }),
    paginate({ path: `/pulls/${number}/files` }),
    isEngineer({ login: user.login, bots }),
    labelAddedBy({ number, label: 'emergency' })
  ])
  const reviewed = reviewedCommit(body)
  return (
    byEngineer &&
    (await isEngineer({ login: labeler, bots })) &&
    Boolean(reviewed && head.sha.startsWith(reviewed)) &&
    files.length >= changed_files &&
    !files.some(({ filename, previous_filename }) =>
      [filename, previous_filename].includes(FLOORS_FILE)
    )
  )
}

const emergencyPass = async () => {
  const pulls = (await paginate({ path: '/pulls' })).filter(
    ({ head }) => head.sha === HEAD_SHA
  )
  for (const pull of pulls) if (!(await passes(pull))) return false
  return pulls.length > 0
}

console.log(
  String(
    await emergencyPass().catch((error) => {
      console.error(error.message)
      return false
    })
  )
)
