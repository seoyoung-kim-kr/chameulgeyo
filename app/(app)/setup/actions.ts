'use server'

import { and, eq, inArray } from 'drizzle-orm'
import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { db } from '@/db'
import { buckets, fixedExpenses, months, settings } from '@/db/schema'
import { withUser, type ActionResult } from '@/lib/action'
import { upsertCycleBill } from '@/lib/bills'
import { computeBudget } from '@/lib/budget'
import { computeCashflow } from '@/lib/cashflow'
import { cardDueDate, cycleFor, nextCycle, todayKst } from '@/lib/cycle'
import { readReserves } from '@/lib/ledger'
import { endSession } from '@/lib/session'
import { saveMonthSchema, type SaveMonthInput } from '@/lib/validation'

/**
 * 월 설정 저장. settings → 이번 주기 months → fixed_expenses → 이번·다음 주기 카드 대금을 한 트랜잭션으로 쓴다.
 * - months 는 ym 기준 upsert. shopping_budget_start 는 insert 때만 정하고 재설정해도 유지한다.
 * - 목적별 예산(buckets)은 id 를 유지하며 고친다: 지우고 다시 넣으면 구매 기록(decisions.bucket_id)의 연결이 끊긴다.
 *   months.emergency_amount 에는 두는 돈 합계를 적어 둔다 (이전 코드로 되돌려도 계산이 같다).
 * - 카드 대금은 주기마다 한 건. 이미 있으면 금액만 바꾸고 출금일·출금 완료 여부는 유지한다 (lib/bills.ts).
 * 성공하면 서버에서 홈으로 redirect 한다 (돌아오지 않는다). 클라이언트에서 router.push('/') 하면
 * 이번 주기 설정 전에 홈이 /setup 으로 보냈던 화면이 Activity 에 보존돼 있다가 되살아나
 * 다시 /setup 으로 튕긴다(2026-11-05 실측). 서버 redirect 는 새로 렌더링한 홈을 응답에 실어 보낸다.
 * 마법사 단계는 저장 후 defaults 가 바뀌어 key 로 새로 마운트되므로 따로 되돌리지 않는다.
 */
