import type { RiskConfidence, RiskLevel } from '../types';

const LABEL: Record<RiskLevel, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' };
const ORDER: RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH'];

/**
 * A minority this large is worth saying out loud even when it is not the headline: a one-in-five
 * chance of a High day is something to plan around. A presentation choice, not a published figure.
 */
export const NOTABLE_SHARE = 0.2;

const members = (share: number, total: number) => Math.round(share * total);

/** "7 of 31 forecasts", or "1 of 31 forecast" read properly. */
function countOf(share: number, total: number) {
  const n = members(share, total);
  return `${n} of ${total} forecast${total === 1 ? '' : 's'}`;
}

export function agreementSentence(confidence: RiskConfidence, level: RiskLevel): string {
  const { agreement, agreementLabel, memberCount } = confidence;

  switch (agreementLabel) {
    case 'SINGLE_FORECAST':
      return 'From one forecast only, so there is no spread to compare.';
    case 'UNANIMOUS':
      return `All ${memberCount} forecasts say ${LABEL[level]}.`;
    default:
      return `${countOf(agreement, memberCount)} say ${LABEL[level]}.`;
  }
}

/** The minority worth naming beside the headline: a higher level a fair few members reached. */
export function minoritySentence(confidence: RiskConfidence, level: RiskLevel): string | undefined {
  if (confidence.agreementLabel === 'SINGLE_FORECAST') return undefined;

  for (const candidate of [...ORDER].reverse()) {
    const share = confidence.probability[candidate];
    if (ORDER.indexOf(candidate) <= ORDER.indexOf(level)) break;
    if (share >= NOTABLE_SHARE) {
      return `${countOf(share, confidence.memberCount)} go as far as ${LABEL[candidate]}.`;
    }
  }
  return undefined;
}

/**
 * How much the forecast agrees with itself about one day.
 *
 * The weather service runs its model many times from slightly different starting points. Where
 * those runs agree, the day is worth planning around; where they split, it is worth watching
 * rather than acting on. The split is given in words first, because colour alone would say
 * nothing to a screen reader or to anyone who cannot tell the bands apart.
 */
export function ConfidenceNote({
  confidence,
  level,
}: {
  confidence: RiskConfidence;
  level: RiskLevel;
}) {
  const minority = minoritySentence(confidence, level);
  const single = confidence.agreementLabel === 'SINGLE_FORECAST';

  const breakdown = ORDER.map(
    (l) => `${LABEL[l]} ${Math.round(confidence.probability[l] * 100)}%`,
  ).join(', ');

  return (
    <div className="confidence">
      <p className="confidence__text">
        <span
          className={`confidence__chip confidence__chip--${confidence.agreementLabel.toLowerCase()}`}
        >
          {single ? 'One forecast' : `${Math.round(confidence.agreement * 100)}% agree`}
        </span>{' '}
        <span className="muted">{agreementSentence(confidence, level)}</span>{' '}
        {minority && <strong className="confidence__minority">{minority}</strong>}
      </p>

      {!single && (
        <span
          className="confidence__bar"
          role="img"
          aria-label={`Spread of forecasts: ${breakdown}`}
        >
          {ORDER.map((l) =>
            confidence.probability[l] > 0 ? (
              <span
                key={l}
                className={`confidence__band confidence__band--${l.toLowerCase()}`}
                style={{ width: `${confidence.probability[l] * 100}%` }}
              />
            ) : null,
          )}
        </span>
      )}
    </div>
  );
}
