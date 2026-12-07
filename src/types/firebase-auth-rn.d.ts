// Firebase ships getReactNativePersistence only in its React Native build (resolved by Metro via the
// "react-native" export condition); the default web typings don't declare it.
import type { Persistence } from 'firebase/auth';

declare module 'firebase/auth' {
  export function getReactNativePersistence(storage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
  }): Persistence;
}
