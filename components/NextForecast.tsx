import clsx from 'clsx'
import type { Forecast } from '@/lib/budget'
import { formatWon } from '@/lib/format'
import { InfoTip } from './InfoTip'
import { Card } from './Screen'

const LINES = ['다음 달도 월급·고정지출·예산이 이번 달과 같다고 보고 계산해요.', '다음 카드값을 고치면 바로 바뀌어요.']

/** 홈의 "다음 달 예상". 숫자는 lib/budget.ts forecastNext (판정의 다음 달 생활비와 같은 함수) */
export function NextForecast({ range, forecast }: { range: string; forecast: Forecast }) {
  return (
    <Card aria-label="다음 달 예상">
      <p className="flex items-center text-sm text-muted">
        다음 달 예상 · {range}
        <InfoTip title="다음 달 예상" lines={LINES} />
      </p>
      <dl className="mt-3 flex flex-col gap-2 text-sm">
        <Row label="배분할 돈" value={forecast.cash} />
        <Row label="생활비" value={forecast.living} sub={`하루 ${formatWon(forecast.livingPerDay)}원`} />
        <Row label="쇼핑 예산" value={forecast.shoppingRaw} />
      </dl>
    </Card>
  )
}

function Row({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right">
        <b className={clsx(value < 0 ? 'text-red' : 'text-ink')}>{formatWon(value)}원</b>
        {sub && <span className="ml-2 text-xs text-muted">{sub}</span>}
      </dd>
    </div>
  )
}
