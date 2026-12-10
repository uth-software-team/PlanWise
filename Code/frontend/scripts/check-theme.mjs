// UI-01 checks for src/lib/theme.ts, the anti-flash script in index.html, theme token contrast and logo
// consistency. Same approach as check-api-client.mjs: no test framework, real modules through Vite SSR,
// browser APIs faked (localStorage, matchMedia, storage events, <html> class list).
//
//   npm run check:theme
//     TH1–TH8 theme behaviour, TC contrast of every token pair (light + dark), TC-cta/TS-cta brand button,
//     TS-lang language switcher tokens, TS-input/TS-height shared form controls, TL logo consistency.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { createServer } from 'vite'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const KEY = 'planwise.theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

// ---------- fake browser ----------

/**
 * @param {{ stored?: string | null, systemDark?: boolean, storageThrows?: boolean, noMatchMedia?: boolean }} options
 */
function makeEnv({
  stored = null,
  systemDark = false,
  storageThrows = false,
  noMatchMedia = false,
} = {}) {
  const data = new Map()
  if (stored !== null) data.set(KEY, stored)
  const classes = new Set()
  const winListeners = new Map()
  const mqlListeners = new Set()

  const env = {
    systemDark,
    data,
    classes,
    localStorage: {
      getItem(key) {
        if (storageThrows) throw new Error('storage blocked')
        return data.has(key) ? data.get(key) : null
      },
      setItem(key, value) {
        if (storageThrows) throw new Error('storage blocked')
        data.set(key, String(value))
      },
      removeItem(key) {
        if (storageThrows) throw new Error('storage blocked')
        data.delete(key)
      },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn)
    },
    document: {
      documentElement: {
        classList: {
          toggle(name, force) {
            if (force) classes.add(name)
            else classes.delete(name)
            return Boolean(force)
          },
          contains: (name) => classes.has(name),
        },
        style: {},
      },
    },
    /** Simulates the OS switching between light and dark. */
    setSystemDark(value) {
      env.systemDark = value
      mqlListeners.forEach((fn) => fn({ matches: value, media: DARK_QUERY }))
    },
    /** Simulates another tab writing the key (newValue null = removed; key null = storage cleared). */
    fireStorage(key, newValue) {
      if (key === null) data.clear()
      else if (newValue === null) data.delete(key)
      else data.set(key, newValue)
      winListeners.get('storage')?.forEach((fn) => fn({ key, newValue }))
    },
    isDark: () => classes.has('dark'),
    colorScheme: () => env.document.documentElement.style.colorScheme,
  }
  if (!noMatchMedia) {
    env.matchMedia = (query) => ({
      media: query,
      get matches() {
        return query === DARK_QUERY && env.systemDark
      },
      addEventListener: (_type, fn) => mqlListeners.add(fn),
      removeEventListener: (_type, fn) => mqlListeners.delete(fn),
    })
  }
  return env
}

function install(env) {
  for (const [name, value] of [
    ['window', env],
    ['document', env.document],
    ['localStorage', env.localStorage],
  ]) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
}

// ---------- module loading ----------

const server = await createServer({
  root: ROOT,
  configFile: `${ROOT}/vite.config.ts`,
  envDir: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
})

/** Fresh theme module (like a page reload) bound to `env`. */
async function loadTheme(env) {
  install(env)
  server.moduleGraph.invalidateAll()
  return server.ssrLoadModule('/src/lib/theme.ts')
}

// ---------- tiny runner ----------

let failed = 0
let passed = 0

