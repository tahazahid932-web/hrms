import { useCallback, useMemo, useState } from 'react'
import { fetchDocumentTypes, fetchDocuments, uploadDocument } from '../../api/ess.js'
import { DOCUMENT_STATUS_LABELS, describeDocuments } from '../../ess/requestsViewModel.js'
import { ESS_STATUS } from '../../ess/viewModel.js'
import { useEssAction } from '../../hooks/useEssAction.js'
import { useEssResource } from '../../hooks/useEssResource.js'
import { useSelfEmployment } from '../../hooks/useSelfEmployment.js'
import DataTable from '../../components/data/DataTable.jsx'
import PaginationBar from '../../components/data/PaginationBar.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import InlineNotice from '../../components/ui/InlineNotice.jsx'
import Select from '../../components/ui/Select.jsx'
import TextField from '../../components/ui/TextField.jsx'
import { StatusPill } from './AttendanceUi.jsx'
import { EssEmpty, EssFailure, EssLoading } from './EssStates.jsx'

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

const STATUS_FILTERS = Object.freeze([
  { value: '', label: 'Any status' },
  ...Object.entries(DOCUMENT_STATUS_LABELS).map(([value, label]) => ({ value, label })),
])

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
    return <EssEmpty title="No document type is open for upload at the moment." />
  }

  return (
    <form className="ess-form" onSubmit={onSubmit} noValidate>
      <div className="ess-form__row">
        <Select
          label="Document"
          placeholder="Choose a document"
          options={types.map((type) => ({ value: type.id, label: type.name }))}
          value={form.documentTypeId}
          onChange={update('documentTypeId')}
          error={errors.documentTypeId ?? null}
          disabled={upload.pending}
        />
        <TextField
          label="File"
          type="file"
          accept={accepted.join(',')}
          onChange={chooseFile}
          error={errors.file ?? null}
          hint={maxBytes === null ? null : `PDF or image, up to ${formatBytes(maxBytes)}.`}
          disabled={upload.pending}
        />
      </div>

      <div className="ess-form__row ess-form__row--three">
        <TextField
          label="Reference on the document (optional)"
          maxLength={64}
          value={form.documentNumber}
          onChange={update('documentNumber')}
          disabled={upload.pending}
        />
        <TextField
          label="Issued on (optional)"
          type="date"
          value={form.issueDate}
          onChange={update('issueDate')}
          disabled={upload.pending}
        />
        <TextField
          label={
            selected !== null && selected.requiresExpiry === true
              ? 'Expires on'
              : 'Expires on (optional)'
          }
          type="date"
          value={form.expiryDate}
          onChange={update('expiryDate')}
          error={errors.expiryDate ?? null}
          disabled={upload.pending}
        />
      </div>

      <p className="org-page__hint">
        An upload is a submission, not a verification: your document is marked as awaiting review
        until Human Resources checks it.
      </p>

      <div className="ess-form__actions">
        <Button type="submit" loading={upload.pending}>
          Upload document
        </Button>
      </div>

      {upload.failure !== null ? (
        <InlineNotice tone="danger" attention>
          {upload.failure.message}
        </InlineNotice>
      ) : null}

      {notice !== null ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
    </form>
  )
}

const DOCUMENT_COLUMNS = Object.freeze([
  {
    key: 'title',
    header: 'Document',
    render: (row) => (
      <span className="org-cell">
        {row.title}
        <span className="org-cell__meta">{row.typeLabel ?? 'Type not recorded'}</span>
        {row.isMandatory ? <span className="org-cell__meta">Required on file</span> : null}
        {row.rejectionReason !== null ? (
          <span className="org-cell__meta">Returned for correction: {row.rejectionReason}</span>
        ) : null}
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    width: '170px',
    render: (row) => <StatusPill status={row.status} label={row.statusLabel} />,
  },
  {
    key: 'reference',
    header: 'Reference',
    width: '160px',
    render: (row) => row.reference ?? '—',
  },
  {
    key: 'dates',
    header: 'Issued / expires',
    width: '190px',
    render: (row) => (
      <span className="org-cell">
        {row.issuedOn ?? 'No issue date'}
        <span className="org-cell__meta">
          {row.expiresOn === null ? 'No expiry date' : `Expires ${row.expiresOn}`}
        </span>
      </span>
    ),
  },
  {
    key: 'file',
    header: 'File',
    width: '200px',
    render: (row) => (
      <span className="org-cell">
        {row.fileLabel ?? 'No file recorded'}
        {row.verifiedOn === null ? null : (
          <span className="org-cell__meta">Checked {row.verifiedOn}</span>
        )}
      </span>
    ),
  },
])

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
    <div className="org-page">
      <Card
        title="Upload a document"
        description="Add a document to your record. Human Resources reviews every upload before it counts as verified."
      >
        {employment.terminated ? (
          <InlineNotice tone="warning">
            Your employment has ended, so no new document can be uploaded. What is on file below
            stays visible.
          </InlineNotice>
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
      </Card>

      <Card
        title="My documents"
        description="The documents your organization holds for you, with their verification state. Where a document has been returned for correction, the reason is shown with it."
        actions={
          <Select
            label="Status"
            labelHidden
            options={STATUS_FILTERS}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value)
              setPage(1)
            }}
            className="ess-filter__field"
          />
        }
      >
        {loadStatus === ESS_STATUS.LOADING ? <EssLoading label="Loading your documents" /> : null}

        {loadStatus === ESS_STATUS.ERROR && failure !== null ? (
          <EssFailure failure={failure} onRetry={reload} />
        ) : null}

        {loadStatus === ESS_STATUS.READY ? (
          <>
            <DataTable
              columns={DOCUMENT_COLUMNS}
              rows={list.rows}
              rowKey="key"
              caption="The documents on file for you, newest first."
              dense
              emptyState={
                <EssEmpty
                  variant="filtered"
                  title="No documents on file in this view"
                  description="An upload appears here once the server has accepted it."
                />
              }
            />

            {list.pagination.page === null ? null : (
              <PaginationBar pagination={list.pagination} onPageChange={setPage} />
            )}
          </>
        ) : null}
      </Card>
    </div>
  )
}

export default MyDocumentsPage
