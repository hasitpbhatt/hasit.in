import { describe, expect, it, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WelcomeModal } from '@/features/welcome/WelcomeModal';

describe('WelcomeModal storage disclosure', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists quizify:storage-disclosure immediately when dismissed', () => {
    const { unmount } = render(
      <WelcomeModal onGenerate={vi.fn()} sessions={[]} onSelectSession={vi.fn()} />,
    );

    expect(
      screen.getByText(/Lessons are saved locally in this browser/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(localStorage.getItem('quizify:storage-disclosure')).toBe('true');
    expect(
      screen.queryByText(/Lessons are saved locally in this browser/i),
    ).not.toBeInTheDocument();

    // Simulate reload: remounting should keep the notice hidden.
    unmount();
    render(<WelcomeModal onGenerate={vi.fn()} sessions={[]} onSelectSession={vi.fn()} />);
    expect(
      screen.queryByText(/Lessons are saved locally in this browser/i),
    ).not.toBeInTheDocument();
  });
});
