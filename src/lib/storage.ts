import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./db";

/**
 * 이미지는 data/uploads 아래에 파일로 둔다. 외부에 공개된 폴더가 아니라서,
 * 화면에 보여줄 때만 기한이 있는 서명 URL(/api/files/…)을 만들어 준다.
 */
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export function mimeOf(storagePath: string) {
  return MIME_BY_EXT[path.extname(storagePath).slice(1).toLowerCase()] ?? "application/octet-stream";
}

/** 상대 경로를 실제 파일 경로로. `..` 로 업로드 폴더 밖을 가리키면 null. */
function resolve(storagePath: string) {
  const full = path.resolve(UPLOAD_DIR, storagePath);
  return full.startsWith(UPLOAD_DIR + path.sep) ? full : null;
}

export async function saveImage(storagePath: string, bytes: Buffer) {
  const full = resolve(storagePath);
  if (!full) throw new Error("잘못된 저장 경로입니다.");
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, bytes);
}

export async function readImage(storagePath: string): Promise<Buffer | null> {
  const full = resolve(storagePath);
  if (!full) return null;
  try {
    return await fs.readFile(full);
  } catch {
    return null;
  }
}

/**
 * OpenAI 는 이 컴퓨터의 URL 을 읽을 수 없으므로, 모델에 넘기는 이미지는
 * 내용을 그대로 담은 data URL 로 만든다.
 */
export async function imageDataUrl(storagePath: string) {
  const bytes = await readImage(storagePath);
  return bytes ? `data:${mimeOf(storagePath)};base64,${bytes.toString("base64")}` : null;
}

function signature(storagePath: string, exp: number) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET 이 설정되지 않았습니다.");
  return createHmac("sha256", secret).update(`${storagePath}\n${exp}`).digest("base64url");
}

/**
 * 기한이 있는 이미지 URL. 기한은 정시 단위로 올려 잡아서, 같은 시간대에는 같은 URL 이
 * 나오고 브라우저 캐시가 먹는다.
 */
export function signImage(storagePath: string, expiresIn = 60 * 60) {
  const hour = 60 * 60;
  const exp = Math.ceil((Date.now() / 1000 + expiresIn) / hour) * hour;
  const encoded = storagePath.split("/").map(encodeURIComponent).join("/");
  return `/api/files/${encoded}?exp=${exp}&sig=${signature(storagePath, exp)}`;
}

export function verifyImage(storagePath: string, exp: string | null, sig: string | null) {
  if (!exp || !sig) return false;
  const expires = Number(exp);
  if (!Number.isInteger(expires) || expires < Date.now() / 1000) return false;

  const expected = Buffer.from(signature(storagePath, expires));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
