import { Combobox, type ComboboxProps } from 'glisse'

type Props = Pick<ComboboxProps, 'id' | 'items' | 'size' | 'disabled' | 'aria-label'> & {
  value: string
  onValueChange: (value: string) => void
}

// A read-only combobox keeps the list in the app's theme, including in dialogs.
export function Select({ onValueChange, ...props }: Props) {
  return <Combobox {...props} readOnly aria-autocomplete="none"
    onValueChange={value => { if (value !== null) onValueChange(value) }}
    onKeyDown={event => {
      const field = event.currentTarget
      if (event.key !== ' ' && event.key !== 'Enter') return
      if (field.getAttribute('aria-expanded') !== 'true') {
        event.preventDefault()
        field.click()
      } else if (event.key === ' ') {
        event.preventDefault()
        document.getElementById(field.getAttribute('aria-activedescendant') ?? '')?.click()
      }
    }} />
}
