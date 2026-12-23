import { useState } from 'react'
import { useMutation } from '../../hooks/useMutation.js'
import { useToast } from '../../hooks/useToast.js'
import { statusChangePrompt } from './viewModel.js'

/**
 * Closing and reopening a record with `isActive`.
 *
 * Every entity in this module except locations and departments is retired rather than deleted, and
 * the five screens that do it should behave the same way:
 *
 * - **Deactivating asks first.** It is reversible, but it removes the record from every picker, which
 *   somebody else is about to use. `request()` opens the confirmation for an active record.
 * - **Activating does not.** Making something available again changes nothing that already exists,
 *   and a dialog in front of it is a speed bump with no decision in it.
 * - **A failure is state.** Activation has no dialog to hold the message, so `failure` is exposed for
 *   the screen to show above its table; it is never swallowed.
 *
 * @param {{
 *   noun: string,
 *   invalidates: string[],
 *   update: (id: string, body: { isActive: boolean }) => Promise<unknown>,
 *   nameOf?: (record: object) => string,
 * }} options
 */
export function useStatusToggle({ noun, invalidates, update, nameOf = (record) => record?.name ?? '' }) {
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

  const prompt =
    target === null ? null : statusChangePrompt({ isActive: target.isActive, noun, name: nameOf(target) })

  return {
    request,
    confirm: {
      open: target !== null,
      prompt,
      pending: mutation.pending,
      failure: mutation.failure,
      onConfirm: () => {
        if (target !== null) mutation.run(target)
      },
      onCancel: () => setTarget(null),
    },
    pending: mutation.pending,
    failure: mutation.failure,
  }
}

function capitalise(word) {
  if (typeof word !== 'string' || word === '') return 'The record'
  return word.charAt(0).toUpperCase() + word.slice(1)
}

export default useStatusToggle
