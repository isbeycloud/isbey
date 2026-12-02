import { useState } from 'react';
import { formatUnitLabel } from '../../utils/unitDisplay';
import { quantityInBaseUnit, quantitySubunit, validQuantity } from '../../utils/quantityUnits';

interface QuantityInputProps {
  unit?: string;
  label: string;
  value: number | string;
  onChange: (quantity: number | string) => void;
  allowZero?: boolean;
  allowFractional?: boolean;
  disabled?: boolean;
}

export function QuantityInput({ unit, label, value, onChange, allowZero, allowFractional, disabled }: QuantityInputProps) {
  const [subunitChoice, setSubunitChoice] = useState<string>();
  const subunit = quantitySubunit(unit);
  const useSubunit = !!subunit && subunitChoice === unit;
  const factor = useSubunit ? subunit.factor : 1;
  const step = useSubunit ? subunit.step : subunit || allowFractional ? 0.001 : 1;
  const shownValue = useSubunit && value !== '' ? Number((Number(value) * factor).toPrecision(15)) : value;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
      <input
        aria-label={label}
        aria-invalid={allowFractional && !validQuantity(value, unit, true) ? true : undefined}
        type="number"
        inputMode="decimal"
        min={allowZero ? 0 : step}
        step={step}
        required={!allowZero}
        disabled={disabled}
        className="form-input"
        style={{ flex: '1 1 4rem', minWidth: 0 }}
        value={shownValue}
        onChange={e => onChange(quantityInBaseUnit(e.target.value, factor))}
      />
      {subunit && (
        <select
          disabled={disabled}
          aria-label={`${label} birimi`}
          className="form-select"
          style={{ flex: '1 1 4rem', minWidth: 0 }}
          value={useSubunit ? 'subunit' : 'base'}
          onChange={e => setSubunitChoice(e.target.value === 'subunit' ? unit : undefined)}
        >
          <option value="base">{formatUnitLabel(unit)}</option>
          <option value="subunit">{subunit.label}</option>
        </select>
      )}
    </div>
  );
}
