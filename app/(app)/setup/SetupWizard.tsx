'use client'

import clsx from 'clsx'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useState, useTransition, type ReactNode } from 'react'
import { BUCKET_ICONS, Bucket } from '@/components/Bucket'
import { Button, buttonClass } from '@/components/Button'
import { Chip } from '@/components/Chip'
import { Field, MoneyInput } from '@/components/Field'
import { BottomActions, Card, Message, Screen } from '@/components/Screen'
import { computeBudget } from '@/lib/budget'
import { computeCashflow } from '@/lib/cashflow'
import { cardDueDate, cycleFor, inCycle, nextCycle, shortDate } from '@/lib/cycle'
import { formatWon } from '@/lib/format'
import type { ReserveRow } from '@/lib/ledger'
import type { SaveMonthInput } from '@/lib/validation'
import { InfoTip } from '@/components/InfoTip'
import { BUCKET_LINES, CASH_LINES } from '../HomeView'
import { BucketList, type BucketRow } from './BucketList'
import { FixedList, type FixedRow } from './FixedList'
import { logout, saveMonth, setHideAmounts } from './actions'

type Props = {
  defaults: SaveMonthInput
  today: string
  /** 이미 저장된 대금의 출금일 (없으면 카드 출금일로 계산) */
  thisBillDue: string | null
  nextBillDue: string | null
  /** 카드 결제 준비금 (이미 예산에서 뺀 카드 구매) + 그 구매에서 다음 달로 미룬 금액 */
  reserves: ReserveRow[]
  /** 홈에서 월급·고정지출·카드값을 가리는지 */
  hideAmounts: boolean
  /** 처음 쓰는 경우에만 날짜 단계부터 시작한다 */
  isFirst: boolean
  /** 이번 주기 설정이 이미 있어 고치는 중. 한 화면에 전부 보이고, 저장 없이 닫을 수 있다 */
  isEdit: boolean
}

type Step = 1 | 2 | 3

const TOTAL_STEPS = 3
const LIVING_STEP = 10_000
const STEP_TITLES: Record<Step, string> = { 1: '기본 설정', 2: '수입과 지출', 3: '예산 나누기' }

const ERRORS: Record<string, string> = {
  INVALID: '입력한 값을 다시 확인해 주세요.',
  DB: '저장하지 못했어요.\n잠시 후 다시 시도해 주세요.',
}

