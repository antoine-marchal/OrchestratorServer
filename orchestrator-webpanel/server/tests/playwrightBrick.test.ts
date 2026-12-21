import { describe, expect, it } from 'vitest';
import { stripTypeScriptTypes } from 'module';
import {
  PW_STEPS, PW_TEMPLATES, browserFunction, constant, css, defaultPlaywrightConfig, expression, generatePlaywrightCode,
  newStep, parseableCode, pwValueCode, savedKeys, targetCode, validatePlaywright, type PlaywrightBrickConfig, type PwStep,
} from '../../client/src/utils/playwrightBrick';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
/** Throws when the code is not what a jsbackend node can run. */
const parses = (code: string) => {
  const js = stripTypeScriptTypes(parseableCode(code)).replace(/^import .* from 'playwright';$/m, '');
  new AsyncFunction('input', 'fs', `let output; ${js}`);
};
const config = (partial: Partial<PlaywrightBrickConfig> = {}) => defaultPlaywrightConfig({ url: constant('https://example.com'), ...partial });

/** A step with every parameter filled in. */
const filled = (type: string): PwStep => {
  const step = newStep(type);
  for (const p of PW_STEPS.find(s => s.type === type)!.params) {
    if (p.kind === 'target') step.params[p.key] = css('.x', { nth: '2', frame: '#frame' });
    if (p.kind === 'value') step.params[p.key] = expression('item.value');
    if ((p.kind === 'js' || p.kind === 'text') && !step.params[p.key]) step.params[p.key] = 'document.title';
  }
  return { ...step, timeout: '500' };
};

describe('Playwright brick', () => {
  it.each(PW_STEPS.map(s => s.type))('step "%s" generates valid code, saved or not', type => {
    for (const extra of [{}, { saveAs: 'my key' }, { when: 'data.ok', optional: true }]) {
      const step = { ...filled(type), ...extra };
      const code = generatePlaywrightCode(config({ steps: [step] }));
      expect(() => parses(code), code).not.toThrow();
      expect(validatePlaywright(config({ steps: [step] }))).toEqual([]);
    }
  });

  it('generates valid code for every template and session option', () => {
    for (const t of PW_TEMPLATES) expect(() => parses(generatePlaywrightCode(config(t.build())))).not.toThrow();
    const all: Partial<PlaywrightBrickConfig> = {
      device: 'iPhone 15', viewport: '800x600', locale: 'fr-FR', timezone: 'Europe/Paris', colorScheme: 'dark', userAgent: 'UA', geolocation: '48.8, 2.3',
      proxy: 'http://p:1', proxyBypass: 'localhost', httpUser: 'me', httpSecret: 'PW', integratedAuth: '*.a, *.b', headers: [{ name: 'X-A', value: expression('1') }],
      ignoreHTTPSErrors: true, javaScriptDisabled: true, block: ['image'], errorScreenshot: 'e.png', traceFile: 't.zip', videoDir: 'v', harFile: 'h.har',
      stateFile: 's.json', slowMo: '10', args: '--a --b', each: true, keepGoing: true,
    };
    for (const browser of ['auto', 'msedge', 'firefox', 'path', 'cdp'] as const) {
      for (const profileDir of ['', 'profile']) {
        const code = generatePlaywrightCode(config({ ...all, browser, browserTarget: 'x', profileDir }));
        expect(() => parses(code), code).not.toThrow();
      }
    }
  });

  it('runs leading preparation steps before the page opens', () => {
    const code = generatePlaywrightCode(config({ steps: [newStep('console'), newStep('waitLoad'), newStep('dialogs')] }));
    const [console_, goto, dialogs] = ["page.on('console'", 'await page.goto', "page.on('dialog'"].map(s => code.indexOf(s));
    expect(console_).toBeLessThan(goto);
    expect(goto).toBeLessThan(dialogs);
  });

  it('builds targets', () => {
    expect(targetCode(css('.a'))).toBe('page.locator(".a")');
    expect(targetCode({ by: 'role', value: constant('button'), name: 'OK', exact: true, nth: '3' })).toBe('page.getByRole("button", { name: "OK", exact: true }).nth(2)');
    expect(targetCode({ by: 'xpath', value: constant('//a'), frame: '#f' })).toBe('page.frameLocator("#f").locator("xpath=//a")');
  });

  it('accepts an expression, statements or a function as browser code', () => {
    expect(browserFunction('document.title;')).toBe('() => (document.title)');
    expect(browserFunction('const a = 1;\nreturn a', 'arg')).toBe('async (arg) => {\n  const a = 1;\n  return a\n}');
    expect(browserFunction('() => 42')).toBe('() => 42');
  });

  it('keeps secrets intact whatever they contain, and out of comments', () => {
    const code = pwValueCode({ kind: 'secret', value: 'PW' }).replace('${{ secrets.PW }}', 'p"a\\s\'1');
    expect(new Function(`return ${code}`)()).toBe('p"a\\s\'1');
    const generated = generatePlaywrightCode(config({ url: constant('https://x/?k=${{ secrets.K }}'), steps: [newStep('log', { value: constant('${{ secrets.K }}') })] }));
    for (const line of generated.split('\n').filter(l => l.trim().startsWith('//'))) expect(line).not.toContain('${{');
  });

  it('tells paths from regexes in URL filters', () => {
    const filter = (url: string) => generatePlaywrightCode(config({ steps: [newStep('capture', { url: constant(url) })] }));
    expect(filter('/api/orders')).toContain('r.url().includes("/api/orders")');
    expect(filter('/api/s')).toContain('r.url().includes("/api/s")');
    expect(filter('/orders\\/\\d+/')).toContain('/orders\\/\\d+/.test(r.url())');
  });

  it('reports what is missing, on the right page', () => {
    expect(validatePlaywright(defaultPlaywrightConfig()).map(p => p.step)).toEqual([0]);
    expect(validatePlaywright(defaultPlaywrightConfig({ steps: [newStep('evaluate', { code: '1' })] })).map(p => p.step)).toEqual([0]);
    expect(validatePlaywright(defaultPlaywrightConfig({ steps: [newStep('goto', { url: constant('https://x') })] }))).toEqual([]);
    const step = newStep('click');
    expect(validatePlaywright(config({ steps: [step] }))).toMatchObject([{ step: 2, stepId: step.id }]);
    expect(validatePlaywright(config({ output: 'key', outputKey: 'gone' }))).toMatchObject([{ step: 3 }]);
    expect(savedKeys([newStep('table'), { ...newStep('text'), disabled: true }])).toEqual(['rows']);
  });
});
