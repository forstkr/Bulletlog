export type LogScope = 'future' | 'monthly' | 'daily';
export type BulletType = 'task' | 'event' | 'note';
export type TaskStatus = 'open' | 'done' | 'migrated' | 'scheduled' | 'cancelled';

export type RecurrenceFrequency = 'daily' | 'weekdays' | 'weekly' | 'monthly';

export interface RecurrenceRuleConfig {
  frequency: RecurrenceFrequency;
  /** 1 = 매주, 2 = 격주 (weekly 전용) */
  interval?: 1 | 2;
  /** 0(일) .. 6(토) — weekly 전용 */
  weekdays?: number[];
  /** 1..31 — monthly 전용 (isLastDayOfMonth가 false일 때) */
  monthDay?: number;
  /** true이면 매월 말일 반복 (monthly 전용) */
  isLastDayOfMonth?: boolean;
  /** 시작 기준일 'YYYY-MM-DD' (격주 주차 기준점 겸용) */
  startDateKey: string;
  /** 선택 종료일 'YYYY-MM-DD' (포함, null이면 계속 반복) */
  endDateKey?: string | null;
  /** false이면 일시정지 상태 */
  active: boolean;
  /** 데일리 로그에서 개별 삭제/건너뛴 날짜 목록 ('YYYY-MM-DD') */
  excludedDateKeys?: string[];
}

export interface JournalEntry {
  id: string;                      // UUID (또는 반복 인스턴스 결정적 ID)
  scope: LogScope;                 // 'future' | 'monthly' | 'daily'
  dateKey: string;                 // future & monthly: 'YYYY-MM', daily: 'YYYY-MM-DD'
  type: BulletType;                // task(•), event(○), note(-)
  status: TaskStatus;              // task만 상태 변화 활용 (event/note는 기본 'open')
  content: string;                 // 본문 텍스트
  priority?: boolean;              // 선택: 오리지널 시그니파이어 * (중요 표시)
  indent?: 0 | 1;                  // 선택: 1단계 들여쓰기 (0: 기본, 1: 하위 항목)
  eventTime?: string | null;       // 선택: 'HH:mm' 형식 (예: '14:00' 입력 시 파싱, 없으면 종일 일정)
  order: number;                   // 같은 dateKey 내 정렬 순서
  migratedToId?: string | null;    // 마이그레이션 시 생성된 새 항목 ID
  sourceMonthlyId?: string | null; // 먼슬리 로그에서 데일리로 연동된 원본 먼슬리 항목 ID
  googleEventId?: string | null;   // 구글 캘린더 동기화용 Event ID (event 타입 전용)
  googleUpdatedAt?: string | null; // 충돌 방지용 ISO 타임스탬프
  isRecurrenceRule?: boolean;      // 내부 반복 규칙 템플릿 문서 여부 (일반 목록에서 제외)
  recurrenceRule?: RecurrenceRuleConfig | null; // 반복 규칙 템플릿 설정
  recurrenceRuleId?: string | null;             // 반복 규칙에서 생성된 할 일의 부모 규칙 ID
  recurrenceFrequency?: RecurrenceFrequency | null; // 생성 시점 주기 스냅샷 (규칙 삭제 후에도 유지)
  createdAt: number;               // Unix ms
  updatedAt: number;               // Unix ms
}

export interface RecurrenceRuleEntry extends JournalEntry {
  isRecurrenceRule: true;
  recurrenceRule: RecurrenceRuleConfig;
}

export type JournalEntryPatch = Partial<Omit<JournalEntry, 'id' | 'createdAt'>>;

export type ActiveView = 'index' | 'future' | 'monthly' | 'daily' | 'search';

export type SearchFilter = 'all' | 'task' | 'open_task' | 'event' | 'note';

export interface NavigationTarget {
  view: ActiveView;
  dateKey?: string;      // 'YYYY-MM-DD' for daily, 'YYYY-MM' for monthly/future
  highlightId?: string;  // Optional entry ID to briefly highlight after search jump
}
