import { Platform } from "react-native";
import AppleHealthKit, { HealthInputOptions } from "react-native-health";
import { HealthExportPayload, HealthSample } from "./types";

const HealthKit = AppleHealthKit as typeof AppleHealthKit & {
  Constants: {
    Permissions: Record<string, string>;
    Units: Record<string, string>;
  };
};

const permissions = {
  permissions: {
    read: [
      HealthKit.Constants.Permissions.ActiveEnergyBurned,
      HealthKit.Constants.Permissions.AppleExerciseTime,
      HealthKit.Constants.Permissions.AppleStandTime,
    ],
    write: [],
  },
};

function ensureIos() {
  if (Platform.OS !== "ios") {
    throw new Error("Apple Health export is only available on iOS.");
  }
}

function sumSamples(samples: HealthSample[]): number {
  return samples.reduce((total, sample) => total + (Number(sample.value) || 0), 0);
}

function readSamples(
  methodName: keyof typeof AppleHealthKit,
  options: HealthInputOptions,
): Promise<HealthSample[]> {
  return new Promise((resolve, reject) => {
    const method = AppleHealthKit[methodName] as unknown as (
      opts: HealthInputOptions,
      cb: (err: string | null, results: HealthSample[]) => void,
    ) => void;

    method(options, (err, results) => {
      if (err) {
        reject(new Error(String(err)));
        return;
      }

      resolve(Array.isArray(results) ? results : []);
    });
  });
}

export function isHealthKitAvailable(): Promise<boolean> {
  if (Platform.OS !== "ios") {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    AppleHealthKit.isAvailable((_err, available) => resolve(Boolean(available)));
  });
}

export async function requestHealthPermissions(): Promise<void> {
  ensureIos();

  await new Promise<void>((resolve, reject) => {
    AppleHealthKit.initHealthKit(permissions, (err) => {
      if (err) {
        reject(new Error(String(err)));
        return;
      }

      resolve();
    });
  });
}

export async function buildHealthPayload(
  personId: string,
  startDate: string,
  endDate: string,
  localDate: string,
): Promise<HealthExportPayload> {
  ensureIos();

  const baseOptions: HealthInputOptions = {
    startDate,
    endDate,
    ascending: true,
    includeManuallyAdded: true,
  };

  const kilocalorieOptions = {
    ...baseOptions,
    unit: HealthKit.Constants.Units.kilocalorie,
  };

  const minuteOptions = {
    ...baseOptions,
    unit: HealthKit.Constants.Units.minute,
  };

  const hourOptions = {
    ...baseOptions,
    unit: HealthKit.Constants.Units.hour,
  };

  const [
    activeEnergyBurnedKilocalories,
    exerciseMinutes,
    standHours,
  ] = await Promise.all([
    readSamples("getActiveEnergyBurned", kilocalorieOptions),
    readSamples("getAppleExerciseTime", minuteOptions),
    readSamples("getAppleStandTime", hourOptions),
  ]);

  const activeEnergy = sumSamples(activeEnergyBurnedKilocalories);

  return {
    type: "apple-health-data",
    user_id: personId,
    date: localDate,
    active_energy_kcal: Math.round(activeEnergy),
    exercise_minutes: Math.round(sumSamples(exerciseMinutes)),
    stand_hours: Math.round(sumSamples(standHours)),
  };
}
