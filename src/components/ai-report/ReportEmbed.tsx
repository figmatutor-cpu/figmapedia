"use client";

import { useEffect, useState } from "react";

interface ReportEmbedProps {
  /** 리포트 본문 URL (리포트 앱, ?embed=1 포함) */
  src: string;
  /** postMessage 검증용 origin */
  origin: string;
  title: string;
}

/** 리포트 앱이 보내는 높이 메시지 타입 */
const HEIGHT_MESSAGE_TYPE = "huddling-report:height";
/** 리포트 앱이 보내는 확대 팝업(이미지/영상) 요청 메시지 타입 */
const LIGHTBOX_MESSAGE_TYPE = "huddling-report:lightbox";

/** 팝업에 실리는 본문 글의 최대 길이. 비정상적으로 큰 메시지 방어 */
const LIGHTBOX_BODY_MAX = 5000;

/**
 * 확대 팝업 상태.
 * - image: 이미지만 크게 (기존 실험 카드)
 * - video: 영상을 크게 + 선택적으로 제목/제작자/본문 (9호~ 모션 실험 카드)
 * - image + 제목/본문: 이미지 + 글 + 선택적 외부 링크 버튼 (10호~ 서비스 소개 카드)
 */
interface LightboxState {
  kind: "image" | "video";
  src: string;
  alt: string;
  poster?: string;
  title?: string;
  author?: string;
  body?: string;
  /** 하단 버튼 링크 (https만 허용) */
  link?: string;
  linkLabel?: string;
}

function readString(value: unknown, max = 500): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

