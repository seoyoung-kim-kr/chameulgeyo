import Link from 'next/link'
import { STALE_DAYS } from '@/lib/cycle'

/**
 * 판정 화면의 카드값 확인 안내. 다음 카드값을 확인한 지 오래됐으면 판정 숫자가 낡았을 수 있다.
 * 판정을 막지 않고 알리기만 한다. days = 마지막으로 확인한 날로부터 지난 일수 (null = 적은 적 없음).
 */
export function StaleBillNotice({ days }: { days: number | null }) {
  if (days !== null && days < STALE_DAYS) return null
  return (
    <Link href="/card" className="flex items-center justify-between gap-3 rounded-card bg-soft p-4 text-sm text-deep active:opacity-80">
      <span>
        <span className="block font-bold">{days === null ? '다음 카드값을 아직 안 적었어요.' : `카드값을 확인한 지 ${days}일 됐어요.`}</span>
        <span className="block">{days === null ? '적어 두면 더 정확해요.' : '최신 금액으로 맞추면 더 정확해요.'}</span>
      </span>
      <span className="shrink-0 font-bold">{days === null ? '카드값 적기' : '카드값 맞추기'} ›</span>
    </Link>
  )
}
