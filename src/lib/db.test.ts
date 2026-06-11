import { query } from './db';

// Mock the mysql2 connection pool
jest.mock('mysql2/promise', () => ({
  createPool: jest.fn(() => ({
    getConnection: jest.fn(() => ({
      execute: jest.fn().mockResolvedValue([[{ id: 1, name: 'Test' }]]),
      release: jest.fn(),
    })),
  })),
}));

describe('db helper', () => {
  it('should execute query successfully', async () => {
    const rows = await query('SELECT 1');
    expect(rows).toBeDefined();
    expect(Array.isArray(rows)).toBe(true);
    expect(rows[0]).toHaveProperty('id');
  });
});