/** 외부 링크는 https URL만 통과시킨다 (javascript: 등 차단) */
function readHttpsUrl(value: unknown): string | undefined {
  const raw = readString(value, 2000);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 팝업 본문 글: 빈 줄 기준으로 문단을 나눈다.
 * keepWords: 한글을 어절 단위로 줄바꿈 (10호~ 서비스 소개 팝업)
 */
function LightboxBody({
  body,
  keepWords = false,
}: {
  body?: string;
  keepWords?: boolean;
}) {
  return (
    <>
      {body
        ?.split(/\n{2,}/)
        .filter((paragraph) => paragraph.trim())
        .map((paragraph, index) => (
          <p
            key={index}
            className={`mt-4 text-sm leading-relaxed whitespace-pre-line text-gray-300 ${
              keepWords ? "break-keep" : ""
            }`}
          >
            {paragraph.trim()}
          </p>
        ))}
    </>
  );
}

/**
 * 리포트 본문 iframe.
 *
 * 리포트 앱은 Tailwind v4 전체 빌드 + Figma Make 리셋 CSS(약 105KB)를
 * document.head에 런타임 주입하고 MutationObserver로 전역 DOM을 조작한다.
 * 같은 문서에 넣으면 이 사이트의 스타일이 깨지므로 iframe으로 격리한다.
 *
 * 리포트 앱이 높이를 postMessage로 보내주면 iframe을 그 높이로 늘려
 * 내부 스크롤 없이 페이지 스크롤만으로 읽히게 한다.
 * 메시지가 오지 않으면 뷰포트 높이로 두고 내부 스크롤에 맡긴다(graceful degradation).
 */
export function ReportEmbed({ src, origin, title }: ReportEmbedProps) {
  const [height, setHeight] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== origin) return;

      const data = event.data;
      if (!data || typeof data !== "object") return;

      if (data.type === HEIGHT_MESSAGE_TYPE) {
        const next = Number(data.height);
        if (!Number.isFinite(next) || next <= 0) return;

        // 비정상적으로 큰 값 방어
        setHeight(Math.min(Math.ceil(next), 200_000));
        return;
      }

      if (data.type === LIGHTBOX_MESSAGE_TYPE) {
        // 리포트 본문 iframe은 콘텐츠 전체 높이만큼 늘어나 있어(위 높이
        // 핸드셰이크 참고) 그 안에서는 position:fixed로 브라우저 화면
        // 기준 오버레이를 만들 수 없다. 그래서 팝업은 부모(이 컴포넌트)
        // 가 실제 뷰포트 기준으로 렌더링한다.
        const nextSrc = readString(data.src, 2000);
        if (!nextSrc) return;
        setLightbox({
          kind: data.kind === "video" ? "video" : "image",
          src: nextSrc,
          alt: readString(data.alt),
          poster: readString(data.poster, 2000) || undefined,
          title: readString(data.title) || undefined,
          author: readString(data.author) || undefined,
          body: readString(data.body, LIGHTBOX_BODY_MAX) || undefined,
          link: readHttpsUrl(data.link),
          linkLabel: readString(data.linkLabel, 100) || undefined,
        });
      }
    }

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [origin]);

  useEffect(() => {
    if (!lightbox) return;

    function handleKeydown(event: KeyboardEvent) {
      if (event.key === "Escape") setLightbox(null);
    }

    // 카드를 누른 직후에는 포커스가 iframe 안에 있어 부모 문서가 키 입력을
    // 받지 못한다. 포커스를 부모로 되돌려야 Esc로 닫힌다.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    document.addEventListener("keydown", handleKeydown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeydown);
      document.body.style.overflow = previousOverflow;
    };
  }, [lightbox]);

  return (
    <>
      <iframe
        src={src}
        title={title}
        loading="lazy"
        // 리포트 본문은 우리가 관리하는 앱이지만 최소 권한만 허용
        sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        // 리포트 본문이 다크라 테두리 없이 페이지 배경과 이어 붙인다.
        // bg는 로드 전 흰 화면이 번쩍이지 않도록 사이트 배경색으로 둔다.
        className={`w-full rounded-xl bg-bg-base ${
          height === null ? "h-[calc(100vh-8rem)]" : ""
        }`}
        style={height === null ? undefined : { height }}
      />
      {lightbox && (
        <div
          // z-[60]: Navbar·FloatingButton(z-50)보다 위에 떠야 본문이 가려지지 않는다
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
          onClick={() => setLightbox(null)}
        >
          {lightbox.kind === "video" ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={lightbox.title ?? lightbox.alt}
              onClick={(event) => event.stopPropagation()}
              className="max-h-full w-full max-w-4xl overflow-y-auto rounded-xl border border-white/10 bg-modal-bg shadow-2xl"
            >
              <video
                src={lightbox.src}
                poster={lightbox.poster}
                aria-label={lightbox.alt}
                controls
                autoPlay
                loop
                muted
                playsInline
                className="block aspect-video w-full bg-black"
              />
              {(lightbox.title || lightbox.body) && (
                <div className="p-6">
                  {lightbox.author && (
                    <span className="text-xxs px-2 py-0.5 rounded-full bg-brand-blue/20 text-blue-300 font-medium">
                      {lightbox.author}
                    </span>
                  )}
                  {lightbox.title && (
                    <h2 className="mt-2 text-lg font-bold text-white">
                      {lightbox.title}
                    </h2>
                  )}
                  <LightboxBody body={lightbox.body} />
                </div>
              )}
            </div>
          ) : lightbox.title || lightbox.body ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={lightbox.title ?? lightbox.alt}
              onClick={(event) => event.stopPropagation()}
              className="max-h-full w-full max-w-2xl overflow-y-auto rounded-xl border border-white/10 bg-modal-bg shadow-2xl"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- 원격 서명 URL·GIF, next/image 최적화 대상 아님 */}
              <img
                src={lightbox.src}
                alt={lightbox.alt}
                // 세로로 긴 GIF도 팝업 높이를 다 차지하지 않도록 제한
                className="block max-h-[55vh] w-full bg-black object-contain"
              />
              <div className="p-6">
                {lightbox.author && (
                  <span className="text-xxs px-2 py-0.5 rounded-full bg-brand-blue/20 text-blue-300 font-medium">
                    {lightbox.author}
                  </span>
                )}
                {lightbox.title && (
                  <h2 className="mt-2 text-lg font-bold text-white">
                    {lightbox.title}
                  </h2>
                )}
                <LightboxBody body={lightbox.body} keepWords />
                {lightbox.link && (
                  <a
                    href={lightbox.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-6 flex w-full items-center justify-center rounded-lg bg-brand-blue px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-brand-blue/80"
                  >
                    {lightbox.linkLabel ?? "서비스 바로가기"} →
                  </a>
                )}
              </div>
            </div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- 원격 서명 URL, next/image 최적화 대상 아님
            <img
              src={lightbox.src}
              alt={lightbox.alt}
              onClick={(event) => event.stopPropagation()}
              className="max-h-full max-w-full rounded-xl shadow-2xl"
            />
          )}
          <button
            type="button"
            onClick={() => setLightbox(null)}
            aria-label="닫기"
            className="absolute top-4 right-5 flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/10 text-lg text-white hover:bg-white/20"
          >
            &times;
          </button>
        </div>
      )}
    </>
  );
}
