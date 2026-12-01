import * as Application from 'expo-application';
import * as Device from 'expo-device';
import JailMonkey from 'jail-monkey';
import { Platform } from 'react-native';
import { createTamperDetector } from '../tamper';
import type { DeviceIdProvider } from '../types';

export const getDeviceId: DeviceIdProvider = async () => {
  const id =
    Platform.OS === 'android' ? Application.getAndroidId() : await Application.getIosIdForVendorAsync();
  return id ?? `${Device.modelName ?? 'unknown'}-${Device.osBuildId ?? 'unknown'}`;
};

export const detectTamper = createTamperDetector({
  isRootedOrJailbroken: async () => JailMonkey.isJailBroken() || (await Device.isRootedExperimentalAsync()),
  hasMockLocation: async () => JailMonkey.canMockLocation(),
  isEmulator: async () => !Device.isDevice,
});
