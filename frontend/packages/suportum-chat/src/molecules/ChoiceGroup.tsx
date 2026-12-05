import { useId } from 'react'

export interface ChoiceOption<T extends string> {
  value: T
  label: string
}

interface ChoiceGroupProps<T extends string> {
  /** Nombre accesible del grupo. */
  label: string
  name: string
  options: ReadonlyArray<ChoiceOption<T>>
  value: T
  onChange: (value: T) => void
  disabled?: boolean
}

// Grupo de opciones excluyentes en cuadricula de dos columnas. Radios reales (teclado y lectores de pantalla) con la caja
// visible como opcion marcada.
export function ChoiceGroup<T extends string>({ label, name, options, value, onChange, disabled = false }: ChoiceGroupProps<T>) {
  const uid = useId()
  return (
    <div className="choice-group" role="radiogroup" aria-label={label}>
      {options.map((opt) => {
        const id = `${uid}-${opt.value}`
        return (
          <label key={opt.value} className="choice" htmlFor={id}>
            <input
              id={id}
              type="radio"
              name={name}
              value={opt.value}
              checked={value === opt.value}
              disabled={disabled}
              className="choice__input"
              onChange={() => onChange(opt.value)}
            />
            <span className="choice__box">
              <span className="choice__dot" aria-hidden="true" />
              <span className="choice__text">{opt.label}</span>
            </span>
          </label>
        )
      })}
    </div>
  )
}
