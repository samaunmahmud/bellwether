import {
  bestSilageWindow,
  DM_TARGET,
  MAX_WILT_HOURS,
  silageWindows,
  type SilageCrop,
  type SilageCutOptions,
  type SwathTreatment,
} from '@bellwether/risk-engine';
import { appError } from '../errors';
import type { FarmService } from './farmService';
import type { ForecastService } from './forecastService';
import type { LocationService } from './locationService';

export interface SilageDeps {
  farmService: FarmService;
  forecastService: ForecastService;
  locations: LocationService;
  now?: () => Date;
}

export interface SilageCutRequest {
  crop: SilageCrop;
  swath: SwathTreatment;
  startingDryMatterPct: number;
  freshYieldTPerHa: number;
  mowHour?: number | null;
}

/**
 * What a farmer can sensibly be asked for. The planner itself only rejects the impossible; the
 * API also rejects the absurd, so a mistyped yield cannot produce a confident-looking answer.
 */
const LIMITS = {
  dryMatterPct: { min: 10, max: 40 },
  freshYieldTPerHa: { min: 1, max: 60 },
  mowHour: { min: 0, max: 23 },
};

function checkedOptions(input: SilageCutRequest): SilageCutOptions {
  if (!(input.crop in DM_TARGET)) throw appError('BAD_INPUT', 'Choose a clamp or bales');
  if (input.swath !== 'SPREAD' && input.swath !== 'ROW') {
    throw appError('BAD_INPUT', 'Choose a spread swath or a tight row');
  }
  const dm = input.startingDryMatterPct;
  if (!Number.isFinite(dm) || dm < LIMITS.dryMatterPct.min || dm > LIMITS.dryMatterPct.max) {
    throw appError(
      'BAD_INPUT',
      `Standing dry matter should be between ${LIMITS.dryMatterPct.min}% and ${LIMITS.dryMatterPct.max}%`,
    );
  }
  const yieldT = input.freshYieldTPerHa;
  if (
    !Number.isFinite(yieldT) ||
    yieldT < LIMITS.freshYieldTPerHa.min ||
    yieldT > LIMITS.freshYieldTPerHa.max
  ) {
    throw appError(
      'BAD_INPUT',
      `Fresh yield should be between ${LIMITS.freshYieldTPerHa.min} and ${LIMITS.freshYieldTPerHa.max} tonnes per hectare`,
    );
  }
  const mowHour = input.mowHour ?? undefined;
  if (mowHour !== undefined && (!Number.isInteger(mowHour) || mowHour < 0 || mowHour > 23)) {
    throw appError('BAD_INPUT', 'Mowing time should be an hour of the day');
  }
  return {
    crop: input.crop,
    swath: input.swath,
    startingDryMatterPct: dm,
    freshYieldTPerHa: yieldT,
    ...(mowHour === undefined ? {} : { mowHour }),
  };
}

/** v4.3: when the weather allows grass to be cut and wilted to target dry matter. */
export function createSilageService(deps: SilageDeps) {
  const now = deps.now ?? (() => new Date());

  return {
    async plan(userId: string, farmId: string, fieldId: string | null, input: SilageCutRequest) {
      const farm = await deps.farmService.requireFarm(userId, farmId, 'view');
      const options = checkedOptions(input);

      // A field may be pinned on the map, or have its own postcode, or neither. Fall back to the
      // farm, and say which field the forecast was taken for so the answer can be checked.
      let field = null;
      if (fieldId) {
        field = await deps.farmService.getField(fieldId);
        if (!field || field.farmId !== farmId) throw appError('NOT_FOUND', 'Field not found');
      }

      const location =
        field?.latitude != null && field.longitude != null
          ? { latitude: field.latitude, longitude: field.longitude }
          : await deps.locations.findPostcode(field?.postcode || farm.postcode);

      const days = await deps.forecastService.getDaysAt(location.latitude, location.longitude);
      const windows = silageWindows(days, options);

      return {
        location: { latitude: location.latitude, longitude: location.longitude },
        fieldId: field?.id ?? null,
        fieldName: field?.name ?? null,
        generatedAt: now().toISOString(),
        crop: options.crop,
        swath: options.swath,
        band: DM_TARGET[options.crop],
        maxWiltHours: MAX_WILT_HOURS[options.crop],
        windows,
        best: bestSilageWindow(windows),
      };
    },
  };
}

export type SilageService = ReturnType<typeof createSilageService>;