export async function saveMonth(input: SaveMonthInput): Promise<ActionResult> {
  return withUser(async (userId) => {
    const parsed = saveMonthSchema.safeParse(input)
    if (!parsed.success) return { ok: false, error: 'INVALID' }
    const v = parsed.data

    // 주기는 서버 시각 + 저장하려는 월급일로 다시 계산한다
    const cycle = cycleFor(todayKst(), v.payDay)
    const next = nextCycle(cycle, v.payDay)

    try {
      await db.transaction(async (tx) => {
        await tx
          .insert(settings)
          .values({ userId, payDay: v.payDay, cardCutoffDay: v.cardCutoffDay, cardPayDay: v.cardPayDay })
          .onConflictDoUpdate({
            target: settings.userId,
            set: { payDay: v.payDay, cardCutoffDay: v.cardCutoffDay, cardPayDay: v.cardPayDay },
          })

        // 마법사에 적는 숫자는 카드 앱의 실제 청구액(카드 고정지출 포함)이다. "산다"가 만들어 둔 행(미포함)을 물려받으면
        // 카드 고정지출이 한 번 더 빠지므로 포함으로 명시한다 (미리보기와 같은 계산)
        // 0원은 "확인함"으로 치지 않는다. 0원 행을 만들면 나중에 "산다"가 만드는 행의 카드 고정지출 보정이 빠진다
        await upsertCycleBill(tx, userId, cycle, cardDueDate(cycle, v.cardPayDay), { amount: v.thisBill, includesCardFixed: true, confirm: v.thisBill > 0 })
        await upsertCycleBill(tx, userId, next, cardDueDate(next, v.cardPayDay), { amount: v.nextBill, includesCardFixed: true, confirm: v.nextBill > 0 })

        const setAside = v.buckets.filter((b) => b.kind === 'keep').reduce((sum, b) => sum + b.amount, 0)

        // 쇼핑 예산 스냅샷: 이번 주기 현금에서 생활비·두는 돈을 뺀 값 (산 것은 아직 없다고 본다)
        const reserves = await readReserves(tx, userId, { cardCutoffDay: v.cardCutoffDay, cardPayDay: v.cardPayDay }, cycle, next)
        const { cash } = computeCashflow({
          salary: v.salary,
          fixed: v.fixed.map((f) => ({ amount: f.amount, method: f.method })),
          bills: [{ dueDate: cycle.start, amount: v.thisBill, paidAmount: 0, includesCardFixed: true }],
          cycle,
          nextCycle: next,
          reserves,
        })
        const { shopping } = computeBudget({
          cash,
          livingTarget: v.livingTarget,
          setAside,
          spentShopping: 0,
          cycleDays: cycle.days,
        })

        const [month] = await tx
          .insert(months)
          .values({
            userId,
            ym: cycle.ym,
            cycleStart: cycle.start,
            cycleEnd: cycle.end,
            salary: v.salary,
            // (구) 컬럼. 계산에는 쓰지 않고, 이 주기의 다음 대금을 적어 둔다
            cardBalance: v.nextBill,
            livingTarget: v.livingTarget,
            emergencyAmount: setAside,
            shoppingBudgetStart: shopping,
          })
          .onConflictDoUpdate({
            target: [months.userId, months.ym],
            // 기간도 다시 적는다: 월급일을 바꿔 저장하면 이 주기 기간이 바뀐다
            set: { cycleStart: cycle.start, cycleEnd: cycle.end, salary: v.salary, cardBalance: v.nextBill, livingTarget: v.livingTarget, emergencyAmount: setAside },
          })
          .returning({ id: months.id })

        await tx.delete(fixedExpenses).where(eq(fixedExpenses.monthId, month.id))
        if (v.fixed.length > 0) {
          await tx
            .insert(fixedExpenses)
            .values(v.fixed.map((f, i) => ({ monthId: month.id, name: f.name, amount: f.amount, paymentMethod: f.method, sort: i })))
        }

        // 통: 이 주기의 기존 행이면 고치고, 아니면 새로 넣고, 입력에 없는 기존 행은 지운다 (그 통의 구매는 FK 가 나머지로 돌린다).
        // 이 주기 것이 아닌 id 는 무시하고 새 행으로 넣는다 (다른 주기·다른 사용자의 행을 건드리지 않는다)
        const existing = new Set((await tx.select({ id: buckets.id }).from(buckets).where(eq(buckets.monthId, month.id))).map((b) => b.id))
        const kept = new Set<number>()
        for (const [sort, b] of v.buckets.entries()) {
          const row = { name: b.name, amount: b.amount, kind: b.kind, sort }
          if (b.id !== undefined && existing.has(b.id) && !kept.has(b.id)) {
            kept.add(b.id)
            await tx.update(buckets).set(row).where(and(eq(buckets.id, b.id), eq(buckets.monthId, month.id)))
          } else {
            await tx.insert(buckets).values({ monthId: month.id, ...row })
          }
        }
        const gone = [...existing].filter((id) => !kept.has(id))
        if (gone.length > 0) await tx.delete(buckets).where(and(eq(buckets.monthId, month.id), inArray(buckets.id, gone)))
      })
    } catch (e) {
      console.error('[saveMonth]', e)
      return { ok: false, error: 'DB' }
    }

    redirect('/')
  })
}

/** 홈에서 월급·고정지출·카드값을 가릴지. 누르는 즉시 저장한다 (월 설정 저장과 별개) */
export async function setHideAmounts(hide: boolean): Promise<ActionResult> {
  return withUser(async (userId) => {
    const parsed = z.boolean().safeParse(hide)
    if (!parsed.success) return { ok: false, error: 'INVALID' }
    try {
      await db
        .insert(settings)
        .values({ userId, hideAmounts: parsed.data })
        .onConflictDoUpdate({ target: settings.userId, set: { hideAmounts: parsed.data } })
    } catch (e) {
      console.error('[setHideAmounts]', e)
      return { ok: false, error: 'DB' }
    }
    refresh()
    return { ok: true, data: undefined }
  })
}

/** 로그아웃: 이 기기의 세션 쿠키만 지운다. 이미 만료됐어도 로그인 화면으로 보낸다 */
export async function logout(): Promise<void> {
  await endSession()
  redirect('/login')
}
