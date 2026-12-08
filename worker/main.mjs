// Orca worker for GTA6 AutoClipper Agent. Registers one palette command per repo capability.
// Heavy or interactive tools open an Orca terminal (no timeout, real TTY, sudo prompts work); light checks run here.
import {
  TOOLS, placeSkills, removeSkills, resolveConfig, selfTest, setupEnv, startInstall,
  status, syncRepo, tailInstallLog, terminalLine, missingSystemTools, PLUGIN_ROOT, agentRoots
} from './core.mjs'

const MASTER_PROMPT =
  'Load the gta6-clipper-master-guide skill and run one clip job. Follow its steps: trend radar, find source, cut a ' +
  '60-90 s full-view clip, check.py PASS, write the SEO pack, then wait for my explicit yes before any posting.'

export default function activate(orca) {
  const call = (method, params) => orca.host.call(method, params)

  async function config() {
    const res = await call('settings.get', {})
    return resolveConfig(res?.settings ?? {})
  }
  async function notify(title, body) {
    try { await call('notifications.show', { title, body }) } catch (e) { orca.log(`notification failed: ${e?.message ?? e}`) }
  }
  async function focusedWorkspace() {
    const ctx = await call('workspace.readContext', {})
    if (!ctx?.workspaceId) throw new Error('Focus a workspace first: the tool opens a terminal in it.')
    return ctx.workspaceId
  }
  async function openTerminal(title, text, enter) {
    const workspaceId = await focusedWorkspace()
    const { terminalId } = await call('terminal.create', { workspaceId, title })
    await call('terminal.sendText', { terminalId, text, enter })
    return terminalId
  }
  const reg = (id, fn) => orca.commands.register(id, async (args) => {
    try { return await fn(args) } catch (e) {
      orca.log(`${id} failed: ${e?.message ?? e}`)
      await notify('GTA6 AutoClipper', `${id}: ${e?.message ?? e}`)
      throw e
    }
  })

  reg('gta6.install', async () => {
    const cfg = await config()
    const sync = syncRepo(cfg)
    const skills = placeSkills(cfg, PLUGIN_ROOT)
    const inst = startInstall(cfg)
    const lines = [
      sync.synced ? `Copied ${sync.files} repo files to ${cfg.installDir}` : sync.reason,
      ...skills,
      inst.started
        ? `install.sh started (pid ${inst.pid}); log: ${inst.logFile}. Run "GTA6: Status" to follow it.`
        : `System tools missing: ${inst.missing.join(', ')}. Run "GTA6: Install with system packages (terminal)" instead.`
    ]
    await notify('GTA6 AutoClipper install', lines.join('\n'))
    return lines.join('\n')
  })

  reg('gta6.installInTerminal', async () => {
    const cfg = await config()
    const sync = syncRepo(cfg)
    const skills = placeSkills(cfg, PLUGIN_ROOT)
    const env = `INSTALL_DIR='${cfg.installDir}' SKILLS_DIR='${agentRoots(cfg.home)[0].skills}'` +
      `${cfg.withPot ? ' WITH_POT=1' : ''}${cfg.whisperPrefetch ? ' WHISPER_PREFETCH=1' : ''}`
    const id = await openTerminal('GTA6 install', `cd '${cfg.installDir}' && ${env} bash ./install.sh`, true)
    return `${sync.synced ? `Copied ${sync.files} files. ` : ''}${skills.join('; ')}. install.sh (with apt/brew system packages) is running in terminal ${id}.`
  })

  reg('gta6.status', async () => {
    const cfg = await config()
    const text = `${await status(cfg)}\n--- last install log lines ---\n${tailInstallLog(cfg)}`
    await updateBar(text)
    return text
  })

  reg('gta6.setupEnv', async () => {
    const cfg = await config()
    syncRepo(cfg)
    const { envFile, filled } = setupEnv(cfg)
    const msg = `.env ready at ${envFile} (mode 600). Keys written from settings: ${filled.join(', ') || 'none (fill them in Settings or edit the file)'}`
    await notify('GTA6 AutoClipper', msg)
    return msg
  })

  reg('gta6.uninstall', async () => {
    const cfg = await config()
    const n = removeSkills(cfg)
    const msg = `Removed ${n} skill folders this plugin had copied. Kept ${cfg.installDir} (your .env, .venv and jobs). Delete it by hand to remove everything.`
    await notify('GTA6 AutoClipper', msg)
    return msg
  })

  reg('gta6.selfTest', async () => {
    const cfg = await config()
    const r = await selfTest(cfg)
    const text = `${r.results.length - r.failed.length}/${r.results.length} checks passed in ${r.dir}` +
      (r.failed.length ? `\nFAILED:\n${r.failed.map((f) => `  ${f.name}: ${f.detail}`).join('\n')}` : '')
    await notify('GTA6 self-test', text.split('\n')[0])
    return text
  })

  reg('gta6.startAgentJob', async () => {
    const cfg = await config()
    placeSkills(cfg, PLUGIN_ROOT)
    const workspaceId = await focusedWorkspace()
    const { terminalId } = await call('agent.launch', { workspaceId, agent: cfg.launchAgent, prompt: MASTER_PROMPT })
    return `Started ${cfg.launchAgent} in terminal ${terminalId} with the master-guide prompt.`
  })

  reg('gta6.showPaths', async () => {
    const cfg = await config()
    const msg = [`Working copy: ${cfg.installDir}`, `Assets: ${cfg.installDir}/assets (hero banner, demo GIFs and MP4s)`,
      `Docs: ${cfg.installDir}/docs`, `Example job: ${cfg.installDir}/examples/clip-2026-11-20`, `Plugin files: ${PLUGIN_ROOT}`].join('\n')
    await notify('GTA6 AutoClipper paths', msg)
    return msg
  })

  for (const [key, tool] of Object.entries(TOOLS)) {
    reg(`gta6.${key}`, async () => {
      const cfg = await config()
      if (missingSystemTools().includes('python3') && key.startsWith('run.') && tool.line.includes('gtavi')) throw new Error('python3 is missing')
      const id = await openTerminal(tool.title.replace(/^GTA6: /, ''), terminalLine(cfg, tool.line), false)
      return `Typed the command into terminal ${id}; add its arguments and press Enter.`
    })
  }

  let lastBar = ''
  async function updateBar(text) {
    const bad = (text.match(/^MISS/gm) ?? []).length
    const next = bad ? `GTA6: ${bad} missing` : 'GTA6: ready'
    if (next === lastBar) return
    lastBar = next
    try { await call('statusBar.update', { id: 'gta6', text: next, tone: bad ? 'warning' : 'success' }) } catch { /* desktop app only */ }
  }
}

export async function deactivate() {}
