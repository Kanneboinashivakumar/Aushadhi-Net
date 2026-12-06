import { NextResponse, type NextRequest } from "next/server";

// Fast redirect when no session cookie exists. The API still validates the token on every request.
export function middleware(req: NextRequest) {
  if (!req.cookies.has("aushadhi_session")) {
    const url = new URL("/login", req.url);
    url.searchParams.set("next", req.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/app/:path*"] };
