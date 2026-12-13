import { describe, expect, it } from 'bun:test';
import { runnerItem } from '../../go-public/runners';

const none = { total_count: 0, runners: [] };
const mac = { id: 1, name: 'mac' };
const linux = { id: 2, name: 'linux' };

describe('runnerItem', () => {
  it('passes with no runner and no variable', () => {
    expect(runnerItem([none], { present: false }).status).toBe('PASS');
  });

  it('fails on a runner, naming it', () => {
    const item = runnerItem([{ total_count: 1, runners: [mac] }], { present: false });

    expect(item.status).toBe('FAIL');
    expect(item.details).toEqual(['the self-hosted runner mac is registered: remove it']);
  });

  it('fails on the variable alone', () => {
    const item = runnerItem([none], { present: true, body: { name: 'CI_RUNNER' } });

    expect(item.details).toEqual(['the CI_RUNNER variable exists: delete it']);
  });

  it('names both when both remain', () => {
    const item = runnerItem([{ total_count: 1, runners: [mac] }], { present: true, body: null });

    expect(item.details).toHaveLength(2);
  });

  it('reads every page of a paginated runner list', () => {
    const pages = [
      { total_count: 2, runners: [mac] },
      { total_count: 2, runners: [linux] },
    ];

    expect(runnerItem(pages, { present: false }).details).toEqual([
      'the self-hosted runner mac is registered: remove it',
      'the self-hosted runner linux is registered: remove it',
    ]);
  });

  it('fails on a list read short of its total, rather than pass', () => {
    const item = runnerItem([{ total_count: 2, runners: [mac] }], { present: false });

    expect(item.details).toContain('the runners: GitHub lists 2, the audit read 1');
  });
});
