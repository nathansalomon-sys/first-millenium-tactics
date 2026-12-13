import { describe, expect, it } from 'vitest';
import { statText } from './format';

describe('statText (issue #37)', () => {
  it('shows whole numbers', () => {
    expect(statText(84.41615948580392)).toBe('84');
    expect(statText(92.6)).toBe('93');
    expect(statText(100)).toBe('100');
  });

  it('never shows 0 for a unit that still has some left', () => {
    expect(statText(0.3)).toBe('1');
    expect(statText(0)).toBe('0');
  });
});
