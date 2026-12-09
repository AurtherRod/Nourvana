import { Pedometer } from 'expo-sensors';
import type { PedometerClient } from '../PedometerAdapter';

export const pedometerClient: PedometerClient = {
  isAvailable: () => Pedometer.isAvailableAsync(),
  async hasPermission() {
    return (await Pedometer.getPermissionsAsync()).granted;
  },
  async requestPermission() {
    // Skip the request when already granted: requestPermissionsAsync can hang on Android in that case.
    if ((await Pedometer.getPermissionsAsync()).granted) return true;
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

