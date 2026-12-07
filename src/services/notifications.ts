import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import type { Alert } from '@/features/alerts/alerts';

/**
 * Local (on-device) notifications only — no push server, no FCM, no cost. Once a day, when the app
 * is opened or brought to the foreground, a summary of what needs attention is shown if the user
 * switched reminders on (per user, per device).
 */
const enabledKey = (uid: string) => `notif:${uid}`;
const lastKey = (uid: string) => `notif_last:${uid}`;
const CHANNEL = 'alerts';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export async function remindersEnabled(uid: string) {
  return (await AsyncStorage.getItem(enabledKey(uid))) === '1';
}

/** Turns reminders on/off. Asks Android for permission when switching on. Returns the new state. */
export async function setReminders(uid: string, on: boolean): Promise<boolean> {
  if (on) {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Reminders', importance: AndroidImportance.DEFAULT });
    }
    const cur = await Notifications.getPermissionsAsync();
    const granted = cur.granted || (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return false;
  }
  await AsyncStorage.setItem(enabledKey(uid), on ? '1' : '0');
  return on;
}

/** Shows at most one summary notification per day. `text` builds the translated message. */
export async function notifyDaily(uid: string, today: number, alerts: Alert[], text: (a: Alert[]) => { title: string; body: string }) {
  if (!alerts.length || !(await remindersEnabled(uid))) return;
  if ((await AsyncStorage.getItem(lastKey(uid))) === String(today)) return;
  const { title, body } = text(alerts);
  await Notifications.scheduleNotificationAsync({ content: { title, body, data: { url: '/alerts' } }, trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null });
  await AsyncStorage.setItem(lastKey(uid), String(today));
}
