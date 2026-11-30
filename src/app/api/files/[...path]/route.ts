import { NextResponse } from "next/server";
import { mimeOf, readImage, verifyImage } from "@/lib/storage";

type Params = { params: Promise<{ path: string[] }> };

/** signImage 가 만든 서명 URL 로만 이미지를 내준다. */
export async function GET(req: Request, { params }: Params) {
  const storagePath = (await params).path.join("/");
  const { searchParams } = new URL(req.url);

  if (!verifyImage(storagePath, searchParams.get("exp"), searchParams.get("sig"))) {
    return NextResponse.json({ error: "유효하지 않은 링크입니다." }, { status: 403 });
  }

  const bytes = await readImage(storagePath);
  if (!bytes) return NextResponse.json({ error: "이미지를 찾을 수 없습니다." }, { status: 404 });

  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mimeOf(storagePath),
      "Cache-Control": "private, max-age=3600",
    },
  });
}
