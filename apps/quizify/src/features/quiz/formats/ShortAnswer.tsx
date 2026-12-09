import { useId, useState } from 'react';
import styles from './ShortAnswer.module.css';

interface Props {
  disabled: boolean;
  onSubmit: (answer: string) => void;
  value?: string;
  onChange?: (answer: string) => void;
}

export function ShortAnswer({ disabled, onSubmit, value: controlledValue, onChange }: Props) {
  const [value, setValue] = useState('');
  const current = controlledValue === undefined ? value : controlledValue;
  const inputId = useId();

  return (
    <div className={styles.wrapper}>
      <label className={styles.label} htmlFor={inputId}>
        Your answer
      </label>
      <input
        id={inputId}
        className={styles.input}
        value={current}
        onChange={(e) => { if (controlledValue === undefined) setValue(e.target.value); onChange?.(e.target.value); }}
        disabled={disabled}
        placeholder="Type your answer…"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && current.trim()) onSubmit(current.trim());
        }}
      />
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
