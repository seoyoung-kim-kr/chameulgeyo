// 예산·판정 순수 함수. 클라이언트 미리보기와 서버 저장이 같은 함수를 쓴다.
// 금액은 모두 정수(원).
//
// 원칙 (2026-11-06, docs/requests/2026-11-06-calculation-audit.md)
// - 쇼핑 예산·생활비·두는 돈(목적별 예산 중 안 쓰고 남겨 두는 통)은 이번 주기 현금을 나눈 것이다.
// - 쓰는 통(목적별 예산 중 사기 전에 확인하는 통)은 쇼핑 예산을 다시 나눈 것이다. 전체 계산은 통과 무관하다 (splitShopping).
// - 산 금액은 결제수단과 상관없이 이번 주기 쇼핑 예산에서 빠진다. 넘으면 쇼핑 예산이 마이너스로 보인다.
// - 예산을 넘긴 금액은 두 갈래다:
//   · 현금(계좌)으로 샀으면 이번 주기 생활비가 그만큼 준다.
//   · 카드로 샀으면 다음 달 카드값으로 미룬다(deferred). 이번 주기 생활비는 그대로이고 다음 주기 현금이 준다 (lib/cashflow.ts 준비금).
// - 생활비를 0 밑으로 깎는 구매는 막는다 (이번 달이든 다음 달이든).

export const PRICE_MIN = 1
export const PRICE_MAX = 100_000_000

export type BudgetInput = {
  /** 이번 주기 현금 (lib/cashflow.ts computeCashflow 의 cash) */
  cash: number
  livingTarget: number
  /** 두는 돈 합계 (목적별 예산 중 kind = keep) */
  setAside: number
  /** 이번 주기에 "산다"로 기록한 금액 합 (결제수단 무관). 쇼핑 예산에서만 빠지고 현금 계산에는 들어가지 않는다 */
  spentShopping: number
  /** 그중 카드로 다음 달에 미룬 금액 (카드 구매 가격 − 이번 주기 쇼핑 예산으로 묶은 준비금). 이번 주기 생활비를 깎지 않는다 */
  deferred?: number
  cycleDays: number
}

export type Budget = {
  /** 이번 주기에 쓸 수 있는 돈 = 이번 주기 현금 */
  available: number
  /** 쓸 수 있는 돈 − 생활비 목표 − 두는 돈 − 이번 주기에 산 금액. 음수일 수 있다. 판정은 이 값을 쓴다. */
  shoppingRaw: number
  /** 화면 표시용 쇼핑 예산 (0 미만은 0) */
  shopping: number
  /** 쇼핑 예산이 음수 = 이번 달은 쇼핑 없음 */
  shoppingExhausted: boolean
  /** 카드로 다음 달에 미룬 금액 */
  deferred: number
  /** 지금 실제로 남은 생활비. 쇼핑 예산이 음수면 모자란 만큼(미룬 금액 제외) 목표에서 이미 깎여 있다. */
  livingNow: number
  /** livingNow ÷ 주기 일수 (내림) */
  livingPerDay: number
}

/** 생활비 = 목표 + (쇼핑 예산 중 카드로 미루지 않은 마이너스분) */
export function livingFrom(livingTarget: number, shoppingRaw: number, deferred: number): number {
  return livingTarget + Math.min(shoppingRaw + deferred, 0)
}

/**
 * 이번 주기 현금을 생활비·두는 돈·쇼핑으로 나눈다.
 */
export function computeBudget(i: BudgetInput): Budget {
  const available = i.cash
  const deferred = i.deferred ?? 0
  const shoppingRaw = available - i.livingTarget - i.setAside - i.spentShopping
  const livingNow = livingFrom(i.livingTarget, shoppingRaw, deferred)
  return {
    available,
    shoppingRaw,
    shopping: Math.max(shoppingRaw, 0),
    shoppingExhausted: shoppingRaw < 0,
    deferred,
    livingNow,
    livingPerDay: Math.floor(livingNow / i.cycleDays),
  }
}

export type BucketSpend = { id: number; name: string; amount: number; /** 이번 주기에 이 통에서 산 금액 */ spent: number }
export type BucketLeft = BucketSpend & { /** 금액 − 산 금액. 음수일 수 있다 */ remaining: number }
export type ShoppingSplit = {
  buckets: BucketLeft[]
  /** 어느 통에도 넣지 않은 쇼핑 예산에 남은 돈. 넘친 통(음수)은 0 으로 세므로 넘친 만큼 여기서 준다. 음수일 수 있다 */
  rest: number
  /** 통 금액 합계가 (아직 아무것도 안 샀을 때의) 쇼핑 예산보다 많은 금액. 0 이상. 많이 사서 나머지가 음수가 된 것과 구분한다 */
  over: number
}

