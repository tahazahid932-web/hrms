import { useState } from 'react'
import { useMutation } from '../../hooks/useMutation.js'
import { useToast } from '../../hooks/useToast.js'
import { deactivationConsequence } from './viewModel.js'

/**
 * Switching a schedule record off, and back on.
 *
 * Nothing in this module is deleted. A shift, a pattern and a holiday are retired with `isActive`,
 * which is the only status change any of them has.
 *
 * - **Deactivating asks first, and says what it costs.** The confirmation carries the consequence in
 *   the resolver's own terms (see `deactivationConsequence`), because "deactivate" on a shift is not
 *   the same act as "deactivate" on a pattern: one stops days being scheduled, the other only stops
 *   new assignments naming it.
 * - **Activating does not ask.** It restores a record that already exists and changes nothing else.
 * - **A failure is state.** Activation has no dialog to hold a message, so `failure` is exposed for
 *   the screen to show above its table.
 *
 * @param {{
 *   kind: 'shift'|'workSchedule'|'holiday',
 *   noun: string,
 *   invalidates: string[],
 *   update: (id: string, body: { isActive: boolean }) => Promise<unknown>,
 *   nameOf?: (record: object) => string,
 * }} options
 */
export function useScheduleStatus({ kind, noun, invalidates, update, nameOf = (record) => record?.name ?? '' }) {
  const { toast } = useToast()
  const [target, setTarget] = useState(null)

  const mutation = useMutation((record) => update(record.id, { isActive: record.isActive === false }), {
    invalidates,
    onSuccess: (saved) => {
      toast({
        tone: 'success',
        message:
          saved?.isActive === false
            ? `${capitalise(noun)} was deactivated.`
            : `${capitalise(noun)} was activated.`,
      })
      setTarget(null)
    },
  })

  const request = (record) => {
    if (record?.isActive === false) {
      mutation.run(record)
      return
    }
    setTarget(record)
  }

  const name = target === null ? '' : nameOf(target)

  return {
    request,
    pending: mutation.pending,
    failure: mutation.failure,
    dialog: {
      open: target !== null,
      title: `Deactivate ${name === '' ? noun : name}?`,
      body: `The ${noun} is kept on file and can be switched back on. Nothing is deleted, and no day already recorded changes.`,
      consequence: deactivationConsequence(kind),
      confirmLabel: 'Deactivate',
      pending: mutation.pending,
      onConfirm: () => {
        if (target !== null) mutation.run(target)
      },
      onCancel: () => setTarget(null),
    },
  }
}

function capitalise(word) {
  if (typeof word !== 'string' || word === '') return 'The record'
  return word.charAt(0).toUpperCase() + word.slice(1)
}

export default useScheduleStatus
