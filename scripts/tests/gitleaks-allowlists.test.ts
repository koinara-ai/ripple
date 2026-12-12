import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { unknownAllowlistKeys } from '../gitleaks-allowlists';

const configText = (name: string): Promise<string> =>
  Bun.file(join(import.meta.dir, '..', '..', name)).text();

describe('The gitleaks allowlist keys', () => {
  it.each(['.gitleaks.toml', 'scripts/go-public.gitleaks.toml'])(
    'holds only documented keys in %s',
    async (name) => {
      expect(unknownAllowlistKeys(await configText(name))).toEqual([]);
    },
  );

  it('refuses rules in a global allowlist, which gitleaks ignores (#266)', () => {
    const config = `
[[allowlists]]
description = "Idempotency keys are labels agents choose (ADR 0005), never secrets"
condition = "AND"
regexTarget = "line"
regexes = ['''idempotency_key''']
rules = ["generic-api-key"]
`;

    expect(unknownAllowlistKeys(config)).toEqual(['allowlists[0].rules']);
  });

  it("refuses an unknown key in a rule's own allowlist, where targetRules has no meaning", () => {
    const config = `
[[rules]]
id = "probe"
regex = '''probe'''
[[rules.allowlists]]
regexes = ['''probe''']
targetRules = ["probe"]
`;

    expect(unknownAllowlistKeys(config)).toEqual(['rules[0].allowlists[0].targetRules']);
  });
});
