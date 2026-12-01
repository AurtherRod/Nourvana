import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PedometerState, PedometerStore } from '../PedometerAdapter';

const KEY = 'fitbro.pedometerState';

/** Keeps the pedometer's running count on the device across app restarts. */
export const pedometerStore: PedometerStore = {
  async load() {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as PedometerState) : null;
  },
  async save(state) {
    await AsyncStorage.setItem(KEY, JSON.stringify(state));
  },
};
