import clsx from 'clsx'
import { formatWon } from '@/lib/format'
import { BUCKET_ICONS, Bucket } from './Bucket'
import { InfoTip } from './InfoTip'
import { Card } from './Screen'

/** ⓘ 설명. 한 문장이 한 줄 */
export const BUCKET_LINES = [
  '통장을 나눠 쓰듯 돈을 목적별로 나눠요.',
  '"사기 전에 확인"을 켠 예산은 살 때 고를 수 있어요.',
  '끈 예산은 안 쓰고 두는 돈이라 판정에서 빼요.',
]

type Props = {
  /** 쓰는 돈: 살 때 고르는 통. remaining 은 음수일 수 있다 */
  spend: { name: string; amount: number; remaining: number }[]
  /** 어느 통에도 넣지 않은 쇼핑 예산에 남은 돈 */
  rest: number
  /** 통 금액 합계가 쇼핑 예산보다 많은 금액 (0 이상) */
  over: number
  /** 두는 돈: 안 쓰고 남겨 두는 통 */
  keep: { name: string; amount: number }[]
}

/**
 * 목적별 예산 (홈·지난 달).
 * - 통이 없으면 그리지 않는다.
 * - 두는 통 하나뿐이면 예전 예비비처럼 초록 통 카드 한 장 (0006 이전 사용자의 화면이 그대로다).
 * - 그 밖에는 카드 한 장에 쓰는 통(남은 돈 / 금액) · 나머지 · 두는 통 순서.
 */
export function PurposeBudgets({ spend, rest, over, keep }: Props) {
  if (spend.length === 0 && keep.length === 0) return null
  if (spend.length === 0 && keep.length === 1) {
    return (
      <Bucket
        tone="green"
        icon={BUCKET_ICONS.emergency}
        name={
          <>
            {keep[0].name}
            <InfoTip title="목적별 예산" lines={BUCKET_LINES} />
          </>
        }
        amount={formatWon(keep[0].amount)}
      />
    )
  }
  return (
    <Card aria-label="목적별 예산">
      <p className="flex items-center text-sm text-muted">
        목적별 예산
        <InfoTip title="목적별 예산" lines={BUCKET_LINES} />
      </p>
      <dl className="mt-3 flex flex-col gap-2 text-sm">
        {spend.map((b, i) => (
          <Line key={i} name={b.name} value={formatWon(b.remaining)} of={formatWon(b.amount)} danger={b.remaining < 0} />
        ))}
        {spend.length > 0 && <Line name="나머지" value={formatWon(rest)} danger={rest < 0} />}
        {keep.map((b, i) => (
          <Line key={i} name={b.name} value={formatWon(b.amount)} tone="green" />
        ))}
      </dl>
      {over > 0 && (
        <p className="mt-3 text-xs text-red">
          목적별 예산이 {formatWon(over)}원 많아요.
          <br />
          금액을 줄여 주세요.
        </p>
      )}
    </Card>
  )
}

function Line({ name, value, of, danger, tone }: { name: string; value: string; of?: string; danger?: boolean; tone?: 'green' }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 truncate">{name}</dt>
      <dd className="shrink-0 text-right">
        <b className={clsx(danger ? 'text-red' : tone === 'green' ? 'text-green' : 'text-ink')}>{value}</b>
        {of && <span className="text-xs text-muted"> / {of}</span>}
      </dd>
    </div>
  )
}
