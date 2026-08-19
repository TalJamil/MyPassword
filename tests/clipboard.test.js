import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { copyToClipboard } from '../src/utils/clipboard.js';

let written;
let readValue;

beforeEach(() => {
  vi.useFakeTimers();
  written = [];
  readValue = '';
  // Node exposes `navigator` as a getter-only property, so it has to be replaced
  // through defineProperty rather than assigned to.
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: vi.fn(async (text) => { written.push(text); readValue = text; }),
      readText: vi.fn(async () => readValue),
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('copyToClipboard', () => {
  it('copies the value immediately', async () => {
    await copyToClipboard('s3cret');
    expect(written).toEqual(['s3cret']);
  });

  it('clears the clipboard after the delay', async () => {
    await copyToClipboard('s3cret', 1000);
    expect(readValue).toBe('s3cret');

    await vi.advanceTimersByTimeAsync(1000);
    // A password left sitting on the OS clipboard is readable by every other
    // program on the machine, and by any clipboard-history tool.
    expect(written).toEqual(['s3cret', '']);
    expect(readValue).toBe('');
  });

  it('does not clear the clipboard if something else was copied since', async () => {
    await copyToClipboard('s3cret', 1000);
    readValue = 'a shopping list the user copied afterwards';

    await vi.advanceTimersByTimeAsync(1000);
    expect(written).toEqual(['s3cret']);
    expect(readValue).toBe('a shopping list the user copied afterwards');
  });

  it('only clears the most recent copy when several happen in a row', async () => {
    await copyToClipboard('first', 1000);
    await vi.advanceTimersByTimeAsync(400);
    await copyToClipboard('second', 1000);

    // The first timer must have been cancelled, or it would fire while "second"
    // is on the clipboard and read it as unchanged-since... or worse, leave the
    // second value behind after its own timer already ran.
    await vi.advanceTimersByTimeAsync(700);
    expect(readValue).toBe('second');

    await vi.advanceTimersByTimeAsync(400);
    expect(readValue).toBe('');
  });

  it('survives a clipboard read being denied', async () => {
    navigator.clipboard.readText = vi.fn(async () => { throw new Error('NotAllowedError'); });
    await copyToClipboard('s3cret', 1000);
    // Some environments refuse clipboard reads outright. That must not surface as
    // an unhandled rejection when the auto-clear timer fires.
    await vi.advanceTimersByTimeAsync(1000);
    expect(written).toEqual(['s3cret']);
  });
});
