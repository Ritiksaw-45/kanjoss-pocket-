import { describe, expect, it } from 'vitest';
import configRaw from '../tailwind.config.js?raw';

const colorBlock = configRaw.match(/colors:\s*\{([^}]+)\}/)?.[1] ?? '';
const colors = Object.fromEntries(
  [...colorBlock.matchAll(/['"]?([a-z-]+)['"]?\s*:\s*'(#[0-9A-Fa-f]{6})'/g)].map((m) => [m[1], m[2]]),
) as Record<string, string>;

function luminance(hex: string): number {
  const n = hex.replace('#', '');
  const channels = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
  const linear = channels.map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('cool theme readability', () => {
  it('keeps dark ink and muted text readable on every light surface', () => {
    expect(colors.ink).toBeTruthy();
    expect(colors.muted).toBeTruthy();
    for (const surface of [colors.background, colors.surface, colors.card]) {
      expect(contrast(colors.ink, surface)).toBeGreaterThanOrEqual(7);
      expect(contrast(colors.muted, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps button label contrast high on primary and danger fills', () => {
    expect(contrast('#FFFFFF', colors.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#FFFFFF', colors.error)).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#FFFFFF', '#0C5D7A')).toBeGreaterThanOrEqual(4.5);
  });
});
