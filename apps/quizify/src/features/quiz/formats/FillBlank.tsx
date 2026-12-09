import { useId, useState } from 'react';
import styles from './FillBlank.module.css';

interface Props {
  blankedSentence: string;
  disabled: boolean;
  onSubmit: (answer: string) => void;
  value?: string;
  onChange?: (answer: string) => void;
}

export function FillBlank({ blankedSentence, disabled, onSubmit, value: controlledValue, onChange }: Props) {
  const [value, setValue] = useState('');
  const current = controlledValue === undefined ? value : controlledValue;
  const parts = blankedSentence.split('___');
  const inputId = useId();

  return (
    <div className={styles.wrapper}>
      <label className={styles.label} htmlFor={inputId}>
        Fill in the blank
      </label>
      <div className={styles.sentence}>
        {parts[0]}
        <input
          id={inputId}
          className={styles.blankInput}
          value={current}
          onChange={(e) => { if (controlledValue === undefined) setValue(e.target.value); onChange?.(e.target.value); }}
          disabled={disabled}
        />
        {parts[1] || ''}
      </div>
      <button
        className={styles.submitBtn}
        onClick={() => current.trim() && onSubmit(current.trim())}
        disabled={!current.trim() || disabled}
      >
        Submit
      </button>
    </div>
  );
}
