import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { KanjoosMascot } from './KanjoosMascot';
import { PremiumWalletCard } from './PremiumWalletCard';

describe('KanjoosMascot and PremiumWalletCard', () => {
  it('renders a volumetric animated 3D-style mascot with contextual message', () => {
    const { container } = render(<KanjoosMascot mood="saving" size="md" message="Nice saving!" />);
    const svg = screen.getByRole('img', { name: /kanjoos mascot: nice saving!/i });
    expect(container.querySelector('.kanjoos-3d-stage')).toBeTruthy();
    expect(svg).toHaveClass('kanjoos-3d-figure');
    expect(svg.querySelectorAll('radialGradient').length).toBeGreaterThanOrEqual(5);
    expect(svg.querySelector('.kanjoos-shadow')).toBeTruthy();
    expect(svg.querySelector('.kanjoos-bob')).toBeTruthy();
    expect(svg.querySelector('.kanjoos-blink')).toBeTruthy();
    expect(svg.querySelector('.kanjoos-coin')).toBeTruthy();
    expect(svg.querySelector('.kanjoos-orbit')).toBeTruthy();
    expect(svg.querySelector('.kanjoos-tuft')).toBeTruthy();
    expect(screen.getByText('Nice saving!')).toBeInTheDocument();
  });

  it('is decorative by default and honours alert/celebrate moods', () => {
    const { container, rerender } = render(<KanjoosMascot mood="alert" />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelectorAll('.kanjoos-sparkle').length).toBe(0);
    rerender(<KanjoosMascot mood="celebrate" />);
    expect(container.querySelectorAll('.kanjoos-sparkle').length).toBeGreaterThan(0);
  });

  it('shows real wallet figures with a SIMULATED label, never hardcoded balances', () => {
    render(<PremiumWalletCard balance="4721.50" totalIncome="9000.00" totalExpenses="4278.50" />);
    expect(screen.getByText('₹4,721.50')).toBeInTheDocument();
    expect(screen.getByText('+₹9,000.00')).toBeInTheDocument();
    expect(screen.getByText('−₹4,278.50')).toBeInTheDocument();
    expect(screen.getByText('SIMULATED')).toBeInTheDocument();
  });
});
