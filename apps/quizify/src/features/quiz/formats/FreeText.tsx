import { useId, useState } from 'react';
import styles from './FreeText.module.css';

interface Props {
  disabled: boolean;
  onSubmit: (answer: string) => void;
  value?: string;
  initialValue?: string;
  onChange?: (answer: string) => void;
}

export function FreeText({ disabled, onSubmit, value: controlledValue, initialValue = '', onChange }: Props) {
  const [value, setValue] = useState(initialValue);
  const current = controlledValue === undefined ? value : controlledValue;
  const textareaId = useId();

  return (
    <div className={styles.wrapper}>
      <label className={styles.label} htmlFor={textareaId}>
        Your answer
      </label>
      <textarea
        id={textareaId}
        className={styles.textarea}
        value={current}
        onChange={(e) => { if (controlledValue === undefined) setValue(e.target.value); onChange?.(e.target.value); }}
        disabled={disabled}
        placeholder="Write your answer in detail…"
        rows={4}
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
