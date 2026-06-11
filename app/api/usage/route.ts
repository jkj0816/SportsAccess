import { NextResponse } from "next/server"
import { query } from "@/src/lib/db"

// GET /api/usage?userId=1
// - 사용자가 실제 이용한 시설 목록
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const userId = searchParams.get("userId")
    const all = searchParams.get("all") === "true"

    if (!userId) {
      return NextResponse.json({ error: "userId 필요" }, { status: 400 })
    }

    const numericUserId = Number(userId)
    if (!numericUserId || isNaN(numericUserId)) {
      return NextResponse.json({ error: "유효하지 않은 userId" }, { status: 400 })
    }

    // 이용 내역 조회
    const usageRows = await query(
      `
      SELECT 
        u.id AS usage_id,
        u.facility_id,
        u.used_at,
        DATE_FORMAT(u.used_at, '%Y-%m-%d') AS used_date,
        DATE_FORMAT(u.used_at, '%H:%i') AS used_time
      FROM facility_usage u
      WHERE u.user_id = ?
      ORDER BY u.used_at DESC
      `,
      [numericUserId]
    )

    if (usageRows.length === 0) {
      return NextResponse.json([], { status: 200 })
    }

    const usageIds = usageRows.map((u) => u.usage_id)
    const facilityIds = [...new Set(usageRows.map((u) => u.facility_id))]

    // 리뷰 작성 여부 확인
    const reviews = await query(
      `SELECT DISTINCT facility_usage_id 
       FROM facility_reviews 
       WHERE facility_usage_id IN (${usageIds.map(() => "?").join(",")})`,
      usageIds
    )
    const reviewSet = new Set(reviews.map((r) => r.facility_usage_id))

    // 시설 정보 조회
    let facilityMap = new Map<number, any>()
    if (facilityIds.length > 0) {
      const facilities = await query(
        `SELECT id, name, address, capacity, latitude AS lat, longitude AS lng 
         FROM facility WHERE id IN (${facilityIds.map(() => "?").join(",")})`,
        facilityIds
      )
      facilities.forEach((f: any) => facilityMap.set(f.id, f))
    }

    // 결과 조립 및 필터링
    let results = usageRows.map((u) => {
      const facility = facilityMap.get(u.facility_id)
      return {
        id: facility?.id || u.facility_id,
        usage_id: u.usage_id,
        name: facility?.name || `시설 ID: ${u.facility_id}`,
        address: facility?.address || "",
        image: "/placeholder.svg",
        capacity: facility?.capacity || 0,
        lat: facility?.lat || null,
        lng: facility?.lng || null,
        used_date: u.used_date,
        used_time: u.used_time,
        used_at: u.used_at,
        has_review: reviewSet.has(u.usage_id),
      }
    })

    if (!all) {
      results = results.filter((r) => !r.has_review)
    }

    return NextResponse.json(results, { status: 200 })
  } catch (error) {
    console.error("이용 내역 조회 오류:", error)
    return NextResponse.json([], { status: 200 })
  }
}