export function SetupWizard({ defaults, today, thisBillDue, nextBillDue, reserves, hideAmounts, isFirst, isEdit }: Props) {
  const router = useRouter()
  const firstStep: Step = isFirst ? 1 : 2
  const [step, setStep] = useState<Step>(firstStep)
  const [payDay, setPayDay] = useState(defaults.payDay)
  const [cardCutoffDay, setCardCutoffDay] = useState(defaults.cardCutoffDay)
  const [cardPayDay, setCardPayDay] = useState(defaults.cardPayDay)
  const [salary, setSalary] = useState(defaults.salary)
  const [thisBill, setThisBill] = useState(defaults.thisBill)
  const [nextBill, setNextBill] = useState(defaults.nextBill)
  const [livingTarget, setLivingTarget] = useState(defaults.livingTarget)
  const [buckets, setBuckets] = useState<BucketRow[]>(() => defaults.buckets.map((b, i) => ({ key: i, ...b })))
  const [fixed, setFixed] = useState<FixedRow[]>(() => defaults.fixed.map((f, i) => ({ key: i, ...f })))
  const [error, setError] = useState<string | null>(null)
  const [hide, setHide] = useState(hideAmounts)
  const [hidePending, startHide] = useTransition()

  // 누르는 즉시 저장한다. 실패하면 되돌린다
  const toggleHide = () => {
    const nextValue = !hide
    setHide(nextValue)
    setError(null)
    startHide(async () => {
      const result = await setHideAmounts(nextValue)
      if (!result.ok) {
        if (result.error === 'UNAUTHORIZED') return router.replace('/login')
        setHide(!nextValue)
        setError(ERRORS[result.error] ?? ERRORS.DB)
      }
    })
  }
  const [pending, startTransition] = useTransition()

  // 월급일을 바꾸면 주기도 바뀐다. 날짜 계산은 lib/cycle 에만 둔다.
  const cycle = useMemo(() => cycleFor(today, payDay), [today, payDay])
  const next = useMemo(() => nextCycle(cycle, payDay), [cycle, payDay])
  const thisDue = thisBillDue ?? cardDueDate(cycle, cardPayDay)
  const nextDue = nextBillDue ?? cardDueDate(next, cardPayDay)
  const fixedTotal = fixed.reduce((sum, f) => sum + f.amount, 0)
  // 서버와 같은 순수 함수로 미리 계산한다 (카드 고정지출은 대금에 들어 있으므로 현금에서 따로 빼지 않는다)
  const cashflow = computeCashflow({
    salary,
    fixed,
    bills: [
      { dueDate: thisDue, amount: thisBill, paidAmount: 0, includesCardFixed: true },
      { dueDate: nextDue, amount: nextBill, paidAmount: 0, includesCardFixed: true },
    ],
    cycle,
    nextCycle: next,
    reserves,
  })
  // 이름 없는 0원 줄은 빈 줄로 보고 버린다. 금액만 있고 이름이 없으면 진행을 막는다 (고정지출과 같은 규칙)
  const filledBuckets = buckets.filter((b) => b.name.trim() !== '' || b.amount > 0)
  const bucketsValid = filledBuckets.every((b) => b.name.trim() !== '')
  const sumKind = (kind: BucketRow['kind']) => filledBuckets.filter((b) => b.kind === kind).reduce((sum, b) => sum + b.amount, 0)
  const setAside = sumKind('keep')
  const budget = computeBudget({ cash: cashflow.cash, livingTarget, setAside, spentShopping: 0, cycleDays: cycle.days })
  // 쓰는 통에 넣지 않은 쇼핑 예산
  const rest = budget.shoppingRaw - sumKind('spend')
  // 지난 달에 예산을 넘겨 카드로 산 금액 중 이번 카드값에 들어 있는 것 (이번 월급에서 빠진다)
  const carried = reserves.filter((r) => inCycle(r.dueDate, cycle)).reduce((sum, r) => sum + r.deferred, 0)
  const unclassified = fixed.filter((f) => (f.name.trim() !== '' || f.amount > 0) && f.method === null).length
  // 이름 없는 0원 줄은 빈 줄로 보고 버린다. 금액만 있고 이름이 없으면 진행을 막는다.
  const filledFixed = fixed.filter((f) => f.name.trim() !== '' || f.amount > 0)
  const fixedValid = filledFixed.every((f) => f.name.trim() !== '')
  const livingMax = Math.max(budget.available, 0)
  const livingPct = livingMax === 0 ? 0 : (Math.min(livingTarget, livingMax) / livingMax) * 100

  const submit = () => {
    setError(null)
    startTransition(async () => {
      const result = await saveMonth({
        payDay,
        cardCutoffDay,
        cardPayDay,
        salary,
        thisBill,
        nextBill,
        livingTarget,
        buckets: filledBuckets.map(({ id, name, amount, kind }) => ({ id, name: name.trim(), amount, kind })),
        fixed: filledFixed.map(({ name, amount, method }) => ({ name: name.trim(), amount, method })),
      })
      if (!result.ok) {
        if (result.error === 'UNAUTHORIZED') return router.replace('/login')
        setError(ERRORS[result.error] ?? ERRORS.DB)
      }
      // 성공하면 액션이 서버에서 홈으로 redirect 해 여기로 돌아오지 않는다
    })
  }

  // 고치는 중이면 세 단계를 한 화면에 전부 보인다
  const show = (n: Step) => isEdit || step === n
  const message =
    error ??
    (show(2) && !fixedValid
      ? '고정지출 이름을 입력해 주세요.'
      : show(3) && !bucketsValid
        ? '예산 이름을 입력해 주세요.'
        : show(2) && unclassified > 0
        ? `결제 수단을 고르지 않은 고정지출이 ${unclassified}건 있어요.\n고르기 전까지는 계좌 출금으로 계산해요.`
        : null)

  return (
    <Screen
      title={isEdit ? '설정' : STEP_TITLES[step]}
      sub={`${shortDate(cycle.start)}~${shortDate(cycle.end)}`}
      action={
        isEdit ? (
          <Link href="/" className={buttonClass('text', 'h-8 px-2 text-sm')}>
            닫기
          </Link>
        ) : (
          <Chip>
            {step} / {TOTAL_STEPS}
          </Chip>
        )
      }
    >
      {show(1) && (
        <>
          {isEdit && <SectionTitle>{STEP_TITLES[1]}</SectionTitle>}
          <DayField label="월급일" value={payDay} onChange={setPayDay} />
          <DayField label="카드값 확정일" value={cardCutoffDay} onChange={setCardCutoffDay} />
          <DayField label="카드값 출금일" value={cardPayDay} onChange={setCardPayDay} />
          <Card>
            <div className="flex items-center justify-between gap-3">
              <span id="hide-amounts-label" className="font-bold">
                홈에서 월급·고정지출·카드값 가리기
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={hide}
                aria-labelledby="hide-amounts-label"
                onClick={toggleHide}
                disabled={hidePending}
                className={clsx(
                  'relative h-8 w-14 shrink-0 rounded-full transition-colors motion-reduce:transition-none disabled:opacity-60',
                  hide ? 'bg-pink' : 'bg-line',
                )}
              >
                <span
                  aria-hidden
                  className={clsx(
                    'absolute top-1 left-1 size-6 rounded-full bg-white shadow transition-transform motion-reduce:transition-none',
                    hide && 'translate-x-6',
                  )}
                />
              </button>
            </div>
          </Card>
        </>
      )}

      {show(2) && (
        <>
          {isEdit && <SectionTitle>{STEP_TITLES[2]}</SectionTitle>}
          <Card>
            <Field label="월급">
              <MoneyInput label="월급" value={salary} onChange={setSalary} />
            </Field>
          </Card>

          <Card aria-label="고정지출">
            <Field label="고정지출" aside={<span className="font-bold text-ink">{formatWon(fixedTotal)}원</span>}>
              <FixedList rows={fixed} onChange={setFixed} />
            </Field>
          </Card>

          <Card>
            <div className="flex flex-col gap-4">
              <Field label="이번 카드값" aside={<span>{shortDate(thisDue)} 출금</span>}>
                <MoneyInput label="이번 카드값" value={thisBill} onChange={setThisBill} />
                {carried > 0 && (
                  <p className="mt-2 text-xs text-red">
                    지난 달에 예산을 넘겨 카드로 산 {formatWon(carried)}원이 들어 있어요.
                    <br />
                    이번 월급에서 빠져요.
                  </p>
                )}
              </Field>
              <Field label="다음 카드값" aside={<span>{shortDate(nextDue)} 출금 예정</span>}>
                <MoneyInput label="다음 카드값" value={nextBill} onChange={setNextBill} />
              </Field>
            </div>
          </Card>

          <Card tone="tint">
            <p className="flex items-center text-sm text-muted">
              이번 달 배분할 돈 · {shortDate(cycle.start)}~{shortDate(cycle.end)}
              <InfoTip title="이번 달 배분할 돈" lines={CASH_LINES} />
            </p>
            <p className={clsx('mt-2 text-3xl font-bold', budget.available < 0 ? 'text-red' : 'text-deep')}>
              {formatWon(budget.available)}
              <span className="ml-0.5 text-base">원</span>
            </p>
          </Card>
        </>
      )}

      {show(3) && (
        <>
          {isEdit && <SectionTitle>{STEP_TITLES[3]}</SectionTitle>}
          {!isEdit && (
            <Card tone="tint">
              <p className="flex items-center text-sm text-muted">
                이번 달 배분할 돈 · {shortDate(cycle.start)}~{shortDate(cycle.end)}
                <InfoTip title="이번 달 배분할 돈" lines={CASH_LINES} />
              </p>
              <p className={clsx('mt-2 text-3xl font-bold', budget.available < 0 ? 'text-red' : 'text-deep')}>
                {formatWon(budget.available)}
                <span className="ml-0.5 text-base">원</span>
              </p>
            </Card>
          )}

          <Bucket icon={BUCKET_ICONS.living} name="생활비" amount={formatWon(livingTarget)} sub={`하루 ${formatWon(budget.livingPerDay)}원`}>
            <input
              type="range"
              aria-label="생활비"
              min={0}
              max={livingMax}
              step={LIVING_STEP}
              value={Math.min(livingTarget, livingMax)}
              disabled={livingMax === 0}
              onChange={(e) => setLivingTarget(Number(e.target.value))}
              // 채워진 쪽만 핑크로. 브라우저 기본 트랙 색(회색·검정)을 덮는다
              style={{ background: `linear-gradient(to right, var(--color-pink) ${livingPct}%, var(--color-soft) ${livingPct}%)` }}
              className="mt-4 h-1.5 w-full cursor-pointer appearance-none rounded-full disabled:opacity-40 [&::-moz-range-thumb]:size-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-pink [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-pink [&::-webkit-slider-thumb]:bg-white"
            />
            <div className="mt-2 flex justify-between text-xs text-muted">
              <span>0</span>
              <span>{formatWon(livingMax)}</span>
            </div>
          </Bucket>

          <Card aria-label="목적별 예산">
            <Field
              label={
                <span className="flex items-center">
                  목적별 예산
                  <InfoTip title="목적별 예산" lines={BUCKET_LINES} />
                </span>
              }
            >
              <BucketList rows={buckets} onChange={setBuckets} />
            </Field>
          </Card>

          <Bucket
            highlight
            icon={BUCKET_ICONS.shopping}
            name={
              <>
                나머지 <span className="ml-1 text-xs font-normal text-muted">자동 계산</span>
              </>
            }
            amount={formatWon(rest)}
            amountTone={rest < 0 ? 'red' : 'deep'}
          />
        </>
      )}

      <BottomActions>
        <Message>
          {show(3) && !message && !budget.shoppingExhausted && rest < 0 ? (
            <>
              목적별 예산이 {formatWon(-rest)}원 많아요.
              <br />
              금액을 줄여 주세요.
            </>
          ) : show(3) && !message && budget.shoppingExhausted ? (
            <>
              이번 달은 쇼핑 예산이 없어요.
              <br />
              생활비가 {formatWon(-budget.shoppingRaw)}원 부족해요.
            </>
          ) : (
            message && <span className="whitespace-pre-line">{message}</span>
          )}
        </Message>
        {!isEdit && step < 3 ? (
          <Button onClick={() => setStep((s) => (s + 1) as Step)} disabled={step === 2 && !fixedValid}>
            다음
          </Button>
        ) : (
          <Button onClick={submit} disabled={pending || !fixedValid || !bucketsValid}>
            {pending ? '저장 중…' : '저장'}
          </Button>
        )}
        {isEdit ? (
          <Link href="/" className={buttonClass('text')}>
            저장하지 않고 닫기
          </Link>
        ) : (
          step > 1 && (
            <Button variant="text" onClick={() => setStep((s) => (s - 1) as Step)} disabled={pending}>
              이전
            </Button>
          )
        )}
        {(isEdit || step === 1) && (
          <form action={logout} className="flex justify-center">
            <Button type="submit" variant="text" disabled={pending}>
              로그아웃
            </Button>
          </form>
        )}
      </BottomActions>
    </Screen>
  )
}

/** 고치는 화면의 구역 제목 (마법사의 단계 제목과 같은 말) */
function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mt-2 text-sm font-bold text-muted first:mt-0">{children}</h2>
}

function DayField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <Card>
      <label className="flex items-center justify-between gap-3">
        <span className="font-bold">{label}</span>
        <span className="flex items-center gap-1">
          <select
            aria-label={label}
            value={value}
            onChange={(e) => onChange(Number(e.target.value))}
            className="h-12 rounded-xl border border-line bg-white px-3 text-base font-bold text-deep outline-none focus:border-pink"
          >
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <span className="text-sm text-muted">일</span>
        </span>
      </label>
    </Card>
  )
}
