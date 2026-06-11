import { NextResponse } from "next/server"
import { query } from "@/src/lib/db"

// 단일 리뷰 조회
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> | { id: string } },
) {
  try {
    const resolvedParams = params instanceof Promise ? await params : params
    const reviewId = Number(resolvedParams.id)

    if (!reviewId || isNaN(reviewId)) {
      return NextResponse.json({ error: "유효하지 않은 리뷰 ID" }, { status: 400 })
    }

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
      WHERE r.id = ?
      `,
      [reviewId],
    )

    if (rows.length === 0) {
      return NextResponse.json({ error: "리뷰를 찾을 수 없습니다." }, { status: 404 })
    }

    const row: any = rows[0]

    return NextResponse.json(
      {
        id: row.id,
        facilityId: row.facility_id,
        userId: row.user_id,
        userName: row.user_name,
        rating: row.rating,
        content: row.content,
        date: row.date,
        tags: row.tags ? (typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags) : [],
      },
      { status: 200 },
    )
  } catch (error: any) {
    console.error("단일 리뷰 조회 오류:", error)
    return NextResponse.json({ error: "리뷰 조회 실패" }, { status: 500 })
  }
}

// 리뷰 수정
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> | { id: string } },
) {
  try {
    const resolvedParams = params instanceof Promise ? await params : params
    const reviewId = Number(resolvedParams.id)

    if (!reviewId || isNaN(reviewId)) {
      return NextResponse.json({ error: "유효하지 않은 리뷰 ID" }, { status: 400 })
    }

    const body = await request.json()
    const { rating, content, tags } = body

    if (!rating || !content) {
      return NextResponse.json({ error: "필수 값 누락" }, { status: 400 })
    }

    const result: any = await query(
      `
      UPDATE facility_reviews
      SET rating = ?, content = ?, tags = ?, updated_at = NOW()
      WHERE id = ?
      `,
      [Number(rating), String(content), JSON.stringify(tags ?? []), reviewId],
    )

    if (result.affectedRows === 0) {
      return NextResponse.json({ error: "리뷰를 찾을 수 없습니다." }, { status: 404 })
    }

    return NextResponse.json({ ok: true }, { status: 200 })
  } catch (error: any) {
    console.error("리뷰 수정 오류:", error)
    return NextResponse.json({ error: "리뷰 수정 실패" }, { status: 500 })
  }
}

// 리뷰 삭제
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> | { id: string } },
) {
  try {
    const resolvedParams = params instanceof Promise ? await params : params
    const reviewId = Number(resolvedParams.id)

    if (!reviewId || isNaN(reviewId)) {
      return NextResponse.json({ error: "유효하지 않은 리뷰 ID" }, { status: 400 })
    }

    const result: any = await query(
      `DELETE FROM facility_reviews WHERE id = ?`,
      [reviewId],
    )

    if (result.affectedRows === 0) {
      return NextResponse.json({ error: "리뷰를 찾을 수 없습니다." }, { status: 404 })
    }

    return NextResponse.json({ ok: true }, { status: 200 })
  } catch (error: any) {
    console.error("리뷰 삭제 오류:", error)
    return NextResponse.json({ error: "리뷰 삭제 실패" }, { status: 500 })
  }
}
