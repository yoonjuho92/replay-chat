import { NextResponse } from "next/server";
import { toFile } from "openai";
import type { ResponseInputItem } from "openai/resources/responses/responses";
import { all, newId, now, one, placeholders, run as execute } from "@/lib/db";
import { imageDataUrl, readImage, saveImage, signImage } from "@/lib/storage";
import { getSession } from "@/lib/session";
import { openai, CHAT_MODEL, IMAGE_MODEL, DRAW_TOOL, SYSTEM_PROMPT } from "@/lib/openai";
import { sniffImage, isDrawable } from "@/lib/image";
import { latestStoryFor } from "@/lib/latest-story";
import { STORY_OPEN, STORY_CLOSE } from "@/lib/story";

// 자서전 한 편이 2000-3000자라 생성이 길고, 그림도 세 장을 그린다.
export const maxDuration = 300;

type Scene = { title: string; prompt: string };
type Photo = { bytes: Buffer; mime: string; ext: string };

function titleFrom(text: string) {
  const line = text.trim().split("\n")[0];
  if (!line) return "새 대화";
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

/** 그림 모델에 넘길 최종 지시문. 얼굴을 살리고 글씨는 넣지 않는다. */
function drawPrompt(scene: Scene, style: string) {
  return [
    `${style} 그림체로 그려라.`,
    `함께 주는 사진 속 인물이 이 그림의 주인공이다. 그 사람의 얼굴과 인상을 그대로 살려서, 같은 사람으로 알아볼 수 있게 그려라.`,
    `장면: ${scene.prompt}`,
    `그림 안에 글씨, 문자, 숫자, 간판, 서명, 워터마크를 절대 넣지 마라.`,
  ].join("\n");
}

/**
 * 얼굴 참조로 쓸 사진을 내려받는다. DB 에 적힌 mime_type 은 브라우저가 알려준 값이라
 * 실제 내용과 다를 수 있어서, 바이트를 직접 보고 형식을 다시 정한다. 확장자와 내용이
 * 어긋나거나 그림 모델이 못 읽는 형식이면 OpenAI 가 "Invalid image file or mode" 로 거절한다.
 */
async function loadPhotos(attachments: { storage_path: string }[]) {
  const photos: Photo[] = [];

  for (const attachment of attachments) {
    const bytes = await readImage(attachment.storage_path);
    if (!bytes) continue;

    const kind = sniffImage(bytes);

    if (!kind || !isDrawable(kind.mime)) {
      console.error(`그림 참조로 못 쓰는 사진: ${attachment.storage_path} (${kind?.mime ?? "unknown"})`);
      continue;
    }

    photos.push({ bytes, mime: kind.mime, ext: kind.ext });
  }

  return photos;
}

/** 장면 하나를 그려서 스토리지에 올리고 경로를 돌려준다. */
async function drawScene(scene: Scene, style: string, photos: Photo[], userId: string) {
  // 파일 핸들은 요청마다 새로 만들어야 한다. 하나를 돌려 쓰면 두 번째 요청에서 비어 버린다.
  const images = await Promise.all(
    photos.map((photo, i) => toFile(photo.bytes, `photo-${i}.${photo.ext}`, { type: photo.mime })),
  );

  const drawing = await openai.images.edit({
    model: IMAGE_MODEL,
    image: images,
    prompt: drawPrompt(scene, style),
    size: "1024x1024",
    quality: "medium",
  });

  const b64 = drawing.data?.[0]?.b64_json;
  if (!b64) throw new Error("그림 모델이 이미지를 돌려주지 않았습니다.");

  const path = `${userId}/gen-${crypto.randomUUID()}.png`;
  await saveImage(path, Buffer.from(b64, "base64"));
  return path;
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 });

  const body = await req.json();
  const text: string = typeof body.text === "string" ? body.text.trim() : "";
  const attachmentIds: string[] = Array.isArray(body.attachmentIds) ? body.attachmentIds : [];
  let conversationId: string | null = body.conversationId ?? null;

  if (!text && attachmentIds.length === 0) {
    return NextResponse.json({ error: "보낼 내용이 없습니다." }, { status: 400 });
  }

  // 새 대화라면, 지난 이야기 중 가장 최근 것을 첫 메시지로 앉힌다. 그 이야기의 결을
  // 이어받아 대화가 시작되도록. 클라이언트도 이 메시지를 받아 화면 맨 위에 띄운다.
  let storyMessage: { id: string; content: string } | null = null;

  if (conversationId) {
    const owned = one(
      "select id from conversations where id = ? and user_id = ?",
      conversationId,
      session.userId,
    );
    if (!owned) {
      return NextResponse.json({ error: "대화를 찾을 수 없습니다." }, { status: 404 });
    }
  } else {
    conversationId = newId();
    const createdAt = now();
    execute(
      "insert into conversations (id, user_id, title, created_at, updated_at) values (?, ?, ?, ?, ?)",
      conversationId,
      session.userId,
      titleFrom(text),
      createdAt,
      createdAt,
    );

    const story = await latestStoryFor(session.userId);
    if (story) {
      // 사용자 메시지보다 먼저 넣어야(더 이른 created_at·rowid) 맨 앞에 온다.
      const content = `${STORY_OPEN}${story}${STORY_CLOSE}`;
      storyMessage = { id: newId(), content };
      execute(
        "insert into messages (id, conversation_id, role, content, created_at) values (?, ?, 'assistant', ?, ?)",
        storyMessage.id,
        conversationId,
        content,
        now(),
      );
    }
  }

  const userMessage = { id: newId() };
  execute(
    "insert into messages (id, conversation_id, role, content, created_at) values (?, ?, 'user', ?, ?)",
    userMessage.id,
    conversationId,
    text,
    now(),
  );

  // 방금 올린(아직 메시지에 안 붙은) 첨부만 이 메시지에 연결한다.
  if (attachmentIds.length > 0) {
    const ids = attachmentIds.filter((id): id is string => typeof id === "string");
    execute(
      `update attachments set message_id = ?, conversation_id = ?
        where id in (${placeholders(ids)}) and user_id = ? and message_id is null`,
      userMessage.id,
      conversationId,
      ...ids,
      session.userId,
    );
  }

  const messages = all<{ id: string; role: string; content: string }>(
    "select id, role, content from messages where conversation_id = ? order by created_at, rowid",
    conversationId,
  );
  const messageIds = messages.map((m) => m.id);
  const attachmentRows = all<{ message_id: string; storage_path: string; mime_type: string }>(
    `select message_id, storage_path, mime_type from attachments
      where message_id in (${placeholders(messageIds)}) order by created_at, rowid`,
    ...messageIds,
  );
  const history = messages.map((m) => ({
    ...m,
    attachments: attachmentRows.filter((a) => a.message_id === m.id),
  }));

  // OpenAI 는 이 컴퓨터에 있는 이미지 URL 을 읽을 수 없다. 내용을 data URL 로 담아 넘긴다.
  const asImages = async (attachments: { storage_path: string }[]) => {
    const parts: ResponseInputItem.Message["content"] = [];
    for (const attachment of attachments) {
      const url = await imageDataUrl(attachment.storage_path);
      if (url) parts.push({ type: "input_image", image_url: url, detail: "auto" });
    }
    return parts;
  };

  const input: ResponseInputItem[] = [];
  // 사용자가 올린 사진. 그림을 그릴 때 얼굴 참조로 쓴다.
  const uploaded: { storage_path: string; mime_type: string }[] = [];

  for (const message of history) {
    const attachments = message.attachments;

    if (message.role === "assistant") {
      input.push({ role: "assistant", content: message.content });

      // 전에 그린 그림을 다시 보여줘야 "그거 색만 바꿔줘" 같은 이어지는 요청을 받을 수 있다.
      if (attachments.length > 0) {
        input.push({
          role: "user",
          content: [
            { type: "input_text", text: "(바로 위 답변에서 네가 그린 그림이다.)" },
            ...(await asImages(attachments)),
          ],
        });
      }
      continue;
    }

    uploaded.push(...attachments);

    const content: ResponseInputItem.Message["content"] = [];
    if (message.content) content.push({ type: "input_text", text: message.content });
    content.push(...(await asImages(attachments)));

    if (content.length > 0) input.push({ role: "user", content });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // 사용자가 창을 닫으면 enqueue 가 터진다. 그때도 이야기는 DB 에 남겨야 하므로
      // 스트림 쓰기는 실패해도 삼키고, 뒷일은 그대로 끝까지 해낸다.
      let open = true;
      const write = (chunk: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          open = false;
        }
      };

      const send = (event: string, data: unknown) => {
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      // 그림 한 장에 1-2분이 걸린다. 그동안 스트림이 조용하면 휴대폰 브라우저나
      // 중간의 프록시가 연결을 끊어 버린다(사파리에서 "Load failed"). 주기적으로
      // 주석 한 줄을 흘려보내 연결을 살려 둔다. 클라이언트는 이 프레임을 무시한다.
      const heartbeat = setInterval(() => write(": keep-alive\n\n"), 10_000);

      send("start", { conversationId, userMessageId: userMessage.id, storyMessage });

      let answer = "";
      const drawn: { path: string; caption: string }[] = [];

      /** 한 번의 모델 호출을 스트리밍하면서, draw_scenes 를 부르면 그 호출을 돌려준다. */
      const run = async (items: ResponseInputItem[]) => {
        let call: { id: string; item: ResponseInputItem; scenes: Scene[]; style: string } | null =
          null;

        const events = await openai.responses.create({
          model: CHAT_MODEL,
          instructions: SYSTEM_PROMPT,
          input: items,
          tools: [DRAW_TOOL],
          stream: true,
        });

        for await (const event of events) {
          if (event.type === "response.output_text.delta") {
            answer += event.delta;
            send("delta", { text: event.delta });
          } else if (event.type === "response.output_text.done") {
            // 델타 없이 완성 텍스트만 오는 경우가 있어 비어 있을 때만 채운다.
            if (!answer) {
              answer = event.text;
              send("delta", { text: event.text });
            }
          } else if (
            event.type === "response.output_item.done" &&
            event.item.type === "function_call" &&
            event.item.name === DRAW_TOOL.name
          ) {
            const args = JSON.parse(event.item.arguments);
            call = {
              id: event.item.call_id,
              item: event.item,
              scenes: args.scenes as Scene[],
              style: String(args.style ?? ""),
            };
          } else if (event.type === "response.failed" || event.type === "error") {
            throw new Error("모델 응답이 실패했습니다.");
          }
        }

        return call;
      };

      try {
        const call = await run(input);

        if (call) {
          // 가장 최근에 올린 사진을 얼굴 참조로 쓴다. 그림 모델이 못 읽는 형식은 여기서 걸러낸다.
          const photos = await loadPhotos(uploaded.slice(-2));

          // 사진 없이 그리면 얼굴을 살릴 수 없다. 모델에게 사실대로 알리고 사진을 청하게 한다.
          if (photos.length === 0) {
            input.push(call.item, {
              type: "function_call_output",
              call_id: call.id,
              output:
                uploaded.length === 0
                  ? "사용자가 올린 사진이 없어 그리지 못했다. 사진을 먼저 올려달라고 청해라."
                  : "올라온 사진을 그림 모델이 읽지 못했다. png 나 jpg 사진으로 다시 올려달라고 청해라.",
            });
            await run(input);
          } else {
            send("drawing", { scenes: call.scenes.map((s) => s.title) });

            const failed: string[] = [];

            // 세 장면을 한꺼번에 그린다. 순서대로 그리면 세 배로 오래 걸린다.
            // 한 장이 엎어져도 나머지는 살리고, 다 그려질 때까지 기다리지 않고 되는 대로 내보낸다.
            await Promise.all(
              call.scenes.map(async (scene) => {
                try {
                  const path = await drawScene(scene, call.style, photos, session.userId);
                  drawn.push({ path, caption: scene.title });
                  send("image", { url: signImage(path), caption: scene.title });
                } catch (err) {
                  console.error(`그림 실패: ${scene.title}`, err);
                  failed.push(scene.title);
                }
              }),
            );

            // 그림을 다 그렸다고 알려주고 마무리 말을 하게 한다.
            input.push(call.item, {
              type: "function_call_output",
              call_id: call.id,
              output: JSON.stringify({
                drawn: drawn.map((d) => d.caption),
                failed,
                note:
                  drawn.length > 0
                    ? "그린 그림은 이미 사용자 화면에 떴다. 다시 설명하지 말고, 마음에 드는지 짧게 묻기만 해라. failed 에 담긴 장면은 그리다 실패했으니, 있으면 그 장면만 다시 그려볼지 짧게 물어라."
                    : "그림이 한 장도 그려지지 않았다. 사용자에게 짧게 사과하고 다시 해볼지 물어라.",
              }),
            });
            await run(input);
          }
        }
      } catch (err) {
        console.error("응답 생성 실패", err);
        clearInterval(heartbeat);
        const message = err instanceof Error ? err.message : "응답 생성에 실패했습니다.";
        send("error", { message });
        if (open) controller.close();
        return;
      }

      clearInterval(heartbeat);

      // 스트림이 끊겨 클라이언트가 못 받았더라도 답변은 DB 에 남는다.
      const saved = { id: newId() };
      try {
        execute(
          "insert into messages (id, conversation_id, role, content, created_at) values (?, ?, 'assistant', ?, ?)",
          saved.id,
          conversationId,
          answer,
          now(),
        );

        // 그린 그림도 그 답변에 매달아 둬야 다음에 대화를 열었을 때 같이 뜬다.
        for (const d of drawn) {
          execute(
            `insert into attachments
               (id, message_id, conversation_id, user_id, storage_path, mime_type, caption, created_at)
             values (?, ?, ?, ?, ?, 'image/png', ?, ?)`,
            newId(),
            saved.id,
            conversationId,
            session.userId,
            d.path,
            d.caption,
            now(),
          );
        }

        execute("update conversations set updated_at = ? where id = ?", now(), conversationId);
      } catch (err) {
        console.error("답변 저장 실패", err);
      }

      send("done", { messageId: saved.id });
      if (open) controller.close();
    },

    cancel() {
      // 사용자가 창을 닫았다. 그림은 계속 그려 DB 에 남긴다.
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // 프록시가 스트림을 모아 뒀다 한꺼번에 보내면 하트비트가 소용없다.
      "X-Accel-Buffering": "no",
    },
  });
}
