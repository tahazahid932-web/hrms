import { useMemo } from 'react'
import { fetchContext } from '../api/ess.js'
import { ESS_STATUS, describeContext } from '../ess/viewModel.js'
import { useEssResource } from './useEssResource.js'

/**
 * Whether the signed-in employee's employment has ended.
 *
 * The attendance payloads do not carry an employment status: they carry attendance. The one
 * authority on "is this employment over" that a screen may read is `GET /ess/context`, where the
 * employment status and its `isTerminal` flag live — so the attendance screens ask it rather than
 * infer anything from a missing record or a failed punch.
 *
 * This is presentation only. A terminated employee loses every self-service write at the route
 * guard (ESS-02.1), whether or not a screen remembered to disable a button.
 *
 * @returns {{ terminated: boolean, known: boolean }}
 */
export function useSelfEmployment() {
  const { status, data } = useEssResource(fetchContext)
  const context = useMemo(() => describeContext(data), [data])

  return { terminated: context.terminated === true, known: status === ESS_STATUS.READY }
}

export default useSelfEmployment
