import { describe, expect, it } from 'bun:test';
import {
  extraFileProblems,
  extraFiles,
  type VersionFile,
  versionLineProblems,
} from '../version-lines';

describe('versionLineProblems', () => {
  it('accepts a marked line that holds one version', () => {
    const content = 'This skill is for Ripple 0.2.0. <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('SKILL.md', content);

    expect(problems).toEqual([]);
  });
  it('refuses a marked line that holds two versions', () => {
    const content = 'Ripple 0.2.0 replaces 0.1.0. <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('SKILL.md', content);

    expect(problems).toEqual([
      'SKILL.md:1: holds 2 versions, and release-please rewrites only the first: keep one',
    ]);
  });
  it('ignores a line without the marker', () => {
    const content =
      'Ripple 0.2.0. <!-- x-release-please-version -->\nUpgrade from 0.1.0 to 0.2.0.\n';

    const problems = versionLineProblems('SKILL.md', content);

    expect(problems).toEqual([]);
  });
  it('names the line number of an offending line', () => {
    const content = '---\nname: ripple\nversion: "0.2.0 0.1.0" # x-release-please-version\n---\n';

    const problems = versionLineProblems('SKILL.md', content);

    expect(problems).toEqual([
      'SKILL.md:3: holds 2 versions, and release-please rewrites only the first: keep one',
    ]);
  });
  it('reports every offending line of a file', () => {
    const content = [
      'version: "0.2.0 0.1.0" # x-release-please-version',
      'This skill is for Ripple 0.2.0.',
      'Ripple 0.2.0 replaces 0.1.0. <!-- x-release-please-version -->',
    ].join('\n');

    const problems = versionLineProblems('SKILL.md', content);

    expect(problems).toEqual([
      'SKILL.md:1: holds 2 versions, and release-please rewrites only the first: keep one',
      'SKILL.md:3: holds 2 versions, and release-please rewrites only the first: keep one',
    ]);
  });
  it('refuses a marked line that holds no version', () => {
    const content = 'This skill is for Ripple. <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('SKILL.md', content);

    expect(problems).toEqual([
      'SKILL.md:1: holds no version, so release-please has nothing to rewrite: add one',
    ]);
  });
  it('refuses a version followed by a dash, which reads as a pre-release', () => {
    const content =
      '<img src="https://img.shields.io/badge/release-v0.2.0-19b4c4"> <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('README.md', content);

    expect(problems).toEqual([
      'README.md:1: has "-" after 0.2.0, which release-please reads as a pre-release: end the version with another character',
    ]);
  });
  it('reports both problems of one line', () => {
    const content =
      '<img src="https://img.shields.io/badge/release-v0.2.0-19b4c4" alt="0.1.0"> <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('README.md', content);

    expect(problems).toEqual([
      'README.md:1: holds 2 versions, and release-please rewrites only the first: keep one',
      'README.md:1: has "-" after 0.2.0, which release-please reads as a pre-release: end the version with another character',
    ]);
  });
  it('refuses a marked line that holds three versions', () => {
    const content = 'Ripple 0.3.0 replaces 0.2.0 and 0.1.0. <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('SKILL.md', content);

    expect(problems).toEqual([
      'SKILL.md:1: holds 3 versions, and release-please rewrites only the first: keep one',
    ]);
  });
  it('accepts a dash before the version', () => {
    const content =
      '<img src="https://img.shields.io/badge/release-v0.2.0"> <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('README.md', content);

    expect(problems).toEqual([]);
  });
  it('refuses a plus after the version, which reads as build metadata', () => {
    const content =
      '<img src="https://img.shields.io/static/v1?label=release&message=v0.2.0+latest"> <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('README.md', content);

    expect(problems).toEqual([
      'README.md:1: has "+" after 0.2.0, which release-please reads as build metadata: end the version with another character',
    ]);
  });
  it('accepts a plus before the version', () => {
    const content =
      '<img src="https://img.shields.io/static/v1?label=release&message=latest+v0.2.0"> <!-- x-release-please-version -->\n';

    const problems = versionLineProblems('README.md', content);

    expect(problems).toEqual([]);
  });
  it('refuses a release-please block marker', () => {
    const content = [
      '<!-- x-release-please-start-version -->',
      'This skill is for Ripple 0.2.0.',
      '<!-- x-release-please-end -->',
    ].join('\n');

    const problems = versionLineProblems('SKILL.md', content);

    expect(problems).toEqual([
      'SKILL.md:1: opens a release-please block, whose lines this check does not read: mark each version line with x-release-please-version instead',
    ]);
  });
});

