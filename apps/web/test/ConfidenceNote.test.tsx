import { render, screen } from '@testing-library/react';
import {
  agreementSentence,
  ConfidenceNote,
  minoritySentence,
  NOTABLE_SHARE,
} from '../src/components/ConfidenceNote';
import type { RiskConfidence, RiskLevel } from '../src/types';

/** A confidence record from a share per level, as the API reports it. */
function confidence(
  probability: Record<RiskLevel, number>,
  memberCount = 31,
  level: RiskLevel = 'HIGH',
): RiskConfidence {
  const agreement = probability[level];
  const atOrAbove = {
    MEDIUM: probability.MEDIUM + probability.HIGH,
    HIGH: probability.HIGH,
  };
  const agreementLabel =
    memberCount <= 1
      ? 'SINGLE_FORECAST'
      : agreement >= 1
        ? 'UNANIMOUS'
        : agreement >= 0.7
          ? 'STRONG'
          : 'SPLIT';
  return { memberCount, probability, atOrAbove, agreement, agreementLabel };
}

describe('agreementSentence', () => {
  it('says so plainly when there is only one forecast', () => {
    const one = confidence({ LOW: 0, MEDIUM: 0, HIGH: 1 }, 1);

    expect(agreementSentence(one, 'HIGH')).toBe(
      'From one forecast only, so there is no spread to compare.',
    );
  });

  it('counts the forecasts when they all agree', () => {
    const all = confidence({ LOW: 0, MEDIUM: 0, HIGH: 1 });

    expect(agreementSentence(all, 'HIGH')).toBe('All 31 forecasts say High.');
  });

  it('gives the count behind the level when they do not', () => {
    const split = confidence({ LOW: 0, MEDIUM: 0.4, HIGH: 0.6 });

    expect(agreementSentence(split, 'HIGH')).toBe('19 of 31 forecasts say High.');
  });
});

describe('minoritySentence', () => {
  it('names a worse level a fair few forecasts reached', () => {
    const c = confidence({ LOW: 0.1, MEDIUM: 0.6, HIGH: 0.3 }, 31, 'MEDIUM');

    expect(minoritySentence(c, 'MEDIUM')).toBe('9 of 31 forecasts go as far as High.');
  });

  it('stays quiet about a minority too small to plan around', () => {
    const c = confidence({ LOW: 0.1, MEDIUM: 0.8, HIGH: 0.1 }, 31, 'MEDIUM');

    expect(c.probability.HIGH).toBeLessThan(NOTABLE_SHARE);
    expect(minoritySentence(c, 'MEDIUM')).toBeUndefined();
  });

  it('never points downwards from the level shown', () => {
    const c = confidence({ LOW: 0.4, MEDIUM: 0, HIGH: 0.6 });

    expect(minoritySentence(c, 'HIGH')).toBeUndefined();
  });

  it('stays quiet when there is only one forecast', () => {
    const c = confidence({ LOW: 0, MEDIUM: 0, HIGH: 1 }, 1);

    expect(minoritySentence(c, 'HIGH')).toBeUndefined();
  });
});

describe('ConfidenceNote', () => {
  it('puts the split in words, not only in colour', () => {
    render(
      <ConfidenceNote confidence={confidence({ LOW: 0, MEDIUM: 0.4, HIGH: 0.6 })} level="HIGH" />,
    );

    expect(screen.getByText('19 of 31 forecasts say High.')).toBeInTheDocument();
    expect(screen.getByText('60% agree')).toBeInTheDocument();
  });

  it('describes the bar for a screen reader', () => {
    render(
      <ConfidenceNote confidence={confidence({ LOW: 0.1, MEDIUM: 0.3, HIGH: 0.6 })} level="HIGH" />,
    );

    expect(screen.getByRole('img')).toHaveAccessibleName(
      'Spread of forecasts: Low 10%, Medium 30%, High 60%',
    );
  });

  it('hides the bar when there is nothing to compare', () => {
    render(
      <ConfidenceNote confidence={confidence({ LOW: 0, MEDIUM: 0, HIGH: 1 }, 1)} level="HIGH" />,
    );

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('One forecast')).toBeInTheDocument();
  });

  it('warns about a High minority under a Medium headline', () => {
    render(
      <ConfidenceNote
        confidence={confidence({ LOW: 0.1, MEDIUM: 0.6, HIGH: 0.3 }, 31, 'MEDIUM')}
        level="MEDIUM"
      />,
    );

    expect(screen.getByText('9 of 31 forecasts go as far as High.')).toBeInTheDocument();
  });
});
