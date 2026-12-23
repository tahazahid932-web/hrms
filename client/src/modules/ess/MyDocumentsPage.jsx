import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchDocumentTypes, fetchDocuments, uploadDocument } from '../../api/ess.js'
import { ESS_ROUTES } from '../../ess/paths.js'
import { DOCUMENT_STATUS_LABELS, describeDocuments } from '../../ess/requestsViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import { EssFailure, EssLoading } from './EssStates.jsx'
import { StatusPill } from './AttendanceUi.jsx'

/**
 * My Documents (ESS-05, with uploads from ESS-07).
 *
 * What the employee holds on file with the organization, as the server describes it: type,
 * reference, issue and expiry dates, verification state, and the name of the file. There is no
 * download control, because there is no download endpoint — offering one that cannot work would be
 * worse than saying what is on file.
 *
 * The upload form offers exactly what `GET /ess/documents/types` returns and checks the size before
 * sending, so an obviously impossible file is refused in the browser. That check is a courtesy: the
 * server reads the bytes, enforces its own limit and decides the type, and an upload that gets past
 * this screen still has to satisfy every rule.
 *
 * The screen filters and pages; every rule about which documents exist and what may be read belongs
 * to the API.
 */

const EMPTY_UPLOAD = Object.freeze({
  documentTypeId: '',
  documentNumber: '',
  issueDate: '',
  expiryDate: '',
})

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null
  if (bytes < 1024) return `${bytes} bytes`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Upload one document.
 *
 * The type list carries `requiresExpiry`, so the expiry field appears only where the server will
 * insist on it — and disappears again when another type is chosen, rather than sending a value the
 * chosen type does not use.
 */