describe('extraFiles', () => {
  it('lists the extra files of the root package', () => {
    const config = {
      packages: { '.': { 'extra-files': [{ type: 'generic', path: 'README.md' }] } },
    };

    const files = extraFiles(config);

    expect(files).toEqual([{ path: 'README.md' }]);
  });
  it('reads an extra file given as a plain path', () => {
    const config = { packages: { '.': { 'extra-files': ['VERSION.md'] } } };

    const files = extraFiles(config);

    expect(files).toEqual([{ path: 'VERSION.md' }]);
  });
  it("places a package's extra files under its path", () => {
    const config = { packages: { 'packages/cli': { 'extra-files': ['VERSION.md'] } } };

    const files = extraFiles(config);

    expect(files).toEqual([{ path: 'packages/cli/VERSION.md' }]);
  });
  it('applies the top-level extra files to a package without its own', () => {
    const config = { 'extra-files': ['VERSION.md'], packages: { '.': {}, 'packages/cli': {} } };

    const files = extraFiles(config);

    expect(files).toEqual([{ path: 'VERSION.md' }, { path: 'packages/cli/VERSION.md' }]);
  });
  it('keeps the JSONPath of a json extra file', () => {
    const config = {
      packages: {
        '.': { 'extra-files': [{ type: 'json', path: 'plugin.json', jsonpath: '$.version' }] },
      },
    };

    const files = extraFiles(config);

    expect(files).toEqual([{ path: 'plugin.json', jsonpath: '$.version' }]);
  });
  it("prefers a package's own extra files to the top-level ones", () => {
    const config = {
      'extra-files': ['VERSION.md'],
      packages: { '.': { 'extra-files': ['README.md'] } },
    };

    const files = extraFiles(config);

    expect(files).toEqual([{ path: 'README.md' }]);
  });
});

describe('extraFileProblems', () => {
  it('refuses a config that lists no extra file', () => {
    const files: VersionFile[] = [];

    const problems = extraFileProblems(files);

    expect(problems).toEqual([
      'release-please-config.json lists no extra-files, so no version line is checked: list the files release-please rewrites',
    ]);
  });
  it('reports the problems of every listed file', () => {
    const files = [
      {
        path: 'SKILL.md',
        content: 'Ripple 0.2.0 replaces 0.1.0. <!-- x-release-please-version -->',
      },
      { path: 'README.md', content: 'Ripple 0.2.0. <!-- x-release-please-version -->' },
      { path: 'VERSION.md', content: 'Ripple 0.2.0-rc. <!-- x-release-please-version -->' },
    ];

    const problems = extraFileProblems(files);

    expect(problems).toEqual([
      'SKILL.md:1: holds 2 versions, and release-please rewrites only the first: keep one',
      'VERSION.md:1: has "-" after 0.2.0, which release-please reads as a pre-release: end the version with another character',
    ]);
  });
});

describe('extraFileProblems for a json entry', () => {
  const pluginFile = (content: string): VersionFile => ({
    path: 'plugin.json',
    content,
    jsonpath: '$.version',
  });

  it('accepts one plain version at the path', () => {
    const problems = extraFileProblems([pluginFile('{"name":"ripple","version":"0.6.1"}')]);

    expect(problems).toEqual([]);
  });

  it('refuses a file with no value at the path', () => {
    const problems = extraFileProblems([pluginFile('{"name":"ripple"}')]);

    expect(problems).toEqual([
      'plugin.json: holds no value at $.version, so release-please has nothing to rewrite: add the version',
    ]);
  });

  it.each(['"0.6"', '"0.6.1-rc.1"', '"v0.6.1"', '6'])(
    'refuses %s, which is not one plain version',
    (value) => {
      const problems = extraFileProblems([pluginFile(`{"version":${value}}`)]);

      expect(problems).toEqual([
        `plugin.json: holds ${value} at $.version, which is not one plain x.y.z version: write the version alone`,
      ]);
    },
  );

  it('refuses a file that is not JSON', () => {
    const problems = extraFileProblems([pluginFile('{"version": "0.6.1",}')]);

    expect(problems).toEqual([
      'plugin.json: is not valid JSON, so release-please cannot rewrite $.version: fix the file',
    ]);
  });
});