async function check(id, description, fn) {
  try {
    await fn()
    passed++
    console.log(`PASS ${id} ${description}`)
  } catch (error) {
    failed++
    console.log(`FAIL ${id} ${description}\n     ${error instanceof Error ? error.message : error}`)
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function expectTheme(env, dark, label) {
  assert(env.isDark() === dark, `${label}: .dark expected ${dark}, got ${env.isDark()}`)
  const scheme = dark ? 'dark' : 'light'
  assert(
    env.colorScheme() === scheme,
    `${label}: color-scheme expected ${scheme}, got ${env.colorScheme()}`,
  )
}

// ---------- TH: theme behaviour ----------

await check('TH1', 'no stored choice → "system", follows the OS at startup', async () => {
  const light = makeEnv({ systemDark: false })
  const t1 = await loadTheme(light)
  t1.initTheme()
  assert(t1.getThemePreference() === 'system', 'preference should be system')
  expectTheme(light, false, 'OS light')

  const dark = makeEnv({ systemDark: true })
  const t2 = await loadTheme(dark)
  t2.initTheme()
  expectTheme(dark, true, 'OS dark')
})

await check(
  'TH2',
  'setThemePreference applies the class, stores the key and notifies subscribers',
  async () => {
    const env = makeEnv({ systemDark: false })
    const t = await loadTheme(env)
    t.initTheme()
    let calls = 0
    const unsubscribe = t.subscribeTheme(() => calls++)
    t.setThemePreference('dark')
    expectTheme(env, true, 'after dark')
    assert(env.data.get(KEY) === 'dark', `stored value ${env.data.get(KEY)}`)
    t.setThemePreference('light')
    expectTheme(env, false, 'after light')
    assert(env.data.get(KEY) === 'light', `stored value ${env.data.get(KEY)}`)
    assert(calls === 2, `subscriber called ${calls} times, expected 2`)
    unsubscribe()
    t.setThemePreference('dark')
    assert(calls === 2, 'unsubscribed listener must not be called')
  },
)

await check('TH3', 'choice survives a reload (new module, same storage)', async () => {
  const env = makeEnv({ systemDark: false })
  const before = await loadTheme(env)
  before.initTheme()
  before.setThemePreference('dark')
  env.classes.clear()
  const after = await loadTheme(env)
  after.initTheme()
  assert(after.getThemePreference() === 'dark', `preference ${after.getThemePreference()}`)
  expectTheme(env, true, 'after reload')
})

await check(
  'TH4',
  '"system" follows OS changes live; an explicit choice ignores them',
  async () => {
    const env = makeEnv({ systemDark: false })
    const t = await loadTheme(env)
    t.initTheme()
    env.setSystemDark(true)
    expectTheme(env, true, 'system → OS dark')
    env.setSystemDark(false)
    expectTheme(env, false, 'system → OS light')
    t.setThemePreference('light')
    env.setSystemDark(true)
    expectTheme(env, false, 'explicit light while OS dark')
    assert(t.getResolvedTheme() === 'light', 'resolved theme should stay light')
  },
)

await check(
  'TH5',
  'another tab changes the choice → this tab follows; unrelated keys ignored',
  async () => {
    const env = makeEnv({ systemDark: false })
    const t = await loadTheme(env)
    t.initTheme()
    let calls = 0
    t.subscribeTheme(() => calls++)
    env.fireStorage(KEY, 'dark')
    assert(t.getThemePreference() === 'dark', 'should read dark from the other tab')
    expectTheme(env, true, 'after other tab → dark')
    env.fireStorage('planwise.accessToken', 'x')
    assert(calls === 1, `unrelated key notified (${calls})`)
    env.fireStorage(null, null)
    assert(t.getThemePreference() === 'system', 'cleared storage → system')
    expectTheme(env, false, 'after storage cleared (OS light)')
    env.fireStorage(KEY, 'not-a-theme')
    assert(t.getThemePreference() === 'system', 'invalid value from another tab → system')
  },
)

await check('TH6', 'localStorage throwing or matchMedia missing never crashes', async () => {
  const blocked = makeEnv({ storageThrows: true, systemDark: true })
  const t = await loadTheme(blocked)
  t.initTheme()
  assert(t.getThemePreference() === 'system', 'blocked storage → system')
  expectTheme(blocked, true, 'blocked storage, OS dark')
  t.setThemePreference('light')
  assert(t.getThemePreference() === 'light', 'choice still applies in memory')
  expectTheme(blocked, false, 'blocked storage, chose light')

  const noMq = makeEnv({ noMatchMedia: true })
  const t2 = await loadTheme(noMq)
  t2.initTheme()
  expectTheme(noMq, false, 'no matchMedia → light')
})

await check('TH7', 'invalid stored value → "system"', async () => {
  for (const stored of ['', 'DARK', 'blue', 'null']) {
    const env = makeEnv({ stored, systemDark: true })
    const t = await loadTheme(env)
    t.initTheme()
    assert(t.getThemePreference() === 'system', `stored "${stored}" gave ${t.getThemePreference()}`)
    expectTheme(env, true, `stored "${stored}", OS dark`)
  }
})

await check('TH8', 'index.html pre-paint script gives the same result as theme.ts', async () => {
  const html = readFileSync(`${ROOT}/index.html`, 'utf8')
  const match = html.match(/<script id="theme-init">([\s\S]*?)<\/script>/)
  assert(match, 'script#theme-init not found in index.html')
  const script = match[1]
  const cases = []
  for (const stored of [null, 'light', 'dark', 'system', 'junk']) {
    for (const systemDark of [false, true]) {
      for (const storageThrows of [false, true]) cases.push({ stored, systemDark, storageThrows })
    }
  }
  cases.push({ stored: null, systemDark: true, storageThrows: false, noMatchMedia: true })
  for (const options of cases) {
    const inline = makeEnv(options)
    vm.runInNewContext(script, { window: inline, document: inline.document })
    const module = makeEnv(options)
    const t = await loadTheme(module)
    t.initTheme()
    const label = JSON.stringify(options)
    assert(
      inline.isDark() === module.isDark(),
      `${label}: inline dark=${inline.isDark()} module dark=${module.isDark()}`,
    )
    assert(inline.colorScheme() === module.colorScheme(), `${label}: color-scheme differs`)
  }
})

// ---------- TC: token contrast ----------

function parseTokens(css, selector) {
  const start = css.indexOf(`${selector} {`)
  assert(start >= 0, `${selector} block not found`)
  const body = css.slice(start, css.indexOf('}', start))
  const tokens = {}
  for (const [, name, value] of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g))
    tokens[name] = value
  return tokens
}

function luminance(hex) {
  const channel = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// [foreground, background, minimum]. 4.5 = text, 3 = icons / focus ring / UI boundaries.
const TEXT_PAIRS = [
  ['foreground', 'background'],
  ['foreground', 'card'],
  ['muted-foreground', 'background'],
  ['muted-foreground', 'card'],
  ['muted-foreground', 'muted'],
  ['primary', 'background'],
  ['primary', 'card'],
  ['primary-foreground', 'primary'],
  ['secondary-foreground', 'secondary'],
  ['accent-foreground', 'accent'],
  ['destructive', 'card'],
  ['success-foreground', 'success'],
  ['warning-foreground', 'warning'],
  ['success-soft-foreground', 'success-soft'],
  ['warning-soft-foreground', 'warning-soft'],
  ['destructive-soft-foreground', 'destructive-soft'],
  ['brand-ink', 'card'],
  ['brand-indigo', 'card'],
  ['brand-violet', 'card'],
].map(([fg, bg]) => [fg, bg, 4.5])
const UI_PAIRS = [
  ['ring', 'background'],
  ['ring', 'card'],
  ['success', 'card'],
  ['warning', 'card'],
  ['success', 'success-soft'],
  ['warning', 'warning-soft'],
  ['destructive', 'destructive-soft'],
].map(([fg, bg]) => [fg, bg, 3])

const css = readFileSync(`${ROOT}/src/index.css`, 'utf8')
const light = parseTokens(css, ':root')
const dark = { ...light, ...parseTokens(css, '.dark') }

for (const [mode, tokens] of [
  ['light', light],
  ['dark', dark],
]) {
  await check(`TC-${mode}`, `token pairs meet WCAG (text 4.5:1, UI 3:1) in ${mode} mode`, () => {
    const failures = []
    for (const [fg, bg, min] of [...TEXT_PAIRS, ...UI_PAIRS]) {
      assert(tokens[fg] && tokens[bg], `missing token --${fg} or --${bg}`)
      const ratio = contrast(tokens[fg], tokens[bg])
      if (ratio < min) failures.push(`--${fg} on --${bg} = ${ratio.toFixed(2)} < ${min}`)
    }
    assert(failures.length === 0, failures.join('; '))
  })
}

await check(
  'TC-auth',
  'white text on every auth panel gradient stop ≥ 4.5:1 (same in both themes)',
  () => {
    for (const stop of ['brand-surface-from', 'brand-surface-via', 'brand-surface-to']) {
      assert(light[stop], `missing --${stop}`)
      assert(!parseTokens(css, '.dark')[stop], `--${stop} must not change in dark mode`)
      const ratio = contrast('#ffffff', light[stop])
      assert(ratio >= 4.5, `white on --${stop} = ${ratio.toFixed(2)}`)
    }
  },
)

// ---------- TC/TS: brand CTA and language switcher (UI/UX audit Phase 1, A11Y-01/A11Y-02) ----------

const SURFACE_STOPS = ['brand-surface-from', 'brand-surface-via', 'brand-surface-to']

await check(
  'TC-cta',
  'Button variant "brand" = white text on the brand-surface stops, ≥ 4.5:1 in both themes',
  () => {
    const button = readFileSync(`${ROOT}/src/components/ui/button.tsx`, 'utf8')
    const match = button.match(/\bbrand:\s*'([^']+)'/)
    assert(match, 'button.tsx has no "brand" variant')
    const classes = match[1].split(/\s+/)
    assert(classes.includes('text-white'), 'brand variant must use text-white')
    const [from, via, to] = SURFACE_STOPS
    for (const cls of [`from-${from}`, `via-${via}`, `to-${to}`]) {
      assert(classes.includes(cls), `brand variant must use ${cls}`)
    }
    const other = classes.filter((c) => /^(from|via|to)-/.test(c) && !c.includes('brand-surface-'))
    assert(other.length === 0, `brand variant uses non-surface stops: ${other.join(', ')}`)
    for (const [mode, tokens] of [
      ['light', light],
      ['dark', dark],
    ]) {
      for (const stop of SURFACE_STOPS) {
        const ratio = contrast('#ffffff', tokens[stop])
        assert(ratio >= 4.5, `${mode}: white on --${stop} = ${ratio.toFixed(2)}`)
      }
    }
  },
)

await check(
  'TS-cta',
  'no hand-written white-text gradient on brand-blue/indigo/violet (use variant="brand")',
  () => {
    // AuthShowcase is a decorative, aria-hidden preview (not readable UI text).
    const EXEMPT = new Set(['app/layouts/AuthShowcase.tsx'])
    const offenders = []
    for (const rel of readdirSync(`${ROOT}/src`, { recursive: true })) {
      const file = String(rel).replaceAll('\\', '/')
      if (!file.endsWith('.tsx') || EXEMPT.has(file)) continue
      const text = readFileSync(`${ROOT}/src/${file}`, 'utf8')
      for (const [literal] of text.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g)) {
        if (
          /\b(from|via|to)-brand-(blue|indigo|violet)\b/.test(literal) &&
          /\btext-white\b/.test(literal)
        ) {
          offenders.push(file)
        }
      }
    }
    assert(
      offenders.length === 0,
      `gradient + text-white in: ${[...new Set(offenders)].join(', ')}`,
    )
  },
)

