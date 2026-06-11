import { NextResponse, type NextRequest } from "next/server";
import { 
  getFacilitiesFromDB, 
  getAccessibleFacilitiesFromDB,
  loadAllLast6Values,
  loadAllAccessibleLast6Values
} from "@/src/lib/facility-service";
import { 
  calculateCongestion, 
  getTemporalDistribution, 
  getAccessibleTemporalDistribution 
} from "@/src/lib/congestion-utils";
import { 
  predictFacility, 
  predictAccessibleFacility, 
  fallbackPredictedLevel 
} from "@/src/lib/ml-service";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "general";
    const targetDateStr = searchParams.get("date");
    const targetDate = targetDateStr ? new Date(targetDateStr) : new Date();

    if (type === "general") {
      const facilities = await getFacilitiesFromDB();
      const facilityIds = facilities.map((f: any) => f.id);
      
      // Batch load activity series for prediction
      const activityMap = await loadAllLast6Values(facilityIds, targetDate);

      const results = await Promise.all(
        facilities.map(async (f: any) => {
          const last6 = activityMap.get(f.id) || [0, 0, 0, 0, 0, 0];
          const currentAttendance = last6.reduce((a, b) => a + Math.max(0, b), 0); // Simplified attendance
          
          const capacity = f.capacity || 50;
          const { real_time_percent, real_time_level } = calculateCongestion(
            currentAttendance,
            capacity,
            f.id,
            targetDate
          );

          let predicted = await predictFacility(f.id, last6, targetDate);
          const predicted_level = predicted?.predicted_level || fallbackPredictedLevel(f.id, targetDate, {
            distributionFn: getTemporalDistribution
          });

          return {
            ...f,
            real_time_percent,
            real_time_level,
            predicted_level,
          };
        })
      );
      return NextResponse.json(results);
    } else {
      const facilities = await getAccessibleFacilitiesFromDB();
      const facilityIdMap = new Map<string, number>();
      facilities.forEach((f: any) => facilityIdMap.set(f.name, f.id));
      
      const activityMap = await loadAllAccessibleLast6Values(
        facilities.map((f: any) => f.name),
        facilityIdMap,
        targetDate
      );

      const results = await Promise.all(
        facilities.map(async (f: any) => {
          const last6 = activityMap.get(f.name) || [0, 0, 0, 0, 0, 0];
          const currentAttendance = last6.reduce((a, b) => a + Math.max(0, b), 0);

          const capacity = f.capacity || 40;
          const { real_time_percent, real_time_level } = calculateCongestion(
            currentAttendance,
            capacity,
            f.id,
            targetDate,
            { distribution: getAccessibleTemporalDistribution(f.id, targetDate) }
          );

          let predicted = await predictAccessibleFacility(f.id, last6, targetDate);
          const predicted_level = predicted?.predicted_level || fallbackPredictedLevel(f.id, targetDate, {
            distributionFn: getAccessibleTemporalDistribution
          });

          return {
            ...f,
            real_time_percent,
            real_time_level,
            predicted_level,
          };
        })
      );
      return NextResponse.json(results);
    }
  } catch (error) {
    console.error("API Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