/**
 * 쇼핑 예산(전체)을 쓰는 통별 남은 돈과 나머지로 나눈다. 전체 숫자는 바꾸지 않는다.
 * spentTotal 은 이번 주기에 산 금액 전부(나머지에서 산 것 포함). 안 주면 통에서 산 금액 합계로 본다.
 */
export function splitShopping(shoppingRaw: number, buckets: BucketSpend[], spentTotal?: number): ShoppingSplit {
  const left = buckets.map((b) => ({ ...b, remaining: b.amount - b.spent }))
  const spent = spentTotal ?? buckets.reduce((sum, b) => sum + b.spent, 0)
  const allocated = buckets.reduce((sum, b) => sum + b.amount, 0)
  return {
    buckets: left,
    rest: shoppingRaw - left.reduce((sum, b) => sum + Math.max(b.remaining, 0), 0),
    over: Math.max(allocated - Math.max(shoppingRaw + spent, 0), 0),
  }
}

export type Forecast = {
  /** 다음 달 배분할 돈 (다음 주기 예상 현금) */
  cash: number
  /** 다음 달 쇼핑 예산. 음수일 수 있다 */
  shoppingRaw: number
  living: number
  livingPerDay: number
}

/**
 * 다음 달 예상. 월급·계좌 고정지출·생활비 목표·두는 돈이 이번 달과 같고 아직 산 게 없다고 본다.
 * 홈의 "다음 달 예상"과 판정의 "다음 달 생활비"가 이 함수 하나를 쓴다.
 */
export function forecastNext(i: { nextCash: number; livingTarget: number; setAside: number; nextCycleDays: number }): Forecast {
  const shoppingRaw = i.nextCash - i.livingTarget - i.setAside
  const living = livingFrom(i.livingTarget, shoppingRaw, 0)
  return { cash: i.nextCash, shoppingRaw, living, livingPerDay: Math.floor(living / i.nextCycleDays) }
}

export type Verdict = {
  verdict: 'red' | 'green'
  /** 쇼핑 예산(전체)을 넘긴 금액. 전체 안이면 0 (통만 넘긴 빨강도 0) */
  overAmount: number
  /** 고른 통에 남은 돈을 넘긴 금액. 초록이면 0 */
  overBucket: number
  /** 빨강이지만 쇼핑 예산(전체) 안: 다른 예산에서 빠질 뿐 생활비·다음 달은 그대로 */
  bucketOnly: boolean
  /** 사고 나면 고른 통에 남는 돈 (음수일 수 있다) */
  bucketAfter: number
  /** 현금으로 사면 남은 날 동안 하루에 줄어드는 생활비 = 넘긴 금액 ÷ 남은 일수 (올림) */
  perDayDrop: number
  /** 카드로 사면 다음 달 생활비가 줄어드는 금액 (다음 달 쇼핑 예산이 다 받으면 0) */
  nextLivingDrop: number
  /** nextLivingDrop ÷ 다음 주기 일수 (올림) */
  nextPerDayDrop: number
  /** 카드로 사면 다음 달 쇼핑 예산이 줄어드는 금액 = 넘긴 금액 − nextLivingDrop */
  nextShoppingDrop: number
  /** 카드로 사면 이번 주기 쇼핑 예산으로 묶는 금액 = 가격 − 넘긴 금액. 나머지(overAmount)는 다음 달로 미룬다 */
  reserve: number
  /** "생활비를 줄인다"(현금)로 사고 나면 남는 이번 주기 생활비 */
  livingAfter: number
  livingAfterPerDay: number
  /** 사고 나면 남는 쇼핑 가능액 (빨강이면 0) */
  shoppingAfter: number
  /** 현금으로 사면 이번 주기 생활비가 마이너스가 된다 → 그 선택을 막는다 */
  livingExhausted: boolean
  /** 다음 주기 예상 생활비 (사기 전). 다음 달 월급·고정지출·생활비 목표·두는 돈은 이번 달과 같다고 본다 */
  nextLivingNow: number
  /** 카드로 사서 넘긴 금액을 다음 달로 미루면 남는 다음 주기 생활비 */
  nextLivingAfter: number
  nextLivingAfterPerDay: number
  /** 카드로 사면 다음 주기 생활비가 마이너스가 된다 → 그 선택을 막는다 */
  nextLivingExhausted: boolean
}

export type JudgeContext = {
  shoppingRaw: number
  /** 카드로 미룬 금액 (computeBudget 의 deferred). 생활비 계산에 쓴다 */
  deferred: number
  livingTarget: number
  /** 두는 돈 합계 */
  setAside: number
  cycleDays: number
  /** 오늘부터 주기 마지막 날까지 (둘 다 포함, 1 이상) */
  daysLeft: number
  /** 고른 쓰는 통. 없으면 나머지 = 쇼핑 예산 전체로 판정한다 (통이 없을 때와 같다) */
  bucket?: { name: string; remaining: number } | null
  /** 다음 주기 예상 현금 (computeCashflow 의 nextCash) */
  nextCash: number
  nextCycleDays: number
}

