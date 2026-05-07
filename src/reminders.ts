import * as Notifications from "expo-notifications";

const WEEKLY_SYNC_REMINDER_ID = "weekly-clean-sync-reminder";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

async function ensureNotificationPermission(): Promise<void> {
  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;

  if (status !== "granted") {
    const requested = await Notifications.requestPermissionsAsync();
    status = requested.status;
  }

  if (status !== "granted") {
    throw new Error("Notification permission is required for the weekly sync reminder.");
  }
}

export async function scheduleWeeklySyncReminder(): Promise<void> {
  await ensureNotificationPermission();
  await Notifications.cancelScheduledNotificationAsync(WEEKLY_SYNC_REMINDER_ID);

  await Notifications.scheduleNotificationAsync({
    identifier: WEEKLY_SYNC_REMINDER_ID,
    content: {
      title: "Health Export",
      body: "Open the app to ensure clean sync ahead of tomorrow's results",
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
      weekday: 7,
      hour: 21,
      minute: 0,
    },
  });
}

export async function cancelWeeklySyncReminder(): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(WEEKLY_SYNC_REMINDER_ID);
}
