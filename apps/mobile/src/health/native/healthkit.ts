import {
  HKCategoryTypeIdentifier,
  isHealthDataAvailable,
  queryQuantitySamples,
  queryStatisticsForQuantity,
  HKQuantityTypeIdentifier,
  HKStatisticsOptions,
  HKUnits,
  requestAuthorization,
} from '@kingstinct/react-native-healthkit';
import type { HealthKitClient } from '../HealthKitAdapter';

const STEP_COUNT = HKQuantityTypeIdentifier.stepCount;

export const healthKitClient: HealthKitClient = {
  isAvailable: () => isHealthDataAvailable(),
  requestStepReadAuthorization: () => requestAuthorization([STEP_COUNT, HKCategoryTypeIdentifier.sleepAnalysis]),
  async getStepTotal(from, to) {
    const stats = await queryStatisticsForQuantity(STEP_COUNT, [HKStatisticsOptions.cumulativeSum], from, to, HKUnits.Count);
    return stats.sumQuantity?.quantity ?? 0;
  },
  async getStepSamples(from, to) {
    const samples = await queryQuantitySamples(STEP_COUNT, { from, to, unit: HKUnits.Count, ascending: true });
    return samples.map((s) => ({
      startDate: s.startDate,
      endDate: s.endDate,
      steps: s.quantity,
      wasUserEntered: s.metadata?.HKWasUserEntered === true,
    }));
  },
};
