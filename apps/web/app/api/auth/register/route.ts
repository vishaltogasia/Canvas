import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession, isSameOrigin, sessionCookie } from "../../../../lib/auth";
import { prisma } from "../../../../lib/prisma";

const credentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
});

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: { code: "FORBIDDEN", message: "Request origin is not allowed." } }, { status: 403 });
  const parsed = credentialsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "Use a valid email and a password of at least 12 characters." } }, { status: 400 });

  const email = parsed.data.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return NextResponse.json({ error: { code: "CONFLICT", message: "An account with that email already exists." } }, { status: 409 });
  const user = await prisma.user.create({ data: { email, passwordHash: await bcrypt.hash(parsed.data.password, 12) } });
  const response = NextResponse.json({ data: { email: user.email } }, { status: 201 });
  response.cookies.set(sessionCookie, await createSession(user.id), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 7, path: "/" });
  return response;
}