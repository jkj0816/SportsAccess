import { NextResponse } from "next/server"

import { query } from "@/src/lib/db"

// GET /api/reviews
// - 전체 리뷰
// - ?facilityId=1 → 해당 시설 리뷰만
// - ?userId=3 → 특정 유저의 리뷰만
// - ?search=서울 or 시설명 → 시설명/주소 기준 검색
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const facilityId = searchParams.get("facilityId")
    const userId = searchParams.get("userId")
    const search = searchParams.get("search")

    const where: string[] = []
    const params: any[] = []

    if (facilityId) {
      where.push("r.facility_id = ?")
      params.push(Number(facilityId))
    }
    if (userId) {
      where.push("r.user_id = ?")
      params.push(Number(userId))
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : ""

    // 리뷰 데이터 조회
    const rows = await query(
      `
      SELECT
        r.id,
        r.facility_id,
        r.user_id,
        r.user_name,
        r.rating,
        r.content,
        r.tags,
        DATE_FORMAT(r.created_at, '%Y-%m-%d') AS date
      FROM facility_reviews r
      ${whereSql}
      ORDER BY r.created_at DESC
      `,
      params
    )

    // 시설 정보 조회
    const facilityIds = [...new Set((rows as any[]).map((r) => r.facility_id))]
    let facilityMap = new Map<number, { name: string; address: string }>()

    if (facilityIds.length > 0) {
      const placeholders = facilityIds.map(() => "?").join(",")
      const facilities = await query(
        `SELECT id, name, address FROM facility WHERE id IN (${placeholders})`,
        facilityIds
      )

      facilities.forEach((f: any) => {
        facilityMap.set(f.id, { name: f.name, address: f.address || "" })
      })
    }

    // 검색 필터 적용 (시설명 기준)
    let filteredRows = rows as any[]
    if (search) {
      filteredRows = filteredRows.filter((r) => {
        const facility = facilityMap.get(r.facility_id)
        if (!facility) return false
        return (
          facility.name.toLowerCase().includes(search.toLowerCase()) ||
          facility.address.toLowerCase().includes(search.toLowerCase())
        )
      })
    }

    const mapped = filteredRows.map((row) => {
      const facility = facilityMap.get(row.facility_id)
      return {
        id: row.id,
        facilityId: row.facility_id,
        userId: row.user_id,
        userName: row.user_name,
        rating: row.rating,
        content: row.content,
        date: row.date,
        tags: row.tags ? (typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags) : [],
        facilityName: facility?.name || `시설 ID: ${row.facility_id}`,
        facilityAddress: facility?.address || "",
      }
    })

    return NextResponse.json(mapped, { status: 200 })
  } catch (error) {
    console.error("리뷰 조회 오류:", error)
    return NextResponse.json([], { status: 200 })
  }
}

// POST /api/reviews  (리뷰 작성)
export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { facilityId, userId, userName, rating, content, tags, facilityUsageId } = body

    if (!facilityId || !userId || !userName || !rating || !content) {
      return NextResponse.json({ error: "필수 값 누락" }, { status: 400 })
    }

    if (!facilityUsageId) {
      return NextResponse.json(
        { error: "이용 내역 정보가 필요합니다. 리뷰 작성하기 버튼을 통해 이용한 시설에 대해서만 리뷰를 작성할 수 있습니다." },
        { status: 400 }
      )
    }

    // 중복 리뷰 확인
    const existingReviews = await query(
      'SELECT id FROM facility_reviews WHERE facility_usage_id = ?',
      [Number(facilityUsageId)]
    )

    if (existingReviews.length > 0) {
      return NextResponse.json({ error: "이미 해당 이용 내역에 대한 리뷰가 작성되었습니다." }, { status: 400 })
    }

    // 이용 내역 확인
    const usageCheck = await query(
      `
      SELECT id, used_at, DATE_FORMAT(used_at, '%Y-%m-%d') AS used_date
      FROM facility_usage
      WHERE id = ? AND user_id = ? AND facility_id = ?
      `,
      [Number(facilityUsageId), Number(userId), Number(facilityId)]
    )

    if (usageCheck.length === 0) {
      return NextResponse.json({ error: "유효하지 않은 이용 내역입니다." }, { status: 400 })
    }

    const usage = usageCheck[0]
    const usedDate = usage.used_date

    // 동일 날짜 중복 확인
    const duplicateReviews = await query(
      `
      SELECT r.id FROM facility_reviews r
      INNER JOIN facility_usage u ON r.facility_usage_id = u.id
      WHERE r.user_id = ? AND r.facility_id = ? AND DATE_FORMAT(u.used_at, '%Y-%m-%d') = ?
      LIMIT 1
      `,
      [Number(userId), Number(facilityId), usedDate]
    )

    if (duplicateReviews.length > 0) {
      return NextResponse.json(
        { error: `이미 ${usedDate}에 해당 시설에 대한 리뷰를 작성하셨습니다.` },
        { status: 400 }
      )
    }

    const result: any = await query(
      `
      INSERT INTO facility_reviews
        (facility_id, user_id, user_name, rating, content, tags, facility_usage_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
      `,
      [
        Number(facilityId),
        Number(userId),
        String(userName),
        Number(rating),
        String(content),
        JSON.stringify(tags ?? []),
        Number(facilityUsageId),
      ]
    )

    return NextResponse.json({ id: result.insertId }, { status: 201 })
  } catch (error) {
    console.error("리뷰 작성 오류:", error)
    return NextResponse.json({ error: "리뷰 작성 실패" }, { status: 500 })
  }
}
