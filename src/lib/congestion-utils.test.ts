import { calculateCongestion, getTemporalDistribution } from './congestion-utils';

describe('congestion-utils', () => {
  it('should calculate congestion correctly', () => {
    const facilityId = 1;
    const targetDate = new Date('2026-06-01T12:00:00');
    const attendanceCount = 10;
    const capacity = 50;

    const result = calculateCongestion(attendanceCount, capacity, facilityId, targetDate);
    expect(result).toHaveProperty('real_time_percent');
    expect(result).toHaveProperty('real_time_level');
    expect(['여유', '보통', '혼잡']).toContain(result.real_time_level);
  });

  it('should return valid temporal distribution', () => {
    const facilityId = 1;
    const targetDate = new Date('2026-06-01T12:00:00');
    const distribution = getTemporalDistribution(facilityId, targetDate);
    
    expect(distribution).toHaveLength(3);
    const sum = distribution.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 5);
  });
});
