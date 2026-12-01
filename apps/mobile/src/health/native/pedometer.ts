import { Pedometer } from 'expo-sensors';
import type { PedometerClient } from '../PedometerAdapter';

export const pedometerClient: PedometerClient = {
  isAvailable: () => Pedometer.isAvailableAsync(),
  async requestPermission() {
    return (await Pedometer.requestPermissionsAsync()).granted;
  },
  subscribe(onSteps) {
    let last = 0;
    const sub = Pedometer.watchStepCount(({ steps }) => {
      // watchStepCount reports a running total since subscription.
      const delta = steps - last;
      last = steps;
      onSteps(delta);
    });
    return () => sub.remove();
  },
};

