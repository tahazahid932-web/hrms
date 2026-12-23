import Button from '../ui/Button.jsx'
import Select from '../ui/Select.jsx'
import TextField from '../ui/TextField.jsx'
import SearchField from './SearchField.jsx'
import { countActiveFilters } from '../../lib/query.js'

/**
 * The toolbar above a list: search, filters, a reset, and the actions that belong to the screen.
 *
 * Contract
 * - props: `filters` (definitions), `values` (what is set now, from the URL), `onChange` (receives a
 *   patch of the keys that changed), `onClear` (reset everything), `searchKey` (the filter that is a
 *   search box, default `q`), `actions` (screen-level buttons), `disabled`.
 * - a definition is `{ key, label, type: 'select'|'text'|'date', options?, placeholder?, width? }`.
 *   Options are the caller's; this component never fetches a reference list and never invents one.
 *   `date` is a native date input, which is what a range filter needs: a business date is `YYYY-MM-DD`
 *   and the platform picker already knows how to enter one.
 * - every control writes through `onChange`, which the screen hands to `useList`. The URL stays the
 *   single source of truth, so a reload, a shared link and the back button all agree, and nothing
 *   about the list is stored on the device.
 * - "Clear filters" appears only when something is set. A reset button that is always there teaches
 *   people the list is filtered when it is not.
 * - the filters are inside a `role="search"` landmark with their own labels, so a keyboard user can
 *   jump straight to the toolbar.
 */
function FilterBar({
  filters = [],
  values = {},
  onChange,
  onClear,
  searchKey = 'q',
  searchLabel = 'Search',
  searchPlaceholder = 'Search',
  actions = null,
  disabled = false,
  className = '',
}) {
  const activeCount = countActiveFilters(values)
  const hasSearch = filters.some((filter) => filter.key === searchKey)

  const change = (key) => (next) => onChange({ [key]: next === '' ? null : next })

  return (
    <div className={`toolbar ${className}`.trim()}>
      <div className="toolbar__filters">
        {hasSearch ? (
          <SearchField
            value={values[searchKey] ?? ''}
            onCommit={(text) => change(searchKey)(text)}
            label={searchLabel}
            placeholder={searchPlaceholder}
            disabled={disabled}
          />
        ) : null}

        {filters
          .filter((filter) => filter.key !== searchKey)
          .map((filter) => {
            const value = values[filter.key] ?? ''
            const style = filter.width === undefined ? undefined : { minWidth: filter.width }

            if (filter.type === 'text' || filter.type === 'date') {
              return (
                <div key={filter.key} className="toolbar__field" style={style}>
                  <TextField
                    label={filter.label}
                    labelHidden
                    type={filter.type === 'date' ? 'date' : 'text'}
                    placeholder={filter.placeholder ?? filter.label}
                    value={value}
                    onChange={(event) => change(filter.key)(event.target.value)}
                    disabled={disabled}
                  />
                </div>
              )
            }

            return (
              <div key={filter.key} className="toolbar__field" style={style}>
                <Select
                  label={filter.label}
                  labelHidden
                  value={value}
                  onChange={(event) => change(filter.key)(event.target.value)}
                  options={filter.options ?? []}
                  disabled={disabled}
                >
                  <option value="">{filter.placeholder ?? `All ${filter.label.toLowerCase()}`}</option>
                </Select>
              </div>
            )
          })}

        {activeCount > 0 ? (
          <Button variant="quiet" size="sm" leadingIcon="close" onClick={onClear} disabled={disabled}>
            Clear filters
          </Button>
        ) : null}
      </div>

      {actions !== null ? <div className="toolbar__actions">{actions}</div> : null}
    </div>
  )
}

export default FilterBar
