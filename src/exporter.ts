import { getMissingHealthDates, postHealthExport } from "./api";
import { buildHealthPayload, requestHealthPermissions } from "./health";
import { loadSettings } from "./storage";
import { MANUAL_EXPORT_START_DATE } from "./manualExportConfig";
import { ExportResult, HealthExportPayload } from "./types";

const MAX_DAILY_CATCHUP_DAYS = 7;

type ExportSettings = {
  userID: string;
};

function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

function toLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function fromLocalDateKey(localDate: string): Date {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function todayKey(): string {
  return toLocalDateKey(startOfToday());
}

function isAfterLocalDate(left: string, right: string): boolean {
  return fromLocalDateKey(left).getTime() > fromLocalDateKey(right).getTime();
}

function dayWindow(
  localDate: string,
  options: { allowPartialToday?: boolean } = {},
): { startDate: string; endDate: string } {
  const start = fromLocalDateKey(localDate);
  const now = new Date();
  const end =
    options.allowPartialToday && toLocalDateKey(now) === localDate
      ? now
      : addDays(start, 1);

  return {
    startDate: start.toISOString(),
    endDate: end.toISOString(),
  };
}

function validateLocalDate(localDate: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) {
    throw new Error(`Invalid local date: ${localDate}`);
  }

  const startDate = fromLocalDateKey(localDate);
  if (Number.isNaN(startDate.getTime()) || toLocalDateKey(startDate) !== localDate) {
    throw new Error(`Invalid local date: ${localDate}`);
  }

  if (startDate.getTime() > new Date().getTime()) {
    throw new Error(`Local date cannot be in the future: ${localDate}`);
  }

  return startDate;
}

function isInDateRange(localDate: string, startDate: string, endDate: string): boolean {
  return !isAfterLocalDate(startDate, localDate) && !isAfterLocalDate(localDate, endDate);
}

async function getExportSettings(): Promise<ExportSettings> {
  const settings = await loadSettings();
  const userID = settings.userID.trim();

  if (!userID) {
    throw new Error("Select a user before exporting.");
  }

  return {
    userID,
  };
}

async function getMissingDates(
  settings: ExportSettings,
  startDate: string,
  endDate: string,
  todayDate: string,
): Promise<string[]> {
  const uniqueDates = new Set<string>();
  const missingDates = await getMissingHealthDates(settings.userID, startDate, endDate, todayDate);
  for (const value of missingDates) {
    validateLocalDate(value);
    if (isInDateRange(value, startDate, endDate)) {
      uniqueDates.add(value);
    }
  }

  return Array.from(uniqueDates).sort();
}

async function exportCompleteDay(
  settings: ExportSettings,
  localDate: string,
  options: { allowPartialToday?: boolean } = {},
): Promise<HealthExportPayload> {
  const { startDate, endDate } = dayWindow(localDate, options);
  return buildHealthPayload(
    settings.userID,
    startDate,
    endDate,
    localDate,
  );
}

export async function exportMissingDailyHealthData(): Promise<ExportResult[]> {
  const settings = await getExportSettings();
  await requestHealthPermissions();

  validateLocalDate(MANUAL_EXPORT_START_DATE);

  const todayDate = todayKey();
  if (isAfterLocalDate(MANUAL_EXPORT_START_DATE, todayDate)) {
    return [];
  }

  const missingDates = await getMissingDates(
    settings,
    MANUAL_EXPORT_START_DATE,
    todayDate,
    todayDate,
  );
  const payloads: HealthExportPayload[] = [];

  for (const localDate of missingDates) {
    payloads.push(await exportCompleteDay(settings, localDate, { allowPartialToday: true }));
  }

  if (payloads.length === 0) {
    return [];
  }

  const response = await postHealthExport(payloads);
  return [{
    payload: payloads,
    status: Number(response.status) || 200,
  }];
}

export async function exportCompletedDailyHealthData(): Promise<ExportResult[]> {
  const settings = await getExportSettings();
  await requestHealthPermissions();

  const finalDate = todayKey();
  const firstDate = toLocalDateKey(addDays(fromLocalDateKey(finalDate), -(MAX_DAILY_CATCHUP_DAYS - 1)));

  const payloads: HealthExportPayload[] = [];
  for (
    let date = firstDate;
    !isAfterLocalDate(date, finalDate);
    date = toLocalDateKey(addDays(fromLocalDateKey(date), 1))
  ) {
    payloads.push(await exportCompleteDay(settings, date, { allowPartialToday: true }));
  }

  const response = await postHealthExport(payloads);

  return [{
    payload: payloads,
    status: Number(response.status) || 200,
  }];
}