function DocumentUploadForm({ types, limits, onUploaded }) {
  const [form, setForm] = useState(EMPTY_UPLOAD)
  const [file, setFile] = useState(null)
  const [errors, setErrors] = useState({})
  const [notice, setNotice] = useState(null)
  const upload = useEssAction(uploadDocument)

  const selected = types.find((type) => type.id === form.documentTypeId) ?? null
  const maxBytes = limits?.maxBytes ?? null
  const accepted = Array.isArray(limits?.acceptedMimeTypes) ? limits.acceptedMimeTypes : []

  const update = (field) => (event) => {
    const { value } = event.target
    setForm((current) => ({ ...current, [field]: value }))
  }

  const chooseFile = (event) => {
    const chosen = event.target.files?.[0] ?? null
    setFile(chosen)
  }

  const onSubmit = async (event) => {
    event.preventDefault()
    setNotice(null)

    const found = {}

    if (form.documentTypeId === '') found.documentTypeId = 'Choose what you are uploading.'
    if (file === null) found.file = 'Choose a file to upload.'
    else if (maxBytes !== null && file.size > maxBytes) {
      found.file = `The file must be at most ${formatBytes(maxBytes)}.`
    } else if (accepted.length > 0 && file.type !== '' && !accepted.includes(file.type)) {
      found.file = `The file must be a PDF or an image (${accepted.join(', ')}).`
    }
    if (selected !== null && selected.requiresExpiry === true && form.expiryDate === '') {
      found.expiryDate = 'This document needs an expiry date.'
    }

    setErrors(found)
    if (Object.keys(found).length > 0) return

    const result = await upload.run(
      {
        documentTypeId: form.documentTypeId,
        documentNumber: form.documentNumber,
        issueDate: form.issueDate,
        expiryDate: form.expiryDate,
      },
      file,
    )
    if (result === null) return

    setForm(EMPTY_UPLOAD)
    setFile(null)
    setNotice('Your document was uploaded and is awaiting review.')
    onUploaded()
  }

  if (types.length === 0) {
    return <p className="ess-empty">No document type is open for upload at the moment.</p>
  }

  return (
    <form className="att-form" onSubmit={onSubmit} noValidate>
      <div className="att-form__row">
        <div className="att-form__field">
          <label htmlFor="doc-type">Document</label>
          <select
            id="doc-type"
            value={form.documentTypeId}
            onChange={update('documentTypeId')}
            aria-invalid={errors.documentTypeId ? 'true' : undefined}
            disabled={upload.pending}
          >
            <option value="">Choose a document</option>
            {types.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </select>
          {errors.documentTypeId ? <p className="att-form__error">{errors.documentTypeId}</p> : null}
        </div>

        <div className="att-form__field">
          <label htmlFor="doc-file">File</label>
          <input
            id="doc-file"
            type="file"
            accept={accepted.join(',')}
            onChange={chooseFile}
            aria-invalid={errors.file ? 'true' : undefined}
            disabled={upload.pending}
          />
          {errors.file ? <p className="att-form__error">{errors.file}</p> : null}
          {maxBytes === null ? null : (
            <p className="att-form__hint">PDF or image, up to {formatBytes(maxBytes)}.</p>
          )}
        </div>
      </div>

      <div className="att-form__row">
        <div className="att-form__field">
          <label htmlFor="doc-number">Reference on the document (optional)</label>
          <input
            id="doc-number"
            type="text"
            maxLength={64}
            value={form.documentNumber}
            onChange={update('documentNumber')}
            disabled={upload.pending}
          />
        </div>

        <div className="att-form__field">
          <label htmlFor="doc-issued">Issued on (optional)</label>
          <input
            id="doc-issued"
            type="date"
            value={form.issueDate}
            onChange={update('issueDate')}
            disabled={upload.pending}
          />
        </div>

        <div className="att-form__field">
          <label htmlFor="doc-expiry">
            {selected !== null && selected.requiresExpiry === true ? 'Expires on' : 'Expires on (optional)'}
          </label>
          <input
            id="doc-expiry"
            type="date"
            value={form.expiryDate}
            onChange={update('expiryDate')}
            aria-invalid={errors.expiryDate ? 'true' : undefined}
            disabled={upload.pending}
          />
          {errors.expiryDate ? <p className="att-form__error">{errors.expiryDate}</p> : null}
        </div>
      </div>

      <p className="att-form__hint">
        An upload is a submission, not a verification: your document is marked as awaiting review
        until Human Resources checks it.
      </p>

      <div className="att-form__actions">
        <button type="submit" className="ess-action ess-action--primary" disabled={upload.pending}>
          {upload.pending ? 'Uploading…' : 'Upload document'}
        </button>
      </div>

      {upload.failure !== null ? (
        <p className="att-message att-message--error" role="alert">
          {upload.failure.message}
        </p>
      ) : null}

      {notice !== null ? (
        <p className="att-message att-message--ok" role="status">
          {notice}
        </p>
      ) : null}
    </form>
  )
}

const STATUS_FILTERS = Object.freeze([
  { value: '', label: 'Any status' },
  ...Object.entries(DOCUMENT_STATUS_LABELS).map(([value, label]) => ({ value, label })),
])

function DocumentList({ rows }) {
  if (rows.length === 0) {
    return <p className="ess-empty">No documents are on file in this view.</p>
  }

  return (
    <ul className="ess-document-list">
      {rows.map((row) => (
        <li className="ess-document" key={row.key}>
          <header className="ess-document__header">
            <div>
              <h3 className="ess-document__title">{row.title}</h3>
              {row.typeLabel === null ? null : <p className="ess-document__type">{row.typeLabel}</p>}
            </div>
            <StatusPill status={row.status} label={row.statusLabel} />
          </header>

          <dl className="ess-document__facts">
            {row.reference !== null ? (
              <div>
                <dt>Reference</dt>
                <dd>{row.reference}</dd>
              </div>
            ) : null}
            {row.issuedOn !== null ? (
              <div>
                <dt>Issued</dt>
                <dd>{row.issuedOn}</dd>
              </div>
            ) : null}
            {row.expiresOn !== null ? (
              <div>
                <dt>Expires</dt>
                <dd>{row.expiresOn}</dd>
              </div>
            ) : null}
            {row.verifiedOn !== null ? (
              <div>
                <dt>Checked</dt>
                <dd>{row.verifiedOn}</dd>
              </div>
            ) : null}
            {row.fileLabel !== null ? (
              <div>
                <dt>File</dt>
                <dd>{row.fileLabel}</dd>
              </div>
            ) : null}
          </dl>

          {row.isMandatory ? <p className="ess-document__note">This document is required on file.</p> : null}

          {row.rejectionReason !== null ? (
            <p className="ess-document__note ess-document__note--error">
              Returned for correction: {row.rejectionReason}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

function MyDocumentsPage() {
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)

  const loader = useCallback(() => fetchDocuments({ status, page }), [status, page])
  const { status: loadStatus, data, failure, reload } = useEssResource(loader)
  const list = useMemo(() => describeDocuments(data), [data])

  const typesLoader = useCallback(() => fetchDocumentTypes(), [])
  const types = useEssResource(typesLoader)
  const employment = useSelfEmployment()

  return (
    <div className="ess-page">
      <p className="ess-back">
        <Link to={ESS_ROUTES.DASHBOARD}>Back to dashboard</Link>
      </p>

      <section className="panel ess-section">
        <h2 className="panel__title">Upload a document</h2>
        <p className="panel__text">
          Add a document to your record. Human Resources reviews every upload before it counts as
          verified.
        </p>

        {employment.terminated ? (
          <p className="ess-empty">
            Your employment has ended, so no new document can be uploaded. What is on file below
            stays visible.
          </p>
        ) : types.status === ESS_STATUS.ERROR && types.failure !== null ? (
          <EssFailure failure={types.failure} onRetry={types.reload} />
        ) : types.status === ESS_STATUS.READY ? (
          <DocumentUploadForm
            types={Array.isArray(types.data?.types) ? types.data.types : []}
            limits={types.data?.limits ?? null}
            onUploaded={reload}
          />
        ) : (
          <EssLoading label="Loading the document types" />
        )}
      </section>

      <section className="panel ess-section">
        <h2 className="panel__title">My documents</h2>
        <p className="panel__text">
          The documents your organization holds for you, with their verification state. Where a
          document has been returned for correction, the reason is shown with it.
        </p>

        <div className="att-filter">
          <div className="att-filter__field">
            <label htmlFor="doc-status">Status</label>
            <select
              id="doc-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value)
                setPage(1)
              }}
            >
              {STATUS_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loadStatus === ESS_STATUS.LOADING ? <EssLoading label="Loading your documents" /> : null}

        {loadStatus === ESS_STATUS.ERROR && failure !== null ? (
          <EssFailure failure={failure} onRetry={reload} />
        ) : null}

        {loadStatus === ESS_STATUS.READY ? (
          <>
            <DocumentList rows={list.rows} />

            {list.pagination.label === null ? null : (
              <nav className="ess-pagination" aria-label="Document pages">
                <button
                  type="button"
                  className="ess-action"
                  onClick={() => setPage((current) => Math.max(current - 1, 1))}
                  disabled={!list.pagination.hasPreviousPage}
                >
                  Previous
                </button>
                <span className="ess-pagination__label">{list.pagination.label}</span>
                <button
                  type="button"
                  className="ess-action"
                  onClick={() => setPage((current) => current + 1)}
                  disabled={!list.pagination.hasNextPage}
                >
                  Next
                </button>
              </nav>
            )}
          </>
        ) : null}
      </section>
    </div>
  )
}

export default MyDocumentsPage