export function judge(price: number, ctx: JudgeContext): Verdict {
  const shopping = Math.max(ctx.shoppingRaw, 0)
  const livingNow = livingFrom(ctx.livingTarget, ctx.shoppingRaw, ctx.deferred)
  const next = forecastNext(ctx)
  const nextLivingNow = next.living
  // 통을 골랐으면 그 통에 남은 돈으로, 아니면 쇼핑 예산 전체로 판정한다. 통이 넉넉해도 전체를 넘기면 빨강이다
  const limit = ctx.bucket ? Math.min(Math.max(ctx.bucket.remaining, 0), shopping) : shopping
  const bucketAfter = (ctx.bucket ? ctx.bucket.remaining : ctx.shoppingRaw) - price
  const daysLeft = Math.max(ctx.daysLeft, 1)

  if (price > shopping) {
    const overAmount = price - shopping
    const livingAfter = livingNow - overAmount
    const nextLivingAfter = livingFrom(ctx.livingTarget, next.shoppingRaw - overAmount, 0)
    const nextLivingDrop = nextLivingNow - nextLivingAfter
    return {
      verdict: 'red',
      overAmount,
      overBucket: price - limit,
      bucketOnly: false,
      bucketAfter,
      perDayDrop: Math.ceil(overAmount / daysLeft),
      nextLivingDrop,
      nextPerDayDrop: Math.ceil(nextLivingDrop / ctx.nextCycleDays),
      nextShoppingDrop: overAmount - nextLivingDrop,
      reserve: shopping,
      livingAfter,
      livingAfterPerDay: Math.floor(livingAfter / ctx.cycleDays),
      shoppingAfter: 0,
      livingExhausted: livingAfter < 0,
      nextLivingNow,
      nextLivingAfter,
      nextLivingAfterPerDay: Math.floor(nextLivingAfter / ctx.nextCycleDays),
      nextLivingExhausted: nextLivingAfter < 0,
    }
  }

  const red = price > limit
  return {
    verdict: red ? 'red' : 'green',
    overAmount: 0,
    overBucket: red ? price - limit : 0,
    bucketOnly: red,
    bucketAfter,
    perDayDrop: 0,
    nextLivingDrop: 0,
    nextPerDayDrop: 0,
    nextShoppingDrop: 0,
    reserve: price,
    livingAfter: livingNow,
    livingAfterPerDay: Math.floor(livingNow / ctx.cycleDays),
    shoppingAfter: shopping - price,
    livingExhausted: false,
    nextLivingNow,
    nextLivingAfter: nextLivingNow,
    nextLivingAfterPerDay: Math.floor(nextLivingNow / ctx.nextCycleDays),
    nextLivingExhausted: false,
  }
}

/** 판정 가능한 가격: PRICE_MIN 이상 PRICE_MAX 이하 정수 */
export function isValidPrice(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= PRICE_MIN && n <= PRICE_MAX
}

/** 판정 화면에 필요한 값 전부. 클라이언트 미리보기와 서버 decide 가 같은 함수로 만든다. */
export type DecideResult = Verdict & {
  price: number
  /** 판정 시점 쇼핑 가능액 (표시값, 0 이상) */
  shopping: number
  /** 고른 통 이름. null = 나머지 */
  bucketName: string | null
  /** 판정 시점 고른 통에 남은 돈 (나머지를 골랐으면 쇼핑 예산 전체. 음수일 수 있다) */
  bucketRemaining: number
  daysLeft: number
  /** 사기 전 실제 남은 생활비 (쇼핑 예산이 음수면 목표보다 적다) */
  livingNow: number
  /** 사기 전 하루 생활비 */
  livingPerDay: number
}

export function decisionFor(price: number, ctx: JudgeContext): DecideResult {
  const shopping = Math.max(ctx.shoppingRaw, 0)
  const livingNow = livingFrom(ctx.livingTarget, ctx.shoppingRaw, ctx.deferred)
  return {
    ...judge(price, ctx),
    price,
    shopping,
    bucketName: ctx.bucket?.name ?? null,
    bucketRemaining: ctx.bucket ? ctx.bucket.remaining : ctx.shoppingRaw,
    daysLeft: Math.max(ctx.daysLeft, 1),
    livingNow,
    livingPerDay: Math.floor(livingNow / ctx.cycleDays),
  }
}

export type PurchaseMethod = 'account' | 'card'

/**
 * 이 결제수단으로 살 수 있는지. 서버 저장과 버튼 활성이 같은 규칙을 쓴다.
 * - 현금: 이번 주기 생활비가 0 밑으로 내려가면 못 산다
 * - 카드: 다음 주기 생활비가 0 밑으로 내려가면 못 산다
 */
export function canBuy(v: Verdict, method: PurchaseMethod): boolean {
  return method === 'card' ? !v.nextLivingExhausted : !v.livingExhausted
}
