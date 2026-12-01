import AsyncStorage from '@react-native-async-storage/async-storage';
import type { KeyValueStorage } from './storage';

/** Default persistent storage for the step sync queue (step data is not secret). */
export const asyncKeyValueStorage: KeyValueStorage = {
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
};
