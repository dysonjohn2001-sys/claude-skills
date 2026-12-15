import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * AsyncStorage that never throws. Some browsers (private windows, sandboxed frames) refuse
 * localStorage; then values live in memory for this session instead of breaking the app.
 */
const memory = new Map<string, string>();

export const storage = {
  async getItem(key: string): Promise<string | null> {
    try {
      return (await AsyncStorage.getItem(key)) ?? memory.get(key) ?? null;
    } catch {
      return memory.get(key) ?? null;
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    memory.set(key, value);
    try {
      await AsyncStorage.setItem(key, value);
    } catch {
      /* kept in memory */
    }
  },
  async removeItem(key: string): Promise<void> {
    memory.delete(key);
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      /* already gone from memory */
    }
  },
};
