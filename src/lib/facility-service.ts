
import { query, getDbConfig, getPool } from "./db";
import { 
  TEMPORAL_BUCKETS, 
  TEMPORAL_INTERVAL_MINUTES, 
  generateSyntheticSeries 
} from "./congestion-utils";

export async function ensureColumnsExist() {
  const config = getDbConfig();
  const database = config.database;

  try {
    // facility 테이블에 phone 컬럼이 있는지 확인
    const phoneColumns = await query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'facility' AND COLUMN_NAME = 'phone'`,
      [database]
    );

    if (phoneColumns.length === 0) {
      await query(`
        ALTER TABLE facility 
        ADD COLUMN phone VARCHAR(50) DEFAULT NULL COMMENT '전화번호'
      `);
      console.log("✅ facility 테이블에 phone 컬럼 추가 완료");
    }

    // facility 테이블에 hours 컬럼이 있는지 확인
    const hoursColumns = await query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'facility' AND COLUMN_NAME = 'hours'`,
      [database]
    );

    if (hoursColumns.length === 0) {
      await query(`
        ALTER TABLE facility 
        ADD COLUMN hours VARCHAR(200) DEFAULT NULL COMMENT '운영 시간'
      `);
      console.log("✅ facility 테이블에 hours 컬럼 추가 완료");
    }

    // accessible_facilities 테이블에 hours 컬럼이 있는지 확인
    const accessibleHoursColumns = await query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'accessible_facilities' AND COLUMN_NAME = 'hours'`,
      [database]
    );

    if (accessibleHoursColumns.length === 0) {
      await query(`
        ALTER TABLE accessible_facilities 
        ADD COLUMN hours VARCHAR(200) DEFAULT NULL COMMENT '운영 시간'
      `);
      console.log("✅ accessible_facilities 테이블에 hours 컬럼 추가 완료");
    }
  } catch (columnError: any) {
    console.warn("⚠️ 컬럼 확인/추가 중 경고:", columnError.message);
  }
}

export async function getFacilitiesWithAttendance(realTimeWindowStartSql: string, targetSql: string) {
  const config = getDbConfig();
  const database = config.database;

  try {
    const logTables = await query(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'facility_logs'`,
      [database]
    );

    const hasLogsTable = logTables.length > 0;

    if (hasLogsTable) {
      const phoneCols = await query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'facility' AND COLUMN_NAME IN ('phone', 'hours')`,
        [database]
      );
      const existingColumns = phoneCols.map((c: any) => c.COLUMN_NAME);
      const hasPhone = existingColumns.includes('phone');
      const hasHours = existingColumns.includes('hours');

      let selectPhone = hasPhone ? "COALESCE(f.phone, '') AS phone" : "'' AS phone";
      let selectHours = hasHours ? "COALESCE(f.hours, '') AS hours" : "'' AS hours";
      let groupByPhone = hasPhone ? ", f.phone" : "";
      let groupByHours = hasHours ? ", f.hours" : "";

      const querySql = `
        SELECT 
          f.id,
          f.name,
          f.capacity,
          f.address,
          f.latitude AS lat,
          f.longitude AS lng,
          ${selectPhone},
          ${selectHours},
          COALESCE(SUM(
            CASE 
              WHEN fl.timestamp > ? AND fl.timestamp <= ? THEN 
                CASE fl.log_type WHEN 'ENTRY' THEN 1 WHEN 'EXIT' THEN -1 ELSE 0 END
              ELSE 0
            END
          ), 0) AS current_attendance
        FROM facility f
        LEFT JOIN facility_logs fl ON f.id = fl.facility_id
        GROUP BY f.id, f.name, f.capacity, f.address, f.latitude, f.longitude${groupByPhone}${groupByHours}
        ORDER BY f.id
      `;
      return await query(querySql, [realTimeWindowStartSql, targetSql]);
    } else {
      const phoneCols = await query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'facility' AND COLUMN_NAME IN ('phone', 'hours')`,
        [database]
      );
      const existingColumns = phoneCols.map((c: any) => c.COLUMN_NAME);
      const hasPhone = existingColumns.includes('phone');
      const hasHours = existingColumns.includes('hours');

      let selectPhone = hasPhone ? "COALESCE(phone, '') AS phone" : "'' AS phone";
      let selectHours = hasHours ? "COALESCE(hours, '') AS hours" : "'' AS hours";

      return await query(
        `SELECT id, name, capacity, address, latitude AS lat, longitude AS lng, ${selectPhone}, ${selectHours}, 0 AS current_attendance FROM facility ORDER BY id`
      );
    }
  } catch (error) {
    console.error("❌ 시설 데이터 조회 실패:", error);
    // Fallback
    return await query(
      `SELECT id, name, capacity, address, latitude AS lat, longitude AS lng, '' AS phone, '' AS hours, 0 AS current_attendance FROM facility ORDER BY id`
    );
  }
}

