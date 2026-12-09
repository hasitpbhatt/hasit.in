import { useState } from 'react';
import styles from './MultipleChoice.module.css';

interface Props {
  options: string[];
  disabled: boolean;
  onSubmit: (answer: string) => void;
  value?: string;
  onChange?: (answer: string) => void;
}

export function MultipleChoice({ options, disabled, onSubmit, value, onChange }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = onChange ? selected ?? value : value ?? selected;

  return (
    <div className={styles.list}>
      {options.map((opt, i) => (
        <label
          key={i}
          className={`${styles.option} ${current === opt ? styles.optionSelected : styles.optionDefault}`}
          style={{ cursor: disabled ? 'default' : 'pointer' }}
        >
          <input
            type="radio"
            name="mcq"
            value={opt}
            checked={current === opt}
            onChange={() => { setSelected(opt); onChange?.(opt); }}
            disabled={disabled}
            className={styles.radio}
          />
          {opt}
        </label>
      ))}
      <button
        className={styles.submitBtn}
        onClick={() => current && onSubmit(current)}
        disabled={!current || disabled}
      >
        Submit
      </button>
    </div>
  );
}
