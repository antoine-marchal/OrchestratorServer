import { describe, expect, it } from 'vitest';
import { applyScripts, listScripts, syntaxError } from '../../client/src/utils/playwrightScripts';
import { constant, defaultPlaywrightConfig, generatePlaywrightCode, newStep } from '../../client/src/utils/playwrightBrick';
import { hashCode, isCodeTweaked } from '../../client/src/utils/mdmBrick';

const brick = (...scripts: string[]) => {
  const cfg = defaultPlaywrightConfig({ url: constant('https://example.com'), steps: scripts.map(code => newStep('evaluate', { code }, { saveAs: 'r' })) });
  const code = generatePlaywrightCode(cfg);
  return { code, cfg: { ...cfg, codeHash: hashCode(code) } };
};

describe('evaluated scripts of a Playwright brick', () => {
  it('are edited in the settings while the code is the generated one', () => {
    const { code, cfg } = brick('document.title', 'location.href');
    const scripts = listScripts(code, cfg);
    expect(scripts.map(s => s.code)).toEqual(['document.title', 'location.href']);
    const out = applyScripts(code, cfg, { [scripts[1].id]: 'location.host' });
    expect(out.playwright.steps.map(s => s.params.code)).toEqual(['document.title', 'location.host']);
    expect(out.code).toContain('location.host');
    expect(isCodeTweaked(out.code, out.playwright)).toBe(false);
  });

  it('are replaced in place once the code was edited by hand', () => {
    const { code, cfg } = brick('document.title', 'location.href');
    const edited = `// ${'${{ secrets.TOKEN }}'}\n${code}\n// my own line\n`;
    expect(isCodeTweaked(edited, cfg)).toBe(true);
    const scripts = listScripts(edited, cfg);
    expect(scripts).toHaveLength(2);
    const target = scripts.find(s => s.code.includes('location.href'))!;
    const out = applyScripts(edited, cfg, { [target.id]: '() => {\n  return location.host;\n}' });
    expect(out.code).toContain('// my own line');
    expect(out.code).toContain('secrets.TOKEN');
    expect(out.code).toContain('return location.host;');
    expect(out.code).toContain('document.title');
    expect(out.code).not.toContain('=> (location.href)');
    expect(syntaxError(out.code)).toBeNull();
    expect(isCodeTweaked(out.code, out.playwright)).toBe(true);
  });

  it('are absent from a brick without any', () => {
    const cfg = defaultPlaywrightConfig({ url: constant('https://example.com'), steps: [newStep('waitLoad')] });
    expect(listScripts(generatePlaywrightCode(cfg), cfg)).toEqual([]);
  });

  it('are checked for syntax', () => {
    const { code, cfg } = brick('document.title');
    const out = applyScripts(code, cfg, { [listScripts(code, cfg)[0].id]: 'foo(' });
    expect(syntaxError(out.code)).toBeTruthy();
  });
});
