// 판정 저장 로직. 세션 검사가 없으므로 'use server' 파일에 두면 안 된다
// ('use server' 파일의 export 는 전부 공개 서버 액션이 된다). 액션(app/(app)/check/actions.ts)과
// 멱등성 검증 스크립트(scripts/choose-idempotency.ts)만 import 한다.
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/db'
import { cardBills, decisions } from '@/db/schema'
import type { ActionResult } from './action'
import { canBuy, decisionFor, type DecideResult, type JudgeContext } from './budget'
import { cycleFor, refundPlan, statementDueDate, todayKst } from './cycle'
import { DEFAULT_SETTINGS, judgeContextOf, readBills, readLedger, readSettings, type Executor, type Ledger } from './ledger'
import { chooseSchema, decisionIdSchema, type ChooseInput } from './validation'

// 모든 함수는 서버 액션이 확인한 userId 를 받아 그 사용자 행만 읽고 쓴다.

type Loaded = { ledger: Ledger; ctx: JudgeContext }

/** 이번 주기 설정이 없으면 NO_MONTH, bucketId 가 이번 주기의 쓰는 통이 아니면 INVALID */
async function loadJudgeContext(q: Executor, userId: number, bucketId: number | null, lock: boolean): Promise<Loaded | 'NO_MONTH' | 'INVALID'> {
  const ledger = await readLedger(q, userId, todayKst(), lock)
  if (!ledger) return 'NO_MONTH'
  const ctx = judgeContextOf(ledger, bucketId)
  return ctx ? { ledger, ctx } : 'INVALID'
}

/** 서버 기준 판정. DB 에 쓰지 않는다. price 검증은 호출하는 쪽에서 한다. */
export async function decideInternal(userId: number, price: number, bucketId: number | null = null): Promise<ActionResult<DecideResult>> {
  const loaded = await loadJudgeContext(db, userId, bucketId, false)
  if (typeof loaded === 'string') return { ok: false, error: loaded }
  return { ok: true, data: decisionFor(price, loaded.ctx) }
}

/**
 * 선택 기록. 클라이언트가 보낸 판정은 믿지 않고 트랜잭션 안에서 다시 판정해 저장한다.
 * - 같은 id 가 다시 오면(더블탭·재시도) 아무것도 바꾸지 않고 duplicated: true
 * - 통(bucketId)을 골랐으면 그 통에 남은 돈으로 판정한다. 통만 넘기고 쇼핑 예산(전체) 안이면 빨강이어도 어느 수단으로든 살 수 있다.
 *   이번 주기의 쓰는 통이 아니면 INVALID
 * - bought 는 결제수단이 있어야 하고, 그 수단으로 살 수 있을 때만 저장한다 (lib/budget.ts canBuy):
 *   · 현금(account): 이번 주기 생활비가 0 밑으로 가면 LIVING_EXHAUSTED
 *   · 카드(card): 다음 주기 생활비가 0 밑으로 가면 NEXT_LIVING_EXHAUSTED
 * - bought 이고 실제로 삽입됐을 때:
 *   · 소비: 결제수단과 상관없이 decisions 에 남아 이번 주기 쇼핑 예산에서 빠진다 (ledger 의 boughtTotal)
 *   · 카드만: 이 구매가 들어갈 카드 대금(오늘 기준 확정일·출금일로 계산)에 가격 전액을 더한다.
 *     그중 이번 주기 쇼핑 예산으로 묶은 만큼(reserve)은 준비금으로 보고, 그 대금이 출금되는 주기 현금에서는 다시 빼지 않는다.
 *     나머지(예산을 넘긴 금액)는 그 주기 현금에서 빠진다 = 다음 달로 미룬 돈 (lib/cashflow.ts)
 *   updated_at 은 건드리지 않는다
 *   (카드사 숫자를 옮겨 적은 시각만 뜻한다. 다음에 카드 앱 숫자로 덮어쓰면 중복이 풀린다)
 */
export async function chooseInternal(userId: number, input: ChooseInput): Promise<ActionResult<{ duplicated: boolean }>> {
  const parsed = chooseSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'INVALID' }
  const v = parsed.data
  const method = v.choice === 'bought' ? v.paymentMethod : undefined
  if (v.choice === 'bought' && !method) return { ok: false, error: 'INVALID' }

  return db.transaction(async (tx) => {
    const loaded = await loadJudgeContext(tx, userId, v.bucketId ?? null, true)
    if (typeof loaded === 'string') return { ok: false, error: loaded } as const
    const { ledger } = loaded

    const result = decisionFor(v.price, loaded.ctx)
    if (method && !canBuy(result, method)) {
      return { ok: false, error: method === 'card' ? 'NEXT_LIVING_EXHAUSTED' : 'LIVING_EXHAUSTED' } as const
    }
    const { cardCutoffDay, cardPayDay } = ledger.settings
    const dueDate = method === 'card' ? statementDueDate(todayKst(), cardCutoffDay, cardPayDay) : null

    const inserted = await tx
      .insert(decisions)
      .values({
        id: v.id,
        userId,
        monthId: ledger.month.id,
        name: v.name,
        bucketId: v.bucketId ?? null,
        price: v.price,
        verdict: result.verdict,
        choice: v.choice,
        shoppingAvailableAt: result.shopping,
        overAmount: result.overAmount,
        paymentMethod: method ?? null,
        reserveAmount: method === 'card' ? result.reserve : null,
        dueDate,
      })
      .onConflictDoNothing({ target: decisions.id })
      .returning({ id: decisions.id })

    if (inserted.length === 0) return { ok: true, data: { duplicated: true } } as const

    if (dueDate) await addToBill(tx, userId, ledger, dueDate, v.price)
    return { ok: true, data: { duplicated: false } } as const
  })
}

