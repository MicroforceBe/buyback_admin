import { NextResponse, type NextRequest } from 'next/server';

// Klantadres (bv. mybuyback.microforce.be): alleen de klantpagina's zijn daar bereikbaar.
// De admin blijft enkel via het eigen (Vercel-)adres bereikbaar.
const CUSTOMER_HOSTS = (process.env.CUSTOMER_PUBLIC_HOSTS || 'mybuyback.microforce.be,mybuyback-test.microforce.be')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

const ALLOWED = [
  /^\/bewijs\/[A-Za-z0-9_-]{43}\/?$/,
  /^\/api\/admin\/sendcloud\/label\/?$/,
  /^\/favicon\.ico$/,
  /^\/robots\.txt$/,
];

export function middleware(req: NextRequest) {
  const host = (req.headers.get('host') || '').split(':')[0].toLowerCase();
  if (!CUSTOMER_HOSTS.includes(host)) return NextResponse.next();
  const path = req.nextUrl.pathname;
  if (path === '/robots.txt') {
    return new NextResponse('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });
  }
  if (ALLOWED.some((re) => re.test(path))) {
    const res = NextResponse.next();
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return res;
  }
  return NextResponse.redirect('https://microforce.be/pages/buyback', 307);
}

export const config = {
  // Next-bestanden (_next/static, _next/image) moeten blijven laden voor de bewijspagina.
  matcher: ['/((?!_next/static|_next/image).*)'],
};
