import { NextResponse } from 'next/server';
import { ADMIN_COOKIE_NAME } from '@/lib/blog-admin/auth';

export async function POST() {
  try {
    const response = NextResponse.json(
      { success: true, message: 'Logged out successfully.' },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    response.cookies.set(ADMIN_COOKIE_NAME, '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
      maxAge: 0,
    });
    return response;
  } catch (error) {
    console.error('Blog admin logout error:', error);
    return NextResponse.json({ success: false, error: 'Failed to logout' }, { status: 500 });
  }
}

