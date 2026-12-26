import { gql } from '@apollo/client';

/** v4.3: the farm and its fields, to choose where the grass is being cut. */
export const SILAGE_FARM_QUERY = gql`
  query SilageFarm($farmId: ID!) {
    farm(id: $farmId) {
      id
      name
      myRole
      fields {
        id
        name
      }
    }
  }
`;

export const SILAGE_PLAN_QUERY = gql`
  query SilagePlan($farmId: ID!, $fieldId: ID, $input: SilageCutInput!) {
    silagePlan(farmId: $farmId, fieldId: $fieldId, input: $input) {
      fieldId
      fieldName
      generatedAt
      crop
      swath
      band {
        min
        max
      }
      maxWiltHours
      best {
        mowDate
      }
      windows {
        mowDate
        mowHour
        verdict
        readyAfterHours
        readyAt
        tooDryAfterHours
        maxWiltHours
        waterToRemoveMm
        dryingAvailableMm
        limitedBy
        rainOnSwathMm
        rainBeforeMowMm
        projectedDryMatterPct
        reason
      }
    }
  }
`;
