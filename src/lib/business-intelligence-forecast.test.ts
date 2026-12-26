import { describe, expect, it } from 'vitest';
import { calculateDemandForecast } from './business-intelligence-forecast';

describe('business intelligence demand forecasting', () => {
  it('weights recent sales more heavily and caps an accelerating trend', () => {
    const result = calculateDemandForecast({
      recentUnits28d: 56,
      priorUnits28d: 28,
      recentSalesDays: 20,
      availableUnits: 10,
      incomingUnits: 5
    });
    expect(result.trendFactor).toBe(1.25);
    expect(result.forecastUnits30d).toBe(64);
    expect(result.shortageUnits).toBe(49);
    expect(result.confidence).toBe('high');
  });

  it('does not invent demand where no paid sales exist', () => {
    expect(calculateDemandForecast({
      recentUnits28d: 0,
      priorUnits28d: 0,
      recentSalesDays: 0,
      availableUnits: 12,
      incomingUnits: 4
    })).toMatchObject({
      forecastUnits30d: 0,
      shortageUnits: 0,
      daysOfCover: null,
      confidence: 'low'
    });
  });

  it('uses incoming purchase quantities when calculating stock shortages', () => {
    expect(calculateDemandForecast({
      recentUnits28d: 28,
      priorUnits28d: 28,
      recentSalesDays: 10,
      availableUnits: 10,
      incomingUnits: 25
    }).shortageUnits).toBe(0);
  });

  it('rejects invalid history, stock and sales-day inputs', () => {
    expect(() => calculateDemandForecast({
      recentUnits28d: -1, priorUnits28d: 0, recentSalesDays: 0, availableUnits: 0, incomingUnits: 0
    })).toThrow();
    expect(() => calculateDemandForecast({
      recentUnits28d: 1, priorUnits28d: 0, recentSalesDays: 29, availableUnits: 0, incomingUnits: 0
    })).toThrow();
  });
});
