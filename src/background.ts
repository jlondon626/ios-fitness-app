import * as BackgroundFetch from "expo-background-fetch";
import * as TaskManager from "expo-task-manager";
import { exportCompletedDailyHealthData } from "./exporter";

export const HEALTH_EXPORT_TASK = "health-export-background-task";

TaskManager.defineTask(HEALTH_EXPORT_TASK, async () => {
  try {
    const results = await exportCompletedDailyHealthData();
    return results.length > 0
      ? BackgroundFetch.BackgroundFetchResult.NewData
      : BackgroundFetch.BackgroundFetchResult.NoData;
  } catch (error) {
    console.warn("Background health export failed", error);
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

export async function registerBackgroundExport(): Promise<void> {
  const status = await BackgroundFetch.getStatusAsync();

  if (
    status === BackgroundFetch.BackgroundFetchStatus.Restricted ||
    status === BackgroundFetch.BackgroundFetchStatus.Denied
  ) {
    throw new Error("iOS background fetch is not available for this app.");
  }

  const registered = await TaskManager.isTaskRegisteredAsync(HEALTH_EXPORT_TASK);
  if (!registered) {
    await BackgroundFetch.registerTaskAsync(HEALTH_EXPORT_TASK, {
      minimumInterval: 60 * 60,
      stopOnTerminate: false,
      startOnBoot: true,
    });
  }
}

export async function isBackgroundExportRegistered(): Promise<boolean> {
  return TaskManager.isTaskRegisteredAsync(HEALTH_EXPORT_TASK);
}

export async function unregisterBackgroundExport(): Promise<void> {
  const registered = await TaskManager.isTaskRegisteredAsync(HEALTH_EXPORT_TASK);
  if (registered) {
    await BackgroundFetch.unregisterTaskAsync(HEALTH_EXPORT_TASK);
  }
}
