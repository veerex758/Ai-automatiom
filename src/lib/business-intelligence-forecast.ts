export type DemandForecastInput = {
  recentUnits28d: number;
  priorUnits28d: number;
  recentSalesDays: number;
  availableUnits: number;
  incomingUnits: number;
};

export type DemandForecast = {
  forecastUnits30d: number;
  shortageUnits: number;
  daysOfCover: number | null;
  confidence: 'low' | 'medium' | 'high';
  trendFactor: number;
};

function safeCount(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 2_000_000_000) {
    throw new RangeError(name + ' must be a non-negative safe integer.');
  }
  return value;
}

/**
 * Weighted-velocity baseline shared with the SQL persisted forecast:
 * 70% recent 28-day sales, 30% preceding 28 days, and a capped trend modifier.
 * This is an operational estimate, not a statistical prediction guarantee.
 */
export function calculateDemandForecast(input: DemandForecastInput): DemandForecast {
  const recent = safeCount(input.recentUnits28d, 'recentUnits28d');
  const prior = safeCount(input.priorUnits28d, 'priorUnits28d');
  const salesDays = safeCount(input.recentSalesDays, 'recentSalesDays');
  const available = safeCount(input.availableUnits, 'availableUnits');
  const incoming = safeCount(input.incomingUnits, 'incomingUnits');
  if (salesDays > 28) throw new RangeError('recentSalesDays cannot exceed 28.');

  const trendFactor = prior > 0
    ? Math.max(0.75, Math.min(1.25, recent / prior))
    : 1;
  const weightedUnits28d = recent * 0.7 + prior * 0.3;
  const forecastUnits30d = Math.ceil((weightedUnits28d / 28) * trendFactor * 30);
  const shortageUnits = Math.max(0, forecastUnits30d - available - incoming);
  const daysOfCover = forecastUnits30d > 0
    ? Math.round((available / (forecastUnits30d / 30)) * 100) / 100
    : null;
  const confidence = salesDays >= 18 ? 'high' : salesDays >= 7 ? 'medium' : 'low';

  return { forecastUnits30d, shortageUnits, daysOfCover, confidence, trendFactor };
}
