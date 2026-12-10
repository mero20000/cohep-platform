import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import nextConfig from '../../next.config.mjs'

const ROOT = process.cwd()
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const WOFF2 = join(ROOT, 'public/fonts/CS-Avva-Shenouda.woff2')
const TTF = join(ROOT, 'public/fonts/CS Avva Shenouda.ttf')

type HeaderRule = { source: string; headers: { key: string; value: string }[] }

describe('public asset Cache-Control headers', () => {
  const rules = async () => {
    const list = (await nextConfig.headers()) as HeaderRule[]
    return Object.fromEntries(list.map((r) => [r.source, r.headers.find((h) => h.key === 'Cache-Control')?.value]))
  }

  it('caches fonts for 30 days and icons/logo for 1 day, without immutable', async () => {
    const r = await rules()
    expect(r['/fonts/:path*']).toBe('public, max-age=2592000, stale-while-revalidate=604800')
    expect(r['/icons/:path*']).toBe('public, max-age=86400, stale-while-revalidate=604800')
    expect(r['/cohep-logo.png']).toBe('public, max-age=86400, stale-while-revalidate=604800')
    for (const v of Object.values(r)) expect(v).not.toContain('immutable')
  })

  it('does not cover sw.js, manifest.json or offline.html', async () => {
    expect(Object.keys(await rules())).toEqual(['/fonts/:path*', '/icons/:path*', '/cohep-logo.png'])
  })
})

describe('self-hosted fonts', () => {
  it('serves CS Avva Shenouda as WOFF2 first, with the TTF as fallback', () => {
    const css = read('src/app/globals.css')
    const face = css.match(/@font-face\s*{[^}]*'CS Avva Shenouda'[^}]*}/)?.[0] ?? ''
    expect(face).toMatch(
      /url\('\/fonts\/CS-Avva-Shenouda\.woff2'\) format\('woff2'\),\s*url\('\/fonts\/CS%20Avva%20Shenouda\.ttf'\) format\('truetype'\)/,
    )
    expect(existsSync(WOFF2)).toBe(true)
    expect(existsSync(TTF)).toBe(true)
  })

  it('keeps the WOFF2 a real woff2 well under the TTF size (lossless re-wrap, ~386 KB)', () => {
    expect(readFileSync(WOFF2).subarray(0, 4).toString('latin1')).toBe('wOF2')
    expect(statSync(WOFF2).size / 1024).toBeLessThanOrEqual(450)
    expect(statSync(WOFF2).size).toBeLessThan(statSync(TTF).size / 2)
  })

  it('no longer loads Google Fonts from the root layout and puts the font variables on <html>', () => {
    const layout = read('src/app/layout.tsx')
    expect(layout).not.toContain('fonts.googleapis.com')
    expect(layout).not.toContain('fonts.gstatic.com')
    expect(layout).toContain('<html lang="en" className={`${notoCoptic.variable} ${notoNaskh.variable}`}>')
  })

  // next/font hashes family names, so a literal 'Noto Sans Coptic' / 'Noto Naskh Arabic'
  // in a font-family would silently fall back. Use var(--font-coptic) / var(--font-arabic).
  it('has no literal Noto family names left in styles or components', () => {
    const files = (dir: string): string[] =>
      readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
        const rel = `${dir}/${e.name}`
        if (e.isDirectory()) return files(rel)
        return /\.(tsx?|css)$/.test(e.name) && !/\.test\./.test(e.name) ? [rel] : []
      })
    const literal = /['"]Noto (Sans Coptic|Naskh Arabic|Sans Arabic)['"]|--font-(arabic|coptic):[^;]*\bNoto /
    expect(files('src').filter((f) => literal.test(read(f)))).toEqual([])
  })
})