await check(
  'TS-lang',
  'LanguageSwitcher uses theme tokens (no bg-white, unreadable in dark mode)',
  () => {
    const text = readFileSync(`${ROOT}/src/components/LanguageSwitcher.tsx`, 'utf8')
    assert(!/\bbg-white\b/.test(text), 'LanguageSwitcher.tsx still uses bg-white')
  },
)

// ---------- TS: shared form controls (UI/UX audit Phase 2, A11Y-05/UI-02) ----------

await check(
  'TS-input',
  'text inputs/textareas use components/ui Input/Textarea (raw <input> only for checkbox/radio)',
  () => {
    const offenders = []
    for (const rel of readdirSync(`${ROOT}/src`, { recursive: true })) {
      const file = String(rel).replaceAll('\\', '/')
      if (!file.endsWith('.tsx') || file.startsWith('components/ui/')) continue
      // Drop comment lines (JSDoc, //, {/* */}) so prose like `<input type="time">` is not a match.
      const text = readFileSync(`${ROOT}/src/${file}`, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\/\*|\*|\{\/\*)/.test(line))
        .join('\n')
      if (/<textarea\b/.test(text)) offenders.push(`${file} (<textarea>)`)
      // JSX inputs are self-closing; attributes may contain `=>`, so scan to the `/>`.
      for (const match of text.matchAll(/<input\b[\s\S]*?\/>/g)) {
        if (!/\btype="(checkbox|radio)"/.test(match[0])) offenders.push(`${file} (<input>)`)
      }
    }
    assert(offenders.length === 0, [...new Set(offenders)].join(', '))
  },
)

