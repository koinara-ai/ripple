import { describe, expect, it } from 'bun:test';
import { pointersIn, pointersInViews } from '../herdr';

describe('The pointers in a pane', () => {
  it('finds a pointer typed on one line', () => {
    const pane = [
      ' > Waiting for news.',
      '<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>',
      ' ● ripple wait',
    ].join('\n');

    const pointers = pointersIn(pane);

    expect(pointers).toEqual([
      {
        agent: 'coordinator',
        line: '<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>',
      },
    ]);
  });
  it('finds a pointer word-wrapped inside the borders of a box', () => {
    const pane = [
      '  ┃                                                  ┃',
      '  ┃  <ripple>1 new message for builder. Call the     ┃',
      '  ┃  ripple wait tool.</ripple>                      ┃',
      '  ┃                                                  ┃',
    ].join('\n');

    const pointers = pointersIn(pane);

    expect(pointers).toEqual([
      {
        agent: 'builder',
        line: '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
      },
    ]);
  });
  it('finds every pointer of a pane, plural included', () => {
    const pane = [
      '<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>',
      ' ● ripple wait',
      '<ripple>2 new messages for coordinator. Call the ripple wait tool.</ripple>',
    ].join('\n');

    const pointers = pointersIn(pane);

    expect(pointers.map((pointer) => pointer.line)).toEqual([
      '<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>',
      '<ripple>2 new messages for coordinator. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('reads a count of two digits', () => {
    const pane = '<ripple>12 new messages for builder. Call the ripple wait tool.</ripple>';

    const pointers = pointersIn(pane);

    expect(pointers).toEqual([
      {
        agent: 'builder',
        line: '<ripple>12 new messages for builder. Call the ripple wait tool.</ripple>',
      },
    ]);
  });
  it('ignores text that only mentions ripple', () => {
    const pane = [
      'You are the agent "coordinator" in Ripple. Load the ripple skill.',
      'When a line about news is typed, call the ripple wait tool.',
      '<ripple>new message for coordinator</ripple>',
    ].join('\n');

    const pointers = pointersIn(pane);

    expect(pointers).toEqual([]);
  });
});

describe('The pointers in several views of a pane', () => {
  it('counts a pointer once when two views of the same pane both show it', () => {
    const unwrapped = '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>';
    const wrapped = [
      '  ┃  <ripple>1 new message for builder. Call the     ┃',
      '  ┃  ripple wait tool.</ripple>                      ┃',
    ].join('\n');

    const pointers = pointersInViews([unwrapped, wrapped]);

    expect(pointers).toHaveLength(1);
  });
  it('keeps the view that shows the most pointers, whichever comes first', () => {
    const fuller = [
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
      '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>',
    ].join('\n');
    const shorter = '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>';

    const found = [pointersInViews([fuller, shorter]), pointersInViews([shorter, fuller])];

    expect(found.map((pointers) => pointers.length)).toEqual([2, 2]);
  });
  it('finds no pointer when no view shows one', () => {
    const views = ['  ┃  Ask anything…', ' ● ripple wait'];

    const pointers = pointersInViews(views);

    expect(pointers).toEqual([]);
  });
});
