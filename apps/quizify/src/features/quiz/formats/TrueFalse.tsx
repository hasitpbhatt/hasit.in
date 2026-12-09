import { useState } from 'react';
import styles from './TrueFalse.module.css';

interface Props {
  disabled: boolean;
  onSubmit: (answer: string) => void;
  value?: string | null;
  onChange?: (answer: string) => void;
}

export function TrueFalse({ disabled, onSubmit, value, onChange }: Props) {
  const [localSelected, setLocalSelected] = useState<string | null>(null);
  const selected = value === undefined ? localSelected : value;
  const select = (answer: string) => {
    if (value === undefined) setLocalSelected(answer);
    onChange?.(answer);
  };

  return (
    <div>
      <div className={styles.row} role="radiogroup" aria-label="True or False">
        {['true', 'false'].map((val) => (
          <button
            key={val}
            type="button"
            role="radio"
            aria-checked={selected === val}
            className={[styles.btn, selected === val ? styles.btnSelected : '']
              .filter(Boolean)
              .join(' ')}
            onClick={() => select(val)}
            disabled={disabled}
          >
            {val === 'true' ? 'True' : 'False'}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={styles.submitBtn}
        onClick={() => selected && onSubmit(selected)}
        disabled={!selected || disabled}
      >
        Submit
      </button>
    </div>
  );
}
