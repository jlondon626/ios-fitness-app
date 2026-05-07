export type AppSettings = {
  userID: string;
  displayName: string;
  goalWeightKg: string;
  averageDailyCalorieTarget: string;
  weeklyCalorieBurnedTarget: string;
  azureFunctionUrl: string;
  authToken?: string;
};

export type UserProfile = {
  userID: string;
  displayName?: string;
  timezone?: string;
  goalWeightKg?: number;
  averageDailyCalorieTarget?: number;
  weeklyCalorieTarget?: number;
  active?: boolean;
  updatedAt?: string;
};

export type Participant = {
  userID?: string;
  displayName?: string;
  forfeit?: unknown;
  [key: string]: unknown;
};

export type ForfeitRule = {
  enabled?: boolean;
  trigger?: string;
  description?: string;
  messageTemplate?: string;
  forfeitItem?: string;
  minimumWearTimeMinutes?: number;
  spendLimitGBP?: number;
  logisticsExamples?: string[];
  [key: string]: unknown;
};

export type ForfeitDetails = {
  weekly?: ForfeitRule;
  monthly?: ForfeitRule;
  championship?: ForfeitRule;
  [key: string]: ForfeitRule | undefined;
};

export type ChallengeRules = {
  description?: string;
  scoring?: string[];
  tieBreaker?: string;
  healthDataWindow?: string;
  sections?: Array<{
    title?: string;
    points?: string[];
  }>;
  minimumData?: {
    requiredDailyMetrics?: string[];
    missingMetricTreatment?: string;
    missingDayTreatment?: string;
  };
  caps?: {
    description?: string;
    activeEnergy?: string;
    exerciseMinutes?: string;
    standHours?: string;
  };
  [key: string]: unknown;
};

export type Challenge = {
  challengeID: string;
  name?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  scoringVersion?: string | number;
  participants?: Array<Participant | string>;
  participantProfiles?: UserProfile[] | Record<string, UserProfile>;
  rules?: ChallengeRules;
  forfeits?: ForfeitDetails;
  forfeitDetails?: ForfeitDetails;
  [key: string]: unknown;
};

export type LeaderboardRow = {
  userID?: string;
  user_id?: string;
  participantId?: string;
  displayName?: string;
  display_name?: string;
  rank?: number;
  score?: number;
  weeklyPoints?: number;
  periodPoints?: number;
  seasonPointsToDate?: number;
  weeklyWinsToDate?: number;
  totalScore?: number;
  total_score?: number;
  scoreDocumentIds?: string[];
  [key: string]: unknown;
};

export type LeaderboardKind = "week" | "month" | "final";

export type LeaderboardMessage = {
  id?: string;
  type?: "leaderboard_ai_message" | string;
  challengeID?: string;
  challengeId?: string;
  leaderboardId?: string;
  leaderboardType?: string;
  leaderboardKind?: LeaderboardKind | string;
  periodStartDate?: string;
  periodEndDate?: string;
  status?: string;
  channel?: string;
  message?: string;
  generatedAt?: string;
  version?: number;
  [key: string]: unknown;
};

export type Leaderboard = {
  leaderboardID?: string;
  id?: string;
  type?: "leaderboard_week" | "leaderboard_month" | "leaderboard_final" | string;
  challengeID?: string;
  challengeId?: string;
  kind?: "week" | "month" | "final" | string;
  leaderboardKind?: LeaderboardKind | string;
  periodLabel?: string;
  periodStart?: string;
  periodEnd?: string;
  periodStartDate?: string;
  periodEndDate?: string;
  status?: string;
  version?: number;
  rows?: LeaderboardRow[];
  rankings?: LeaderboardRow[];
  entries?: LeaderboardRow[];
  winnerParticipantId?: string;
  loserParticipantId?: string;
  aiMessageId?: string;
  aiMessageStatus?: string;
  aiMessageGeneratedAt?: string;
  aiMessage?: string;
  message?: string;
  generatedAt?: string;
  [key: string]: unknown;
};

export type AppBootstrap = {
  user?: UserProfile | null;
  currentUser?: UserProfile | null;
  profile?: UserProfile | null;
  challenge?: Challenge | null;
  currentChallenge?: Challenge | null;
  upcomingChallenge?: Challenge | null;
  activeOrUpcomingChallenge?: Challenge | null;
  [key: string]: unknown;
};

export type HealthSample = {
  startDate?: string;
  endDate?: string;
  value?: number;
  sourceName?: string;
  sourceId?: string;
  metadata?: Record<string, unknown>;
};

export type HealthExportPayload = {
  type: "apple-health-data";
  user_id: string;
  date: string;
  active_energy_kcal: number;
  exercise_minutes: number;
  stand_hours: number;
};

export type HealthExportBatchPayload = HealthExportPayload[];

export type ExportResult = {
  payload: HealthExportBatchPayload;
  status: number;
};
