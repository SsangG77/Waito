import { DeliveryStatus } from '../types/delivery.js';

/**
 * 새 배송 기록이 이 일수 이상 없으면 "갱신 멈춤"으로 본다.
 * 해외는 국제운송과 통관에서 며칠씩 기록이 비는 것이 정상이라 더 길게 잡는다.
 */
export const STALLED_DAYS_DOMESTIC = 3;
export const STALLED_DAYS_INTERNATIONAL = 7;

/**
 * 마지막으로 조회에 성공한 지 이 시간이 넘으면 판정하지 않는다.
 * 인증키 만료나 조회 서비스 장애로 우리가 못 받은 것을 택배사가 멈춘 것으로 오인하지 않기 위함.
 */
const MAX_POLL_AGE_MS = 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface StalledInput {
  current_status: DeliveryStatus;
  /** 택배사가 준 시각(ISO) */
  last_event_time: string | null;
  /** 마지막 조회 성공 시각. SQLite UTC 'YYYY-MM-DD HH:MM:SS' */
  last_polled_at: string | null;
  /** 조회 안 되는 번호로 5분 조회를 멈춘 시각 */
  polling_stopped_at: string | null;
}

export function stalledThresholdDays(isInternational: boolean): number {
  return isInternational ? STALLED_DAYS_INTERNATIONAL : STALLED_DAYS_DOMESTIC;
}

/** 갱신이 멈춘 지 며칠째인지. 정상이거나 판정할 수 없으면 null. */
export function stalledDays(t: StalledInput, isInternational: boolean, nowMs = Date.now()): number | null {
  if (t.current_status === DeliveryStatus.Delivered) return null;
  if (!t.last_event_time || !t.last_polled_at || t.polling_stopped_at) return null;

  const polledMs = Date.parse(t.last_polled_at.replace(' ', 'T') + 'Z');
  if (!(nowMs - polledMs <= MAX_POLL_AGE_MS)) return null;   // NaN 도 여기서 걸러짐

  const days = Math.floor((nowMs - Date.parse(t.last_event_time)) / DAY_MS);
  return days >= stalledThresholdDays(isInternational) ? days : null;   // NaN 비교는 항상 false
}
