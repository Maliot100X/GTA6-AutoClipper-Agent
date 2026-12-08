// Core logic of the GTA6 AutoClipper Orca plugin. No Orca imports: every function takes plain values so
// it can be tested outside Orca. It never deletes or edits files of the plugin folder (Orca's immutable install).
import { spawn, execFile } from 'node:child_process'
import {
  chmodSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const STATE_DIR = (home = homedir()) => join(home, '.gta6-clipper-orca')
const STATE_FILE = (home) => join(STATE_DIR(home), 'installed-skills.json')

// Never overwritten or removed from an existing working copy: the user's own data (same as install.sh keeps them).
const USER_OWNED = new Set(['.env', '.venv', 'bin', 'jobs', 'out', 'downloads', 'models', '__pycache__'])
const SKIP_COPY = new Set(['.git', 'node_modules', 'worker', 'orca-plugin.json', 'README-ORCA.md'])

export const GTAVI_SCRIPTS = [
  'trends', 'streams', 'moments', 'cut', 'check', 'live', 'twitch',
  'payouts', 'questions', 'translate', 'secrets_map', 'facecam'
]

// Same global skill folders Orca's own skill installer uses (and pstack-orca): claude is install.sh's default.
export function agentRoots(home = homedir()) {
  return [
    { agent: 'claude', agentHome: join(home, '.claude'), skills: join(home, '.claude', 'skills') },
    { agent: 'codex', agentHome: join(home, '.codex'), skills: join(home, '.agents', 'skills') },
    { agent: 'antigravity', agentHome: join(home, '.gemini'), skills: join(home, '.gemini', 'config', 'skills') },
    { agent: 'cursor', agentHome: join(home, '.cursor'), skills: join(home, '.cursor', 'skills') },
    { agent: 'grok', agentHome: join(home, '.grok'), skills: join(home, '.grok', 'skills') }
  ]
}

export function resolveConfig(settings = {}, home = homedir()) {
  const installDir = (settings.installDir && String(settings.installDir).trim()) || join(home, 'GTA6-AutoClipper-Agent')
  const wanted = String(settings.agents ?? 'claude,codex,antigravity,cursor,grok')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return {
    home,
    installDir: installDir.startsWith('~') ? join(home, installDir.slice(1)) : resolve(installDir),
    wanted,
    launchAgent: (settings.launchAgent && String(settings.launchAgent).trim()) || 'claude',
    withPot: settings.withPot === true,
    whisperPrefetch: settings.whisperPrefetch === true,
    keys: {
      YOUTUBE_API_KEY: settings.youtubeApiKey,
      SUPADATA_API_KEY: settings.supadataApiKey,
      POSTPONE_API_KEY: settings.postponeApiKey,
      FIRECRAWL_API_KEY: settings.firecrawlApiKey
    }
  }
}

const q = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`

function which(cmd) {
  const dirs = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')
  for (const d of dirs) {
    const p = join(d, cmd)
    try { if (statSync(p).isFile()) return p } catch { /* not here */ }
  }
  return null
}

function run(file, args, opts = {}) {
  return new Promise((done) => {
    execFile(file, args, { timeout: 60000, maxBuffer: 4 * 1024 * 1024, ...opts }, (error, stdout, stderr) => {
      done({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout), stderr: String(stderr), error })
    })
  })
}

export const isUserClone = (dir) => existsSync(join(dir, '.git'))

// Copies the repo files shipped in the plugin to the working copy. Existing files are refreshed except user-owned data.
// A real git clone at the target is left alone (the user's own checkout is the source of truth).
export function syncRepo(cfg, from = PLUGIN_ROOT) {
  if (isUserClone(cfg.installDir)) return { synced: false, reason: `${cfg.installDir} is a git clone; left untouched`, files: 0 }
  mkdirSync(cfg.installDir, { recursive: true })
  let files = 0
  const walk = (src, dst, top) => {
    for (const name of readdirSync(src)) {
      if (top && SKIP_COPY.has(name)) continue
      if (USER_OWNED.has(name) && existsSync(join(dst, name))) continue
      const s = join(src, name), d = join(dst, name)
      const st = lstatSync(s)
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { mkdirSync(d, { recursive: true }); walk(s, d, false) }
      else { cpSync(s, d, { force: true }); chmodSync(d, st.mode & 0o777); files++ }
    }
  }
  walk(from, cfg.installDir, true)
  for (const rel of ['install.sh', 'scripts/blur_layout.sh', 'scripts/gtavi.sh', 'scripts/helpers/postpone.sh', 'scripts/helpers/supadata.sh', 'scripts/helpers/yt.sh']) {
    try { chmodSync(join(cfg.installDir, rel), 0o755) } catch { /* missing file is reported by status */ }
  }
  return { synced: true, files }
}

function readState(home) {
  try { return JSON.parse(readFileSync(STATE_FILE(home), 'utf8')) } catch { return { added: [] } }
}
function writeState(home, state) {
  mkdirSync(STATE_DIR(home), { recursive: true })
  writeFileSync(STATE_FILE(home), JSON.stringify(state, null, 2))
}

// Copies skills/* into each agent's skills folder. Existing skills are kept, exactly like install.sh.
export function placeSkills(cfg, from = PLUGIN_ROOT) {
  const srcRoot = join(from, 'skills')
  const names = readdirSync(srcRoot).filter((n) => statSync(join(srcRoot, n)).isDirectory())
  const state = readState(cfg.home)
  const report = []
  for (const root of agentRoots(cfg.home)) {
    if (!cfg.wanted.includes(root.agent)) continue
    // claude is install.sh's default target, so it is always served; the others only when the agent is installed.
    if (root.agent !== 'claude' && !existsSync(root.agentHome)) { report.push(`${root.agent}: skipped (no ${root.agentHome})`); continue }
    mkdirSync(root.skills, { recursive: true })
    let added = 0, kept = 0
    for (const n of names) {
      const target = join(root.skills, n)
      if (existsSync(target)) { kept++; continue }
      cpSync(join(srcRoot, n), target, { recursive: true })
      if (!state.added.includes(target)) state.added.push(target)
      added++
    }
    report.push(`${root.agent}: ${added} added, ${kept} kept in ${root.skills}`)
  }
  writeState(cfg.home, state)
  return report
}

export function removeSkills(cfg) {
  const state = readState(cfg.home)
  let removed = 0
  for (const p of state.added) {
    // Only what this plugin copied, and only if it still looks like a skill folder.
    if (existsSync(join(p, 'SKILL.md'))) { rmSync(p, { recursive: true, force: true }); removed++ }
  }
  writeState(cfg.home, { added: [] })
  return removed
}

export function missingSystemTools() {
  return ['python3', 'ffmpeg', 'git', 'curl'].filter((t) => !which(t))
}

// install.sh run as the repo's own installer, from the working copy (SELF_DIR rule), logged to a file because pip + model
// downloads take minutes. System packages need sudo, so they are skipped here (SKIP_SYSTEM=1) and done by the terminal command.
export function startInstall(cfg) {
  const missing = missingSystemTools()
  if (missing.length) return { started: false, missing }
  mkdirSync(STATE_DIR(cfg.home), { recursive: true })
  const logFile = join(STATE_DIR(cfg.home), 'install.log')
  const fd = openSync(logFile, 'w')
  const env = {
    ...process.env,
    INSTALL_DIR: cfg.installDir,
    SKILLS_DIR: agentRoots(cfg.home)[0].skills,
    SKIP_SYSTEM: '1',
    WITH_POT: cfg.withPot ? '1' : '0',
    WHISPER_PREFETCH: cfg.whisperPrefetch ? '1' : '0'
  }
  const child = spawn('bash', [join(cfg.installDir, 'install.sh')], { cwd: cfg.installDir, env, detached: true, stdio: ['ignore', fd, fd] })
  child.unref()
  return { started: true, pid: child.pid, logFile }
}

export function tailInstallLog(cfg, lines = 12) {
  try { return readFileSync(join(STATE_DIR(cfg.home), 'install.log'), 'utf8').split('\n').slice(-lines).join('\n') } catch { return '(no install log yet)' }
}

export async function status(cfg) {
  const out = []
  const mark = (ok) => (ok ? 'OK  ' : 'MISS')
  for (const t of ['python3', 'ffmpeg', 'ffprobe', 'git', 'curl']) out.push(`${mark(!!which(t))} system ${t}`)
  const dir = cfg.installDir
  out.push(`${mark(existsSync(join(dir, 'install.sh')))} working copy ${dir}${isUserClone(dir) ? ' (git clone)' : ''}`)
  const v = join(dir, '.venv', 'bin')
  out.push(`${mark(existsSync(join(v, 'python')))} venv ${join(dir, '.venv')}`)
  for (const [label, file] of [['yt-dlp', 'yt-dlp'], ['scenedetect', 'scenedetect']]) out.push(`${mark(existsSync(join(v, file)))} ${label}`)
  if (existsSync(join(v, 'python'))) {
    for (const m of ['faster_whisper', 'trendspy']) {
      const r = await run(join(v, 'python'), ['-c', `import ${m}`])
      out.push(`${mark(r.code === 0)} python module ${m}`)
    }
  }
  out.push(`${mark(existsSync(join(dir, 'bin', 'auto-editor')) || existsSync(join(v, 'auto-editor')))} auto-editor`)
  const envFile = join(dir, '.env')
  if (existsSync(envFile)) {
    const set = readFileSync(envFile, 'utf8').split('\n').filter((l) => /^[A-Z_]+_KEY=.+/.test(l)).map((l) => l.split('=')[0])
    out.push(`OK   .env present; keys filled: ${set.join(', ') || 'none'}`)
  } else out.push('MISS .env (run "Set up .env")')
  const state = readState(cfg.home)
  out.push(`skills placed by this plugin: ${state.added.length}`)
  for (const root of agentRoots(cfg.home)) {
    const n = existsSync(root.skills) ? readdirSync(root.skills).filter((x) => x.startsWith('gtavi-') || x.startsWith('gta6-')).length : 0
    out.push(`     ${root.agent}: ${n} GTA6 skills in ${root.skills}`)
  }
  return out.join('\n')
}

// Writes .env like install.sh step 6 (copy .env.example, chmod 600), then fills the keys given in settings.
// Values are never returned or logged: only key names.
export function setupEnv(cfg) {
  const envFile = join(cfg.installDir, '.env')
  const example = join(cfg.installDir, '.env.example')
  let text = existsSync(envFile) ? readFileSync(envFile, 'utf8') : existsSync(example) ? readFileSync(example, 'utf8') : ''
  const filled = []
  for (const [key, raw] of Object.entries(cfg.keys)) {
    const value = typeof raw === 'string' ? raw.trim() : ''
    if (!value || /[\r\n]/.test(value)) continue
    const line = `${key}=${value}`
    const re = new RegExp(`^${key}=.*$`, 'm')
    text = re.test(text) ? text.replace(re, () => line) : `${text.replace(/\n?$/, '\n')}${line}\n`
    filled.push(key)
  }
  mkdirSync(cfg.installDir, { recursive: true })
  writeFileSync(envFile, text, { mode: 0o600 })
  chmodSync(envFile, 0o600)
  return { envFile, filled }
}

// Non-network checks of every shipped script: syntax of all Python and shell files and the usage path of each shell tool.
export async function selfTest(cfg) {
  const dir = existsSync(join(cfg.installDir, 'install.sh')) ? cfg.installDir : PLUGIN_ROOT
  const py = existsSync(join(cfg.installDir, '.venv', 'bin', 'python')) ? join(cfg.installDir, '.venv', 'bin', 'python') : which('python3')
  const results = []
  const walk = (d, acc = []) => {
    for (const n of readdirSync(d)) {
      if (n === '.git' || n === 'node_modules' || n === '.venv') continue
      const p = join(d, n)
      statSync(p).isDirectory() ? walk(p, acc) : acc.push(p)
    }
    return acc
  }
  const all = walk(dir)
  const pys = all.filter((f) => f.endsWith('.py')), shs = all.filter((f) => f.endsWith('.sh'))
  if (py) for (const f of pys) {
    const r = await run(py, ['-c', 'import ast,sys;ast.parse(open(sys.argv[1],encoding="utf-8-sig").read())', f])
    results.push({ name: `python syntax ${f.slice(dir.length + 1)}`, ok: r.code === 0, detail: r.stderr.trim().split('\n').pop() })
  } else results.push({ name: 'python3 available', ok: false, detail: 'python3 not found' })
  for (const f of shs) {
    const r = await run('bash', ['-n', f])
    results.push({ name: `bash syntax ${f.slice(dir.length + 1)}`, ok: r.code === 0, detail: r.stderr.trim() })
  }
  // Usage paths: each must fail fast with its own message and never touch the network.
  const usage = [
    ['scripts/gtavi.sh', [], /script name/],
    ['scripts/blur_layout.sh', [], /input/],
    ['scripts/helpers/yt.sh', [], /usage/],
    ['scripts/helpers/supadata.sh', [], /usage|Usage/],
    ['scripts/helpers/postpone.sh', [], /usage/]
  ]
  for (const [rel, args, re] of usage) {
    const r = await run('bash', [join(dir, rel), ...args], { env: { ...process.env, YOUTUBE_API_KEY: '', SUPADATA_API_KEY: '', POSTPONE_API_KEY: '' } })
    results.push({ name: `usage path ${rel}`, ok: r.code !== 0 && re.test(r.stderr + r.stdout), detail: (r.stderr + r.stdout).trim().split('\n')[0] })
  }
  const exec = ['install.sh', 'scripts/blur_layout.sh', 'scripts/gtavi.sh', 'scripts/helpers/postpone.sh', 'scripts/helpers/supadata.sh', 'scripts/helpers/yt.sh']
  for (const rel of exec) {
    let ok = false
    try { ok = (statSync(join(dir, rel)).mode & 0o111) !== 0 } catch { /* missing */ }
    results.push({ name: `executable bit ${rel}`, ok, detail: '' })
  }
  return { dir, results, failed: results.filter((r) => !r.ok) }
}

// What the terminal shows: cd to the working copy, load .env like the README says, then the tool. `tail` stays unsent
// so the person types the arguments (the palette has no argument prompt).
export function terminalLine(cfg, tool) {
  const d = q(cfg.installDir)
  const prefix = `cd ${d} && { set -a; [ -f .env ] && . ./.env; set +a; } && `
  const venv = `{ [ -f .venv/bin/activate ] && . .venv/bin/activate || true; } && export PATH="$PWD/bin:$PATH" && `
  return prefix + venv + tool
}

export const TOOLS = {
  ...Object.fromEntries(GTAVI_SCRIPTS.map((s) => [`run.${s}`, { title: `GTA6: ${s}.py (gtavi)`, line: `scripts/gtavi.sh ${s} ` }])),
  'run.blurLayout': { title: 'GTA6: Blur full-view layout (blur_layout.sh)', line: 'scripts/blur_layout.sh ' },
  'run.yt': { title: 'GTA6: YouTube Data API helper (yt.sh)', line: 'scripts/helpers/yt.sh ' },
  'run.supadata': { title: 'GTA6: Supadata helper (supadata.sh)', line: 'scripts/helpers/supadata.sh ' },
  'run.postpone': { title: 'GTA6: Postpone helper (postpone.sh)', line: 'scripts/helpers/postpone.sh ' },
  'run.score': { title: 'GTA6: Viral score example (score.py)', line: 'python examples/clip-2026-11-20/score.py ' },
  'run.autoEditor': { title: 'GTA6: auto-editor', line: 'auto-editor ' },
  'run.ytdlp': { title: 'GTA6: yt-dlp', line: 'yt-dlp ' },
  'run.scenedetect': { title: 'GTA6: PySceneDetect', line: 'scenedetect ' }
}
