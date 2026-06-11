import { NextRequest, NextResponse } from 'next/server'
import { query } from '@/src/lib/db'

// GET: 사용자의 즐겨찾기 시설 목록 조회
export async function GET(request: NextRequest) {
  try {
    const userId = request.headers.get('x-user-id')
    if (!userId) {
      return NextResponse.json(
        { message: '인증이 필요합니다.' },
        { status: 401 }
      )
    }

    console.log('즐겨찾기 조회 요청 - user_id:', userId)
    
    // 테이블 존재 확인
    const tables = await query(
      "SHOW TABLES LIKE 'facility_favorites'"
    )
    if (!Array.isArray(tables) || tables.length === 0) {
      console.error('❌ facility_favorites 테이블이 존재하지 않습니다!')
      return NextResponse.json(
        { message: '즐겨찾기 테이블을 찾을 수 없습니다.' },
        { status: 500 }
      )
    }
    
    const favorites = await query(
      'SELECT facility_id FROM facility_favorites WHERE user_id = ? ORDER BY created_at DESC',
      [userId]
    )

    const facilityIds = (favorites as any[]).map((f) => Number(f.facility_id))
    console.log('✅ 즐겨찾기 조회 성공 - 개수:', facilityIds.length, 'IDs:', facilityIds)
    
    return NextResponse.json({ favorites: facilityIds })
  } catch (error: any) {
    console.error('즐겨찾기 조회 오류:', error)
    return NextResponse.json(
      { message: '즐겨찾기 조회 중 오류가 발생했습니다.', error: error.message },
      { status: 500 }
    )
  }
}

// POST: 즐겨찾기 추가
export async function POST(request: NextRequest) {
  try {
    const userId = request.headers.get('x-user-id')
    if (!userId) {
      return NextResponse.json(
        { message: '인증이 필요합니다.' },
        { status: 401 }
      )
    }

    const { facilityId } = await request.json()
    if (!facilityId) {
      return NextResponse.json(
        { message: '시설 ID가 필요합니다.' },
        { status: 400 }
      )
    }

    console.log('즐겨찾기 추가 요청 - user_id:', userId, 'facility_id:', facilityId)
    
    // 중복 체크
    const existing = await query(
      'SELECT id FROM facility_favorites WHERE user_id = ? AND facility_id = ?',
      [userId, facilityId]
    )

    if (Array.isArray(existing) && existing.length > 0) {
      console.log('즐겨찾기 중복 - 이미 존재함')
      return NextResponse.json(
        { message: '이미 즐겨찾기에 추가된 시설입니다.' },
        { status: 400 }
      )
    }

    const result = await query(
      'INSERT INTO facility_favorites (user_id, facility_id) VALUES (?, ?)',
      [userId, facilityId]
    )

    const insertId = (result as any).insertId
    console.log('✅ INSERT 성공 - insertId:', insertId)
    
    return NextResponse.json({ 
      message: '즐겨찾기에 추가되었습니다.',
      id: insertId,
      success: true
    })
  } catch (error: any) {
    console.error('즐겨찾기 추가 오류:', error)
    
    if (error.code === 'ER_DUP_ENTRY') {
      return NextResponse.json(
        { message: '이미 즐겨찾기에 추가된 시설입니다.', error: 'DUPLICATE_ENTRY' },
        { status: 400 }
      )
    }
    
    return NextResponse.json(
      { 
        message: '즐겨찾기 추가 중 오류가 발생했습니다.', 
        error: error.message || '알 수 없는 오류',
        code: error.code,
      },
      { status: 500 }
    )
  }
}

// DELETE: 즐겨찾기 제거
export async function DELETE(request: NextRequest) {
  try {
    const userId = request.headers.get('x-user-id')
    if (!userId) {
      return NextResponse.json(
        { message: '인증이 필요합니다.' },
        { status: 401 }
      )
    }

    const { searchParams } = new URL(request.url)
    const facilityId = searchParams.get('facilityId')
    if (!facilityId) {
      return NextResponse.json(
        { message: '시설 ID가 필요합니다.' },
        { status: 400 }
      )
    }

    console.log('즐겨찾기 제거 요청 - user_id:', userId, 'facility_id:', facilityId)
    
    const result = await query(
      'DELETE FROM facility_favorites WHERE user_id = ? AND facility_id = ?',
      [userId, facilityId]
    )

    const affectedRows = (result as any).affectedRows
    console.log('✅ DELETE 성공 - affectedRows:', affectedRows)

    if (affectedRows === 0) {
      return NextResponse.json(
        { message: '즐겨찾기에 없는 시설입니다.' },
        { status: 404 }
      )
    }

    return NextResponse.json({ message: '즐겨찾기에서 제거되었습니다.' })
  } catch (error: any) {
    console.error('즐겨찾기 제거 오류:', error)
    return NextResponse.json(
      { message: '즐겨찾기 제거 중 오류가 발생했습니다.', error: error.message },
      { status: 500 }
    )
  }
}
