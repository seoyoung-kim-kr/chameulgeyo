'use server'

import { refresh } from 'next/cache'
import { withUser, type ActionResult } from '@/lib/action'
import { isValidPrice, type DecideResult } from '@/lib/budget'
import { chooseInternal, decideInternal } from '@/lib/decisions'
import type { ChooseInput } from '@/lib/validation'

/** 가격 → 서버 기준 판정. DB 에 쓰지 않는다. */
export async function decide(price: number, bucketId: number | null = null): Promise<ActionResult<DecideResult>> {
  return withUser(async (userId) => {
    if (!isValidPrice(price)) return { ok: false, error: 'INVALID_PRICE' }
    if (bucketId !== null && !(Number.isInteger(bucketId) && bucketId > 0)) return { ok: false, error: 'INVALID' }
    try {
      return await decideInternal(userId, price, bucketId)
    } catch (e) {
      console.error('[decide]', e)
      return { ok: false, error: 'DB' }
    }
  })
}

/** 안 산다 / 산다 기록. 같은 id 는 한 번만 반영된다. */
export async function choose(input: ChooseInput): Promise<ActionResult<{ duplicated: boolean }>> {
  return withUser(async (userId) => {
    let result: ActionResult<{ duplicated: boolean }>
    try {
      result = await chooseInternal(userId, input)
    } catch (e) {
      console.error('[choose]', e)
      return { ok: false, error: 'DB' }
    }
    if (result.ok) refresh()
    return result
  })
}
