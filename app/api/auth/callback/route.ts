import { NextRequest, NextResponse } from "next/server";

function openRadar(request: NextRequest) {
  return NextResponse.redirect(new URL("/", request.url), 303);
}

export const GET = openRadar;
export const POST = openRadar;
