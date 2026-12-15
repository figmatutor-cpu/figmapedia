import reportsJson from "../../public/reports.json";

/**
 * AI 리포트 — 격주 발행 뉴스레터 아카이브
 *
 * 본문은 `${AI_REPORT_URL}` + path(예: /reports/010.html)를 iframe으로 임베드한다.
 * 목록 메타데이터는 이 레포의 `public/reports.json`을 빌드에 포함해 읽는다.
 * 새 호 발행 = public/reports.json 항목 1개 추가 + 커밋 + 배포.
 */

/** reports.json 한 항목 */
export interface AiReportIssue {
  /** 호수 (1부터). 표시: "1호" */
  issue: number;
  title: string;
  /** 목록 카드에 노출되는 한 줄 요약 */
  summary: string;
  /** 발행일 YYYY-MM-DD (KST 기준). 이 날짜 전에는 목록에 노출되지 않는다 */
  publishedAt: string;
  /** 발행인 표기 (예: "뜨이(김대일)"). 없으면 표시하지 않는다 */
  publisher?: string;
  /** 리포트 앱 기준 절대 경로 (예: /community/report/001) */
  path: string;
  /** true면 발행일과 무관하게 숨김 (작성 중) */
  draft?: boolean;
}

/**
 * 리포트 본문 origin. 미설정 시 목록은 빈 배열 → 엠티 스테이트.
 *
 * 서버에서만 읽으므로 NEXT_PUBLIC_ 접두사를 붙이지 않는다.
 * (NEXT_PUBLIC_은 빌드 타임에 인라인돼 값 변경 시 재배포가 필요하다)
 */
const REPORT_ORIGIN = (process.env.AI_REPORT_URL ?? "")
  .trim()
  .replace(/\/$/, "");

export function getReportOrigin(): string {
  return REPORT_ORIGIN;
}

/** 리포트 앱의 상대 경로를 절대 URL로. origin 미설정이면 null */
export function toReportUrl(path: string): string | null {
  if (!REPORT_ORIGIN) return null;
  if (/^https?:\/\//.test(path)) return path;
  return `${REPORT_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;
}

/** 오늘 날짜를 KST 기준 YYYY-MM-DD로. publishedAt과 문자열 비교 가능 */
function todayInKST(): string {
  // en-CA 로케일은 YYYY-MM-DD 포맷을 반환한다
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
}

/**
 * NEW 라벨을 유지하는 기간(일). 격주 발행 주기에 맞춘다.
 *
 * 라벨 판정은 "최신 호" 조건과 함께 쓰인다(IssueList 참고):
 * - 최신 호 조건 → 다음 호가 올라오면 이전 호는 즉시 라벨을 잃는다
 * - 이 기간 조건 → 발행이 밀려 최신 호가 오래 남아도 라벨이 무한히 붙지 않는다
 */
export const NEW_LABEL_DAYS = 14;

/**
 * 발행일이 오늘(KST) 기준 NEW_LABEL_DAYS일 이내인지.
 *
 * 두 날짜를 모두 UTC 자정으로 파싱해 일수 차이를 낸다.
 * (로컬 타임존/DST에 따라 하루가 밀리는 것을 막는다)
 */
export function isWithinNewWindow(publishedAt: string): boolean {
  const published = Date.parse(`${publishedAt}T00:00:00Z`);
  if (Number.isNaN(published)) return false;

  const today = Date.parse(`${todayInKST()}T00:00:00Z`);
  const days = (today - published) / 86_400_000;
  return days >= 0 && days < NEW_LABEL_DAYS;
}

/** 호수 → 댓글 테이블에 저장하는 키 (예: 1 → "report-001") */
export function issueCommentKey(issue: number): string {
  return `report-${String(issue).padStart(3, "0")}`;
}

/** 알 수 없는 형태의 항목을 걸러내고 정규화 */
function normalize(raw: unknown): AiReportIssue | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;

  const issue = Number(r.issue);
  if (!Number.isInteger(issue) || issue < 1) return null;
  if (typeof r.title !== "string" || !r.title.trim()) return null;
  if (typeof r.path !== "string" || !r.path.trim()) return null;
  if (
    typeof r.publishedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(r.publishedAt)
  ) {
    return null;
  }

  return {
    issue,
    title: r.title.trim(),
    summary: typeof r.summary === "string" ? r.summary.trim() : "",
    publishedAt: r.publishedAt,
    publisher:
      typeof r.publisher === "string" && r.publisher.trim()
        ? r.publisher.trim()
        : undefined,
    path: r.path.trim(),
    draft: r.draft === true,
  };
}

/**
 * reports.json을 읽어 정규화된 전체 호를 최신순으로 반환.
 *
 * 목록은 이 레포의 `public/reports.json`을 빌드 시점에 번들에 포함해 읽는다.
 * 예전에는 `${AI_REPORT_URL}/reports.json`을 HTTP로 받았는데, AI_REPORT_URL이
 * 이 사이트 자신이라 운영 서버의 자기 호출이 ECONNRESET으로 끊기면
 * 빈 배열이 캐시되어 모든 상세 페이지가 404가 됐다.
 *
 * 형식이 잘못되면 빈 배열로 숨기지 않고 오류를 던진다.
 * origin 미설정이면 본문 iframe을 띄울 수 없으므로 빈 배열(엠티 스테이트).
 */
async function fetchIssues(): Promise<AiReportIssue[]> {
  if (!REPORT_ORIGIN) return [];

  const raw: unknown = reportsJson;
  const list = Array.isArray(raw)
    ? raw
    : (raw as { reports?: unknown } | null)?.reports;
  if (!Array.isArray(list)) {
    throw new Error("AI 리포트: reports.json 형식이 배열이 아님");
  }

  return list
    .map(normalize)
    .filter((v): v is AiReportIssue => v !== null)
    .sort((a, b) => b.issue - a.issue);
}

/** 발행일이 지난(=공개된) 호만 최신순으로 */
export async function getPublishedIssues(): Promise<AiReportIssue[]> {
  const all = await fetchIssues();
  const today = todayInKST();
  return all.filter((r) => !r.draft && r.publishedAt <= today);
}

/**
 * 아직 발행일이 오지 않은 호 중 가장 빠른 것.
 * 엠티 스테이트에서 "N호 · YYYY년 M월 D일 발행 예정"을 안내하는 데 쓴다.
 */
export async function getNextScheduledIssue(): Promise<AiReportIssue | null> {
  const all = await fetchIssues();
  const today = todayInKST();
  const upcoming = all
    .filter((r) => !r.draft && r.publishedAt > today)
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  return upcoming[0] ?? null;
}

/** 공개된 호 하나. 미발행/없는 호는 null */
export async function getPublishedIssue(
  issue: number,
): Promise<AiReportIssue | null> {
  const list = await getPublishedIssues();
  return list.find((r) => r.issue === issue) ?? null;
}

/** "1호" */
export function formatIssueLabel(issue: number): string {
  return `${issue}호`;
}

/** 목록용 짧은 날짜 — "2026.08.11" */
export function formatIssueDateShort(publishedAt: string): string {
  return publishedAt.replace(/-/g, ".");
}

/** 상세용 풀 날짜 — "2026년 8월 11일" (0 패딩 없음) */
export function formatIssueDateLong(publishedAt: string): string {
  const [y, m, d] = publishedAt.split("-").map(Number);
  return `${y}년 ${m}월 ${d}일`;
}