await check('TS-height', 'Input and NativeSelect share one control height (h-11 md:h-10)', () => {
  const input = readFileSync(`${ROOT}/src/components/ui/input.tsx`, 'utf8')
  const select = readFileSync(`${ROOT}/src/components/ui/native-select.tsx`, 'utf8')
  const selectDefault = select.match(/default:\s*'([^']+)'/)
  assert(selectDefault, 'native-select.tsx has no default size')
  for (const [name, classes] of [
    ['Input', input],
    ['NativeSelect default', selectDefault[1]],
  ]) {
    assert(/(^|[\s'])h-11(\s|')/.test(classes), `${name} is not h-11`)
    assert(/\bmd:h-10\b/.test(classes), `${name} is not md:h-10`)
  }
})

// ---------- TL: one logo ----------

await check('TL1', 'favicon.svg and Logo.tsx draw the same mark', () => {
  const favicon = readFileSync(`${ROOT}/public/favicon.svg`, 'utf8')
  const logo = readFileSync(`${ROOT}/src/components/brand/Logo.tsx`, 'utf8')
  const paths = (text) => [...text.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1])
  const rects = (text) =>
    [
      ...text.matchAll(
        /<rect\s+x="([\d.]+)"\s+y="([\d.]+)"\s+width="([\d.]+)"\s+height="([\d.]+)"\s+rx="([\d.]+)"/g,
      ),
    ].map((m) => m.slice(1).join(','))
  assert(JSON.stringify(paths(favicon)) === JSON.stringify(paths(logo)), 'path data differs')
  assert(rects(favicon).length === 4, `favicon rects ${rects(favicon).length}`)
  assert(JSON.stringify(rects(favicon)) === JSON.stringify(rects(logo)), 'rect geometry differs')
  for (const color of ['#3b82f6', '#4f46e5', '#7c3aed']) {
    assert(favicon.includes(color) && logo.includes(color), `gradient colour ${color} missing`)
  }
})

await check(
  'TL2',
  'brand lockup only comes from components/brand/Logo; old name and icon gone',
  () => {
    const brandMark = readFileSync(`${ROOT}/src/app/layouts/BrandMark.tsx`, 'utf8')
    assert(
      brandMark.includes("from '@/components/brand/Logo'"),
      'BrandMark must use the shared Logo',
    )
    assert(!brandMark.includes('CalendarDays'), 'old CalendarDays brand icon still in BrandMark')
    for (const file of [
      'AppLayout.tsx',
      'AuthLayout.tsx',
      'BrandMark.tsx',
      'SidebarNav.tsx',
      'UserMenu.tsx',
    ]) {
      const text = readFileSync(`${ROOT}/src/app/layouts/${file}`, 'utf8')
      assert(!text.includes('PlanWise AI'), `"PlanWise AI" still in ${file}`)
    }
    const html = readFileSync(`${ROOT}/index.html`, 'utf8')
    assert(html.includes('href="/favicon.svg"'), 'index.html does not link /favicon.svg')
    assert(
      html.includes('<title>PlanWise — AI Smart Scheduling</title>'),
      'title is not the brand title',
    )
  },
)

await server.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