export async function loadAllLast6Values(
  facilityIds: number[],
  date: Date
): Promise<Map<number, number[]>> {
  if (facilityIds.length === 0) {
    return new Map();
  }

  const bucketMs = TEMPORAL_INTERVAL_MINUTES * 60 * 1000;
  const bucketCount = TEMPORAL_BUCKETS;
  const TEMPORAL_WINDOW_MS = bucketCount * bucketMs;
  const windowStart = new Date(date.getTime() - TEMPORAL_WINDOW_MS);

  const rows = await query(
    `
    SELECT facility_id, timestamp, log_type
    FROM facility_logs
    WHERE facility_id IN (?)
      AND timestamp > ?
      AND timestamp <= ?
    ORDER BY facility_id, timestamp ASC
    `,
    [facilityIds, windowStart, date]
  );

  const resultMap = new Map<number, number[]>();
  facilityIds.forEach((id) => {
    resultMap.set(id, new Array(bucketCount).fill(0));
  });

  for (const row of rows as any[]) {
    const facilityId = Number(row.facility_id);
    if (!resultMap.has(facilityId)) continue;

    const ts = new Date(row.timestamp);
    if (Number.isNaN(ts.getTime())) continue;

    const deltas = resultMap.get(facilityId)!;
    const bucketIndex = Math.min(
      bucketCount - 1,
      Math.max(0, Math.floor((ts.getTime() - windowStart.getTime()) / bucketMs))
    );

    if (row.log_type === "ENTRY") deltas[bucketIndex] += 1;
    else if (row.log_type === "EXIT") deltas[bucketIndex] -= 1;
  }

  for (const [facilityId, deltas] of resultMap.entries()) {
    if (!deltas.some((value) => value !== 0)) {
      resultMap.set(facilityId, generateSyntheticSeries(facilityId, date));
    }
  }

  return resultMap;
}

export async function getFacilitiesFromDB() {
  return await query(
    `SELECT id, name, capacity, address, latitude AS lat, longitude AS lng, phone, hours FROM facility ORDER BY id`
  );
}

export async function getAccessibleFacilitiesFromDB() {
  return await query(
    `SELECT id, name, capacity, address, latitude AS lat, longitude AS lng, phone, hours FROM accessible_facilities ORDER BY id`
  );
}

export async function getFacilityAttendance(facilityId: number, targetDate: Date) {
  const windowStart = new Date(targetDate.getTime() - 90 * 60 * 1000); // 90 min window
  return await query(
    `SELECT log_type FROM facility_logs WHERE facility_id = ? AND timestamp > ? AND timestamp <= ?`,
    [facilityId, windowStart, targetDate]
  );
}

export async function getAccessibleFacilityAttendance(facilityId: number, targetDate: Date) {
  // Find name first because logs use name (based on existing service code)
  const facilities = await query('SELECT name FROM accessible_facilities WHERE id = ?', [facilityId]);
  if (facilities.length === 0) return [];
  const facilityName = facilities[0].name;

  const windowStart = new Date(targetDate.getTime() - 90 * 60 * 1000);
  return await query(
    `SELECT log_type FROM accessibility_facilities_logs WHERE facility_name = ? AND created_at > ? AND created_at <= ?`,
    [facilityName, windowStart, targetDate]
  );
}