/**
 * 이 구매가 들어갈 대금에 금액을 더한다. 확정일까지 쓴 것은 다음 출금일, 그 뒤는 그다음 출금일 대금이다.
 * 그 출금일이 속한 급여 주기에 대금이 이미 있으면 거기에 더하고, 없으면 그 날짜로 만든다
 * (카드 고정지출은 아직 안 들어 있다고 본다).
 */
async function addToBill(q: Executor, userId: number, ledger: Ledger, due: string, price: number): Promise<void> {
  const { payDay } = ledger.settings
  const target = cycleFor(due, payDay)
  const [bill] = await readBills(q, userId, target.start, target.end)
  if (bill) {
    await q
      .update(cardBills)
      .set({ amount: sql`${cardBills.amount} + ${price}` })
      .where(and(eq(cardBills.id, bill.id), eq(cardBills.userId, userId)))
    return
  }
  await q
    .insert(cardBills)
    .values({ userId, dueDate: due, amount: price, includesCardFixed: false })
    .onConflictDoUpdate({ target: [cardBills.userId, cardBills.dueDate], set: { amount: sql`${cardBills.amount} + ${price}` } })
}

export type CancelResult = {
  /** 이미 취소한 기록이면 true (아무것도 바꾸지 않음) */
  already: boolean
  price: number
  /** 환불액을 뺀 대금의 출금일 */
  refundDue: string
  beforeBilling: boolean
}

/**
 * "산다" 기록 환불·취소. 기록은 지우지 않고 canceled_at 을 남긴다. 같은 id 로 여러 번 와도 한 번만 반영된다.
 * - 현금(account) 구매: 돈이 바로 돌아오므로 구매가 없던 것처럼 되돌린다 (대금 없음)
 * - 원래 대금 출금 전: 그 대금에서 가격을 빼고, 쇼핑 예산·준비금에서도 빠진다 (구매가 없던 것처럼)
 * - 원래 대금 출금 후: 원래 대금은 준비금으로 냈으므로 그대로 두고, 오늘 기준 다음 청구 대금에서 가격을 뺀다
 *   (카드사 환불이 다음 청구에서 차감되는 것과 같다)
 * 대금이 아직 없으면(카드 앱 숫자를 지운 경우 등) 대금은 건드리지 않는다.
 * 다른 사용자의 기록이면 NOT_FOUND (있다는 사실도 알리지 않는다).
 */
export async function cancelInternal(userId: number, id: string): Promise<ActionResult<CancelResult>> {
  if (!decisionIdSchema.safeParse(id).success) return { ok: false, error: 'INVALID' }

  return db.transaction(async (tx) => {
    const [d] = await tx
      .select()
      .from(decisions)
      .where(and(eq(decisions.id, id), eq(decisions.userId, userId)))
      .for('update')
    if (!d) return { ok: false, error: 'NOT_FOUND' } as const
    if (d.choice !== 'bought') return { ok: false, error: 'NOT_BOUGHT' } as const
    if (d.canceledAt) {
      return {
        ok: true,
        data: { already: true, price: d.price, refundDue: d.refundDueDate ?? '', beforeBilling: d.refundBeforeBilling ?? true },
      } as const
    }

    if (d.paymentMethod === 'account') {
      await tx
        .update(decisions)
        .set({ canceledAt: new Date(), refundDueDate: null, refundBeforeBilling: true })
        .where(and(eq(decisions.id, id), eq(decisions.userId, userId)))
      return { ok: true, data: { already: false, price: d.price, refundDue: '', beforeBilling: true } } as const
    }

    const s = (await readSettings(tx, userId)) ?? DEFAULT_SETTINGS
    const plan = refundPlan(todayKst(d.decidedAt), todayKst(), s.cardCutoffDay, s.cardPayDay, d.dueDate)
    const target = cycleFor(plan.refundDue, s.payDay)
    const [bill] = await readBills(tx, userId, target.start, target.end)
    if (bill) {
      await tx
        .update(cardBills)
        .set({ amount: sql`greatest(${cardBills.amount} - ${d.price}, 0)` })
        .where(and(eq(cardBills.id, bill.id), eq(cardBills.userId, userId)))
    }
    await tx
      .update(decisions)
      .set({ canceledAt: new Date(), refundDueDate: plan.refundDue, refundBeforeBilling: plan.beforeBilling })
      .where(and(eq(decisions.id, id), eq(decisions.userId, userId)))

    return { ok: true, data: { already: false, price: d.price, refundDue: plan.refundDue, beforeBilling: plan.beforeBilling } } as const
  })
}
